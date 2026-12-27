import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { loadImage, Path2D, type SKRSContext2D } from '@napi-rs/canvas';
import { TheaterAtlas } from './atlas.js';
import type { GeoPoint } from '../model/types.js';
import type { SeatMap } from '../runtime/seat-map.js';
import { RuntimeError } from '../runtime/errors.js';

const unpack=promisify(gunzip);
let atlas:TheaterAtlas | undefined;
export interface AreaSelection { focus?:string; center?:GeoPoint; widthKm?:number; theater?:boolean }
export const width=1440, height=1080, top=68, bottom=height-64;
const mid=(top+bottom)/2;
const rad=Math.PI/180;
const invalid=():never=>{throw new RuntimeError('INVALID_MAP_AREA','请刷新总图并选择图内标号或图集范围内的经纬度');};

export function viewport(layers:SeatMap,area:AreaSelection) {
  atlas??=new TheaterAtlas(resolve('assets/atlas'));
  const {grid:g}=atlas.metadata;
  const world=256*2**g.z;
  // 与地图图集同一 Web Mercator 网格，局部放大保留亚像素精度。
  function pixel({lon,lat}:GeoPoint){
    return {x:(lon+180)*world/360-g.x*256,y:(1-Math.asinh(Math.tan(lat*rad))/Math.PI)*world/2-g.y*256};
  }
  const geo=(x:number,y:number)=>({lon:(x+g.x*256)*360/world-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*(y+g.y*256)/world)))/rad});
  const inside=({x,y}:{x:number;y:number})=>x>=0 && x<g.w && y>=0 && y<g.h;
  const ppm=(lat:number)=>world/(40075.017*Math.cos(lat*rad));
  let x=g.w/2,y=g.h/2,scale=Math.min(width/g.w,(bottom-top)/g.h);
  if (area.focus || area.center) {
    const target=area.center ?? layers.markers.find(m=>m.ref===area.focus)?.point ?? invalid();
    const p=pixel(target); if(!inside(p)) invalid();
    x=p.x;y=p.y;scale=width/(ppm(target.lat)*(area.widthKm??60));
  } else if (!area.theater) {
    const points=layers.markers.map(m=>pixel(m.point)).filter(inside);
    if(points.length){
      const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
      const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
      x=(l+r)/2;y=(t+b)/2;scale=Math.min(width/(r-l+180),(bottom-top)/(b-t+180));
    }
  }
  const left=x-width/(2*scale),right=x+width/(2*scale),north=y-(mid-top)/scale,south=y+(bottom-mid)/scale;
  const project=(p:GeoPoint)=>{const v=pixel(p);return {x:(v.x-left)*scale,y:(v.y-north)*scale+top}};
  const center=geo(x,y);
  return {left,right,north,south,scale,project,center,grid:g,atlas,km:(n:number,lat=center.lat)=>n*ppm(lat)*scale,
    geoAt:(px:number,py:number)=>geo(left+px/scale,north+(py-top)/scale),
    inside:(p:GeoPoint)=>inside(pixel(p))};
}
export type Viewport=ReturnType<typeof viewport>;

// 缓存仅含公开道路与森林。拒绝添加设施、真值、历史地名或许可待核的底图。
async function readTile(source:TheaterAtlas,key:string) {
  const forest=await source.asset(`forest-${key}.png`);
  const vectors=await source.asset(`vector-${key}.gz`);
  if(!forest || !vectors) throw Error('MAP_TILE');
  const data=await unpack(vectors,{maxOutputLength:32*1024*1024});
  const paths=JSON.parse(data.toString('utf8')) as [string,number,string][];
  const roads=paths.filter(([type])=>type==='main'||type==='motorway'||type==='other');
  return {forest:await loadImage(forest),roads};
}
const tiles=new Map<string,ReturnType<typeof readTile>>();
function tile(source:TheaterAtlas,key:string){
  let item=tiles.get(key);
  if(!item){
    item=readTile(source,key);
    item.catch(()=>{if(tiles.get(key)===item)tiles.delete(key)});
  }
  tiles.delete(key);tiles.set(key,item);
  if(tiles.size>32)tiles.delete(tiles.keys().next().value!);
  return item;
}
export async function drawBase(ctx:SKRSContext2D,v:Viewport){
  const {grid:g,scale:s}=v;
  ctx.fillStyle='#dbe3e8';ctx.fillRect(0,0,width,height);
  ctx.save();ctx.translate(-v.left*s,top-v.north*s);ctx.scale(s,s);
  ctx.beginPath();ctx.rect(0,0,g.w,g.h);ctx.clip();
  ctx.fillStyle='#f4f1e7';ctx.fillRect(0,0,g.w,g.h);
  const lines=new Map<string,[string,string]>();
  for(let j=Math.max(0,Math.floor(v.north/512));j*512<Math.min(g.h,v.south);j++){
    const cols:number[]=[];
    for(let i=Math.max(0,Math.floor(v.left/512));i*512<Math.min(g.w,v.right);i++)cols.push(i);
    const row=await Promise.all(cols.map(i=>tile(v.atlas,`${i}_${j}`)));
    row.forEach(({forest,roads},idx)=>{
      ctx.globalAlpha=0.56;ctx.drawImage(forest,cols[idx]!*512,j*512);ctx.globalAlpha=1;
      for(const [type,id,path] of roads)if(s>=0.8 || type!=='other')lines.set(`${type}:${id}`,[type,path]);
    });
  }
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const [kind,color,w] of [['other','#a49f8b',1.3],['main','#ad7954',1.9],['motorway','#714a2e',3]] as const){
    const parts=Array.from(lines.values()).filter(([k])=>k===kind).map(([,path])=>path);
    if(!parts.length)continue;
    const path=new Path2D(parts.join(' '));ctx.lineWidth=w*(s<0.6?0.6:1)/s;
    ctx.strokeStyle=color;ctx.stroke(path);
    if(kind==='motorway'){ctx.strokeStyle='#ffd880';ctx.lineWidth*=0.52;ctx.stroke(path)}
  }
  ctx.restore();
}
