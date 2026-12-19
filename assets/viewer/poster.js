import { isAnchor, sameGroup } from './command-overlay.js';
import { openingMap } from './poster-map.js';
const colors = {blue:'#145497', red:'#a3342a'};

const view = new URLSearchParams(location.search).get('view') ?? 'gm';
const canvas = document.querySelector('canvas');
const download = document.querySelector('button');
const status = document.querySelector('#status');
const c = canvas.getContext('2d');
const names = {blue:'北约', red:'华约'};
const southSeat = view==='blue:south' || view==='red:south';
const faction = southSeat ? view.split(':')[0] : view;
const ink='#152c3d', paper='#f6f4eb';
const text=(value,x,y,size,color=ink,width=3000,align='left',outline=false)=>{
  c.fillStyle=color;c.font=`600 ${size}px "Microsoft YaHei", "Noto Sans SC", sans-serif`;
  c.textAlign=align;c.textBaseline='middle';
  if(outline)c.strokeText(value,x,y,width);
  c.fillText(value,x,y,width);
};
function block(x,y,w,h,fill){ c.fillStyle=fill;c.fillRect(x,y,w,h); }
async function json(url){
  const r=await fetch(url);
  if(!r.ok)throw Error('开局数据读取失败');
  return r.json();
}
async function opening(){
  if(view==='gm'){
    const p=await json('/api/projection');
    const first=p.nodes.find(n=>n.kind==='opening' && n.hour===0);
    if(!first)throw Error('未找到 H+0 快照');
    return {units:first.state.units,contacts:[],campaignId:p.campaignId};
  }
  if(!Object.hasOwn(names,faction))throw Error('未知视角');
  const frame=await json(`/api/intelligence?node=0&view=${view}`);
  if(frame.view!==view || frame.hour!==0)throw Error('情报时点或阵营不匹配');
  return {...frame,units:frame.units.filter(u=>u.side===faction),contacts:frame.contacts.filter(t=>t.side===faction)};
}
const rows = new Map();
const cell = (col,row) => `${'ABCDEFGH'[col]}${row+1}`;
function gridRef(p){return p ? cell(Math.floor(p.x/234),Math.floor(p.y/218)) : '—';}
function drawGrid(positions){
  const boxes=[...positions.values()];
  c.save();
  for(let col=0;col<8;col++)for(let row=0;row<10;row++){
    const x=624+234*col,y=170+218*row;
    c.lineWidth=1;c.strokeStyle='#233c5055';c.strokeRect(x,y,234,218);
    const [a,b]=[[x+2,y+2],[x+186,y+2],[x+2,y+190],[x+186,y+190]].find(([u,v])=>
      boxes.every(p=>Math.abs(p.x+624-u-23)>p.width/2+24 || Math.abs(p.y+170-v-13)>p.height/2+14)) ?? [x+2,y+2];
    block(a,b,46,26,'#f6f4ebcc');
    text(cell(col,row),a+23,b+13,19,ink,44,'center');
  }
  c.restore();
}
function roster(side,units,x,positions){
  const color=colors[side];
  const count=units.reduce((sum,u)=>sum+u.personnel,0);
  block(x,170,584,84,color);
  text(`${names[side]}   /   ${units.length} 张兵牌`,x+18,212,34,'white');
  if(view==='gm') text(`${count.toLocaleString('en-US')} 人`,x+562,212,32,'white',230,'right');
  const sections=new Set(units.map(u=>u.commandGroup?.code));
  const height=Math.min(40,Math.floor(2090/(sections.size+units.length)));
  const size=Math.min(24,height-3);
  let y=256-height/2,previous=null;
  units.forEach((u,i)=>{
    const group=u.commandGroup;
    if(group?.code!==previous){
      previous=group?.code;
      y+=height;
      block(x,y-height/2,584,height,color);
      text(group?`${group.code}    ${group.name}`:'其他部队及战区指挥部',x+10,y,Math.min(22,size),'white',552);
    }
    y+=height;
    const p=positions.get(u.id);
    const ref=gridRef(p);
    rows.set(u.id,{unit:u,p,x,y,ref,height});
    block(x,y-height/2,584,height,isAnchor(u)?'#ffe7aa':i%2===0?'#e3e7e4':paper);
    text(ref,x+8,y,Math.min(22,size),'#50606b',45);
    text(u.posterCode,x+60,y,Math.min(23,size),color,125);
    text((isAnchor(u)?'★ ':group?.estimated?'* ':'')+u.name,x+193,y,size,ink,view==='gm'?274:380);
    if(view==='gm') text(u.personnel.toLocaleString('en-US'),x+568,y,size,color,100,'right');
  });
}
function reports(contacts){
  block(2516,170,584,84,'#8b560a');
  text('接触报告    /    H+0',2540,212,34,'white');
  let y=315;
  for (const t of contacts){
    const pos=t.estimatedPosition;
    text(`${t.id}   ·   ${{low:'低',medium:'中',high:'高'}[t.confidence]??'未知'}可信度`,2540,y,33,'#794509');
    y+=53;
    for(const line of t.description.match(/.{1,17}/gu)??[]){text(line,2540,y,29);y+=46;}
    text(pos?`估计误差半径 ${pos.errorRadiusKm} 公里`:'位置未定，未在地图落点',2540,y+10,27,'#794509');y+=115;
    if(y>2290)throw Error('报告过多，无法完整排版');
  }
  text('菱形标记与虚线圈为本方情报。',2540,2210,27);
  text('未获证实的番号与兵力不显示。',2540,2260,27);
}
async function render(){
  const [data,vectors]=await Promise.all([opening(),json('/layers.json')]);
  if (!data.units.some(u=>u.id.endsWith('-south-hq'))) {
    for (const link of document.querySelectorAll('a[href$=":south"]')) link.hidden=true;
  }
  const codes=new Set();
  for(const u of data.units){
    u.posterCode=u.id.replace(/^(NATO|WP)-AIR-/,(_,prefix)=>prefix[0]+'-')
      .replace(/^(NATO|WP)-/,'').replace(/^(blue|red)-(.+)$/,(_,side,id)=>side[0].toUpperCase()+'-'+({command:'HQ','north-hq':'NORTH','central-hq':'CEN','south-hq':'SOUTH'}[id]??id));
    if(codes.has(u.posterCode))u.posterCode=u.id;
    codes.add(u.posterCode);
  }
  const order = new Intl.Collator('en',{numeric:true});
  data.units.sort((a,b)=>order.compare(a.commandGroup?.code??'ZZZ',b.commandGroup?.code??'ZZZ') ||
    Number(isAnchor(b))-Number(isAnchor(a)) || order.compare(a.posterCode,b.posterCode));
  const paint=await openingMap(vectors, {tasks:[], ...data});
  canvas.width=3120;canvas.height=2480;
  block(0,0,3120,2480,paper);block(0,0,3120,148,ink);
  const title=view==='gm'?'双方初始兵力总览   /   主持人限阅':`${names[faction]}${southSeat?'南德席':''}初始情报态势   /   本方限阅`;
  text(`H+0     ${title}`,40,74,57,'white');
  text(`${data.campaignId}     /     开局快照`,3070,74,37,'#edcb87',1120,'right');
  const detail=document.querySelector('#detail');
  const clean=document.createElement('canvas');
  clean.width=canvas.width;clean.height=canvas.height;
  const hint='悬停查找 · 点击锁定 · 点击空白放大';
  function redraw(){
    const {source,positions}=paint(detail.checked);
    c.drawImage(source,624,170,1872,2180);
    drawGrid(positions);
    rows.clear();
    for(const side of view==='gm'?['blue','red']:[faction]){
      const units=data.units.filter(u=>u.side===side);
      roster(side,units,side==='red'&&view==='gm'?2516:20,positions);
    }
    canvas.dataset.counters=source.dataset.counters;
    canvas.dataset.contacts=source.dataset.contacts;
    clean.getContext('2d').drawImage(canvas,0,0);
    pinned=null;highlight(null);
  }
  if(view!=='gm')reports(data.contacts);
  block(0,2372,3120,108,ink);
  text('★ 司令部或直属群代示    /    * 归属推定    /    名册按编制分组，指挥权依席位而定',40,2425,30,'white');
  text('地形  Mapzen / AWS    ·    现代高程    ·    兵棋推演',3070,2425,27,'#bcd2dd',1100,'right');
  document.querySelector(`a[href="?view=${view}"]`).setAttribute('aria-current','page');
  canvas.setAttribute('aria-label',title);canvas.hidden=false;
  let pinned=null, active;
  function hit(event){
    const rect=canvas.getBoundingClientRect();
    const x=(event.clientX-rect.left)*canvas.width/rect.width;
    const y=(event.clientY-rect.top)*canvas.height/rect.height;
    for(const row of rows.values()){
      if(x>=row.x && x<row.x+584 && Math.abs(y-row.y)<row.height/2)return row;
      const p=row.p;
      if(p && Math.abs(x-624-p.x)<=p.width/2 && y>=170+p.y-p.height/2-(isAnchor(row.unit)?16:0) && y<=170+p.y+p.height/2)return row;
    }
    return null;
  }
  function highlight(row){
    if(row===active)return;
    active=row;c.drawImage(clean,0,0);
    status.textContent=hint;
    if(!row)return;
    const {unit,p,x,y,ref,height}=row;
    status.textContent=[ref,unit.posterCode,unit.name,unit.commandGroup?.name].filter(Boolean).join(' · ');
    c.save();c.strokeStyle=colors[unit.side];c.lineWidth=4;
    if(isAnchor(unit))for(const other of rows.values()){
      if(other===row || !sameGroup(unit,other.unit))continue;
      block(other.x,other.y-other.height/2,584,other.height,'#ffca4540');
      if(!other.p)continue;
      const {x:a,y:b,width:w,height:h}=other.p;
      c.strokeStyle=ink;c.lineWidth=8;c.strokeRect(624+a-w/2-3,170+b-h/2-3,w+6,h+6);
      c.strokeStyle='#ffda57';c.lineWidth=5;c.strokeRect(624+a-w/2-3,170+b-h/2-3,w+6,h+6);
    }
    c.strokeStyle=colors[unit.side];c.lineWidth=4;
    block(x,y-height/2,584,height,'#ffca4540');c.strokeRect(x,y-height/2,584,height);
    if(p){
      const a=624+p.x,b=170+p.y;
      c.beginPath();c.moveTo(x<624?604:2516,y);c.lineTo(a+(x<624?-1:1)*(p.width/2+6),b);c.stroke();
      for(const [color,width] of [[ink,10],['#ffda57',6]]){
        c.lineWidth=width;c.strokeStyle=color;c.strokeRect(a-p.width/2-6,b-p.height/2-6,p.width+12,p.height+12);
      }
    }
    c.restore();
  }
  canvas.onpointermove=e=>{if(!pinned)highlight(hit(e));};
  canvas.onpointerleave=()=>{if(!pinned)highlight(null);};
  canvas.onclick=e=>{
    const row=hit(e);
    if(!row&&!pinned)canvas.classList.toggle('full');
    pinned=pinned===row?null:row;highlight(pinned);
  };
  detail.onchange=redraw;
  redraw();
  download.disabled=false;
  download.onclick=()=>clean.toBlob(blob=>{
    if(!blob){status.textContent='生成 PNG 失败';return;}
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download=`${data.campaignId}-H0-${view.replace(':','-')}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  });
}
render().catch(error=>{status.textContent=error.message;});
