import {gunzipSync} from 'node:zlib';
import {TheaterAtlas} from '../dist/src/terrain/atlas.js';
import {lonLatToFullPixel} from '../dist/src/terrain/georef.js';
import {haversineKm} from '../dist/src/intelligence/contact.js';

// 中央战区试推估值。抽象路段不等同于真实道路；以附近最高道路等级估算通行条件。
const roadClass = new Map([['other',1],['main',2],['motorway',3]]);
export function costFactor(cell, road) {
  const terrain = 1 + Math.min(1,cell.slopeDegrees / 15) + (cell.forest ? 0.35 : 0);
  return terrain * [1.35,1,0.85,0.7][road];
}

async function roadGrid(atlas,x,y) {
  const {size}=atlas.metadata;
  const grid=new Uint8Array(size*size);
  const bytes=await atlas.asset(`vector-${x}_${y}.gz`);
  if(!bytes) throw Error('RETREAT_ROADS_MISSING');
  for(const [kind,,path] of JSON.parse(gunzipSync(bytes))) {
    const grade=roadClass.get(kind);
    if(!grade) continue;
    // 图集道路是 M 开头的折线；跨块线段按全图像素坐标采样，不连接子路径。
    for(const part of path.split('M').filter(Boolean)) {
      const points=part.trim().split(/\s+/).map(pair=>pair.split(',').map(Number));
      for(let i=1;i<points.length;i++) {
        const [a,b]=points[i-1], [c,d]=points[i];
        const steps=Math.ceil(Math.max(Math.abs(c-a),Math.abs(d-b)))||1;
        for(let j=0;j<=steps;j++) {
          const col=Math.floor(a+(c-a)*j/steps)-size*x, row=Math.floor(b+(d-b)*j/steps)-size*y;
          for(let r=Math.max(0,row-2);r<=Math.min(size-1,row+2);r++) {
            for(let k=Math.max(0,col-2);k<=Math.min(size-1,col+2);k++) {
              const index=r*size+k;
              grid[index]=Math.max(grid[index],grade);
            }
          }
        }
      }
    }
  }
  return grid;
}

export async function centralRetreat(lanes,points) {
  const atlas=new TheaterAtlas('assets/atlas');
  const {size,grid}=atlas.metadata;
  const hubs=[['法兰克福','blue',0],['富尔达','blue',3],['卡塞尔','blue',7],
    ['莱比锡','red',1],['埃尔福特','red',5],['艾森纳赫','red',8]].map(([id,side,index])=>({id,side,point:points[index]}));
  const byTile=new Map(), costs=new Map();
  const key=l=>JSON.stringify([l.from,l.to].map(p=>[p.lon,p.lat]).sort());
  for(const lane of lanes) {
    const id=key(lane);
    if(costs.has(id)) continue;
    const {from,to}=lane;
    const samples=Math.max(1,Math.ceil(haversineKm(from,to)));
    const value={sum:0,samples};costs.set(id,value);
    for(let i=0;i<samples;i++) {
      const f=(i+0.5)/samples;
      const p=lonLatToFullPixel(grid.z,from.lon+(to.lon-from.lon)*f,from.lat+(to.lat-from.lat)*f);
      const col=p.fullX-grid.x*256,row=p.fullY-grid.y*256;
      const tile=[Math.floor(col/size),Math.floor(row/size)].join(',');
      if(!byTile.has(tile)) byTile.set(tile,[]);
      byTile.get(tile).push({col,row,value});
    }
  }
  for(const [tile,list] of byTile) {
    const roads=await roadGrid(atlas,...tile.split(',').map(Number));
    for(const {col,row,value} of list) {
      const cell=await atlas.queryPixel(col,row);
      if(!cell.ok) throw Error(`RETREAT_TERRAIN_${cell.errorCode}`);
      value.sum+=costFactor(cell,roads[(row%size)*size+col%size]);
    }
  }
  const seconds=Object.fromEntries(lanes.map(lane=>{
    const {sum,samples}=costs.get(key(lane));
    return [lane.id,Math.max(1,Math.ceil(lane.durationSeconds*sum/samples))];
  }));
  return {version:'hub-v1',hubs,seconds};
}
