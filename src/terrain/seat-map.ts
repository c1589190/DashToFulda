import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { MapMarker, SeatMap } from '../runtime/seat-map.js';
import type { IntelArea } from '../intelligence/types.js';
import { drawBase, viewport, type Viewport, type AreaSelection, width, height, top, bottom } from './seat-basemap.js';

const ink='#122c3c',paper='#fffffa',friendly='#1452ad',enemy='#b41f38',old='#665167',zone='#007c72';
function label(c:SKRSContext2D,text:string,x:number,y:number,size=17,color=paper){
  c.font=`bold ${size}px DejaVu Sans, Arial, sans-serif`;c.textBaseline='middle';c.fillStyle=color;c.fillText(text,x,y);
}
function circle(c:SKRSContext2D,x:number,y:number,r:number){
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);
}
function coverage(c:SKRSContext2D,v:Viewport,area:IntelArea){
  c.save();c.strokeStyle=zone;c.fillStyle=zone+'19';c.lineWidth=3;c.setLineDash([10,5]);
  if(area.kind==='point'||area.kind==='circle'){
    const p=area.kind==='point'?area.point:area.center,{x,y}=v.project(p);
    circle(c,x,y,area.kind==='point'?4:v.km(area.radiusKm,p.lat));
  }else{
    c.beginPath();for(const p of area.points){const {x,y}=v.project(p);c.lineTo(x,y)}
    if(area.kind==='polygon')c.closePath();
  }
  if(area.kind!=='route')c.fill();c.stroke();c.restore();
}
function grid(c:SKRSContext2D,v:Viewport){
  c.save();c.strokeStyle='#384c6040';c.lineWidth=1;
  for(let i=1;i<6;i++){
    const x=i*width/6;c.beginPath();c.moveTo(x,top);c.lineTo(x,bottom);c.stroke();
    label(c,`${v.geoAt(x,top).lon.toFixed(3)} E`,x+4,top+15,14,ink);
  }
  for(let j=1;j<4;j++){
    const y=top+j*(bottom-top)/4;c.beginPath();c.moveTo(0,y);c.lineTo(width,y);c.stroke();
    label(c,`${v.geoAt(0,y).lat.toFixed(3)} N`,6,y-12,14,ink);
  }
  c.restore();
}
function chrome(c:SKRSContext2D,v:Viewport,data:SeatMap){
  c.fillStyle=ink;c.fillRect(0,0,width,top);c.fillRect(0,bottom,width,height-bottom);
  label(c,`${data.seat.toUpperCase()}   /   H+${data.atHour}`,22,33,25);
  label(c,`N  ↑     ${v.center.lat.toFixed(3)} N   ${v.center.lon.toFixed(3)} E`,477,33,19);
  const n=[200,100,50,20,10,5,2,1].find(k=>v.km(k)<=245)??1;
  label(c,`${n} km`,1040,33,19);c.fillRect(1140,31,v.km(n),5);
  for(const x of [1140,1140+v.km(n)])c.fillRect(x,23,3,18);
  let x=22;
  for(const [text,color] of [['F   OWN',friendly],['E   ESTIMATE',enemy],['E*   STALE',old],['C   OBJECTIVE',ink],['RECON',zone],['FOREST','#709468'],['ROAD','#ad7954']] as const){
    c.fillStyle=paper;c.fillRect(x,bottom+13,18,18);c.fillStyle=color;c.fillRect(x+2,bottom+15,14,14);
    label(c,text,x+25,bottom+22,17);x+=Math.max(143,text.length*12+50);
  }
  label(c,'Forest: Winkler et al., HILDA+ 1980 (CC BY 4.0, adapted)    /    Roads: Condeço-Melhorado et al., 1980 (CC0)    /    Orientation only',22,bottom+48,13,'#d8e8eb');
}

function drawMarkers(c:SKRSContext2D,v:Viewport,markers:MapMarker[],focus?:string){
  const entries=markers.filter(m=>v.inside(m.point)).map(m=>({...m,...v.project(m.point)}));
  const visible=entries.filter(m=>m.x>=0&&m.x<width&&m.y>=top&&m.y<bottom);
  const colors=(m:MapMarker)=>m.ref.startsWith('F')?friendly:m.ref.startsWith('C')?ink:m.stale?old:enemy;
  for(const m of entries)if(m.radiusKm){
    c.save();c.lineWidth=2;c.setLineDash([5,4]);c.strokeStyle=colors(m);c.fillStyle=colors(m)+'0c';
    circle(c,m.x,m.y,v.km(m.radiusKm,m.point.lat));c.fill();c.stroke();c.restore();
  }
  const placed=visible.map(m=>({l:m.x-11,r:m.x+11,t:m.y-11,b:m.y+11}));
  visible.sort((a,b)=>Number(b.ref===focus)-Number(a.ref===focus));
  const labeled=new Set<string>();
  for(const m of visible){
    const text=m.ref+(m.stale?'*':''),w=14+text.length*13,h=26;
    for(const offset of [15,43,71,99]){
      const options=[[15,-offset+2],[-15-w,-offset+2],[15,offset-h-2],[-15-w,offset-h-2],[-w/2,-offset-h],[-w/2,offset]] as const;
      let found=false;
      for(const [dx,dy] of options){
        const l=m.x+dx,t=m.y+dy,r=l+w,b=t+h;
        if(l<2||t<top+3||r>width-2||b>bottom-2||placed.some(p=>l<p.r+2&&r>p.l-2&&t<p.b+2&&b>p.t-2))continue;
        placed.push({l,r,t,b});found=true;labeled.add(m.ref);
        c.lineWidth=1.4;c.strokeStyle=colors(m);c.beginPath();c.moveTo(m.x,m.y);c.lineTo(l+w/2,t+h/2);c.stroke();
        c.fillStyle=paper;c.fillRect(l-1,t-1,w+2,h+2);c.fillStyle=colors(m);c.fillRect(l,t,w,h);
        label(c,text,l+6,t+13,18);break;
      }
      if(found)break;
    }
  }
  for(const m of [...visible].reverse()){
    const {x,y}=m;c.save();c.translate(x,y);c.lineWidth=2;c.strokeStyle=paper;c.fillStyle=colors(m);
    if(m.ref.startsWith('C')){circle(c,0,0,10);c.fill();c.stroke();circle(c,0,0,4);c.stroke()}
    else{
      if(m.ref.startsWith('E'))c.rotate(Math.PI/4);
      c.fillRect(-9,-7,18,14);c.strokeRect(-9,-7,18,14);
      if(m.stale)label(c,'?',-4,0,13);
    }
    c.restore();
  }
  return visible.map(({x,y,...m})=>({...m,x:Math.round(x),y:Math.round(y),labelled:labeled.has(m.ref)}));
}

export async function renderSeatMap(layers:SeatMap,area:AreaSelection){
  const v=viewport(layers,area),canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  ctx.save();ctx.beginPath();ctx.rect(0,top,width,bottom-top);ctx.clip();
  await drawBase(ctx,v);grid(ctx,v);
  for(const a of layers.coverage)coverage(ctx,v,a);
  const markers=drawMarkers(ctx,v,layers.markers,area.focus);
  ctx.restore();chrome(ctx,v,layers);
  const png=await canvas.encode('png');
  return {png,info:{width,height,center:v.center,widthKm:width/v.km(1),northWest:v.geoAt(0,top),southEast:v.geoAt(width,bottom),
    coverage:layers.coverage.length,totalVisible:markers.length,outside:layers.markers.length-markers.length,
    markers:markers.slice(0,100),omitted:Math.max(0,markers.length-100)}};
}
