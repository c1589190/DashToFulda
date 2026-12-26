import { layoutNamedCounters, drawCounters } from './cartography.js';

// 只投影主持历史中的局部平面；群界、弧和中点线均由后端确定。
const km = 6371 * Math.PI / 180;
const ink = { blue:'#125d9d', red:'#a73125' };
const side = { blue:'蓝', red:'红' };
function project(front, point) {
  return {lon:point.x/(km*Math.cos(front.latitude*Math.PI/180)),lat:point.y/km};
}
function geo(front, disk, angle, radius = disk.radius) {
  return project(front,{x:disk.x+radius*Math.cos(angle),y:disk.y+radius*Math.sin(angle)});
}

function available(stage,panel) {
  const w=stage.clientWidth, h=stage.clientHeight;
  const below=panel.offsetWidth > w*.65;
  const boundsPanel=panel.getBoundingClientRect(), origin=stage.getBoundingClientRect();
  let height=below ? boundsPanel.top-origin.top : h;
  // 窄屏待骰时，时间线按钮浮在骰窗上方。群界和兵牌都要让出按钮所在行。
  const toggle=below && stage.ownerDocument?.getElementById('branch-toggle')?.getBoundingClientRect();
  if(toggle && toggle.height && toggle.top>origin.top+100) height=Math.min(height,toggle.top-origin.top);
  return {width:below ? w : boundsPanel.left-origin.left,height};
}

export function frontView(front, stage, panel, map, detail) {
  const w=stage.clientWidth, h=stage.clientHeight;
  const {width,height}=available(stage,panel);
  const points=[];
  const bounds=(disk,from,to)=>{
    const step=Math.PI/2;
    for(let i=Math.ceil(from/step);i*step<to;i++) points.push(map.xy(geo(front,disk,i*step)));
    points.push(map.xy(geo(front,disk,from)),map.xy(geo(front,disk,to)));
  };
  if(detail) {
    for(const path of front.lines??[]) for(const p of path) points.push(map.xy(project(front,p)));
    for(const arc of front.arcs) bounds(front.disks.find(d=>d.id===arc.disk),arc.from,arc.to);
    if(!points.length) points.push(map.xy(detail));
  } else for(const disk of front.disks) bounds(disk,0,Math.PI*2);
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const l=Math.min(...xs), r=Math.max(...xs), t=Math.min(...ys), b=Math.max(...ys);
  const {fullWidth,fullHeight}=map.bounds;
  const base=Math.min(w/fullWidth,h/fullHeight);
  const scale=Math.max(base,Math.min(128*base,(width-62)/(r-l||1),(height-62)/(b-t||1)));
  return {zoom:scale/base, x:(fullWidth-l-r)*scale/2+(width-w)/2, y:(fullHeight-t-b)*scale/2+(height-h)/2};
}

function members(review) {
  const front=review.front;
  return front.disks.map(disk=>{
    const group=front.groups?.find(g=>g.source===disk.id);
    const forces=review.forces?.filter(f=>group?.deployments.includes(f.id)) ?? [];
    const committed=forces.reduce((n,f)=>n+f.shares,0);
    return {disk,group,forces,committed,position:geo(front,disk,0,0)};
  });
}

export function frontLegend(box, review, name) {
  const front=review.front;
  const legend=document.createElement('section');
  legend.className='front-key';
  const header=document.createElement('strong');
  header.textContent=`接战位置 · H+${Number((front.second/3600).toFixed(3))}　战斗面 ${front.segment+1}/${front.segments} · ${front.length ? front.length.toFixed(3)+' km' : '点接触'}`;
  legend.append(header);
  if(review.duration) {
    const {continued,seconds,cumulative,factor}=review.duration;
    const duration=document.createElement('strong');
    const time=s=>`${Math.floor(s/3600)}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    duration.textContent=`${continued?'续战 · 沿用首次战果':'首次交火'}　有效 ${time(seconds)} · 累计 ${time(cumulative)} · 新增战损系数 ${Number(factor.toFixed(4))}`;
    legend.append(duration);
  }
  if(front.meleeLossMultiplier!==undefined) {
    const melee=document.createElement('strong');
    melee.textContent=`白刃战 · 双方实投人员和装备战损预算 ×${front.meleeLossMultiplier}（上限为实投）`;
    legend.append(melee);
  }
  const help=document.createElement('small');
  const kind=front.lines?'双方中点线':front.contained?'完整包含的外围':'本面';
  help.textContent=`红蓝边界：同色战斗群　金线：${kind}　金色角标：本面实投。点兵牌查看该单位。`;
  legend.append(help);
  const rows=members(review);
  const inactive=rows.filter(row=>!row.committed);
  const more=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent=`同群未投入 · ${inactive.length} 个单位`;
  more.append(summary);
  for(const {disk,group,forces,committed,position} of rows) {
    const row=document.createElement('div');
    row.dataset.source=disk.id;
    const badge=document.createElement('b');
    badge.className=`front-${disk.side}`;
    badge.textContent=`${side[disk.side]}方 · ${committed?'实投':'仅覆盖'}`;
    row.append(badge,` ${name(disk.id)} · ${disk.radius} km`);
    const info=document.createElement('small');
    info.textContent=`${position.lon.toFixed(4)}°E ${position.lat.toFixed(4)}°N · `+
      (group ? `配额 ${group.quota} / 编入 ${group.people} / 实投 ${committed} 人` : '仅覆盖');
    row.append(info);
    if(group && (group.deployments.length>1 || group.deployments[0]!==disk.id)) {
      const detail=document.createElement('small');
      detail.textContent=group.deployments.map(id=>`${name(id)}（实投 ${forces.find(f=>f.id===id)?.shares??0}）`).join('、');
      row.append(detail);
    }
    (committed || !front.groups ? legend : more).append(row);
  }
  if(front.groups && inactive.length) legend.append(more);
  box.append(legend);
}

// 来源兵牌只借用可见单位的名称、军标和席位；坐标与实投必须取自锁面记录。
export function frontCounters(stage,screen,event,units) {
  const {width,height}=available(stage,event.desk ?? document.getElementById('battle-map'));
  const points=[];
  for(const {disk,position,forces,committed} of members(event.review)) {
    const [x,y]=screen(position);
    if(x<0 || x>width || y<0 || y>height) continue;
    const u=units.find(unit=>unit.id===disk.id && unit.side===disk.side);
    if(u?.hidden || u?.visible===false) continue;
    const name=u?.name ?? forces.find(f=>f.id===disk.id)?.name ?? disk.id;
    const item={id:disk.id,side:disk.side,name,location:position,symbol:u?.symbol,
      formation:{seat:u?.formation?.seat},commandGroup:u?.commandGroup && {code:u.commandGroup.code},committed};
    points.push({x,y,item});
  }
  // 本面永远逐单位显示。沿用常规兵牌的避让和引线，给接触点留空。
  points.sort((a,b)=>Number(!!b.item.committed)-Number(!!a.item.committed));
  return layoutNamedCounters(points,width,height,screen(event.site));
}

export function drawFront(c,screen,event,hits,selected) {
  const front=event.review.front;
  const disks=new Map(front.disks.map(d=>[d.id,d]));
  const arc=(d,from,to,move=true)=>{
    const [x,y]=screen(geo(front,d,0,0));
    const radius=Math.max(Math.abs(screen(geo(front,d,0))[0]-x),Math.abs(screen(geo(front,d,Math.PI/2))[1]-y));
    const count=Math.max(2,Math.ceil((to-from)*Math.sqrt(Math.max(64,radius))));
    for(let i=0;i<=count;i++) {
      const p=screen(geo(front,d,from+(to-from)*i/count));
      if(!i && move) c.moveTo(...p); else c.lineTo(...p);
    }
  };
  const stroke=(color,width)=>{c.lineWidth=width;c.strokeStyle=color;c.stroke();};
  c.save();c.lineJoin='round';c.lineCap='round';
  for(const group of front.coverage) {
    // 同向子路径一次填色，重叠位置不叠加透明度；只描群的外露弧（含孔洞）。
    c.beginPath();
    for(const id of group.members) {arc(disks.get(id),0,2*Math.PI);c.closePath();}
    c.fillStyle=ink[group.side]+'29';c.fill();
    c.beginPath();
    for(const a of group.arcs) arc(disks.get(a.disk),a.from,a.to);
    stroke('#fffde2dc',4);stroke(ink[group.side],2.25);
  }
  c.beginPath();
  if(front.lines) {
    for(const path of front.lines) path.forEach((p,i)=>{
      const xy=screen(project(front,p));
      if(i) c.lineTo(...xy); else c.moveTo(...xy);
    });
  } else if(front.arcs.length) {
    front.arcs.forEach((a,i)=>arc(disks.get(a.disk),a.from,a.to,!i));
  } else c.arc(...screen(event.site),6,0,Math.PI*2);
  stroke('#503516',6);stroke('#ffce41',3);
  const [sx,sy]=screen(event.site);
  const pixelsPerKm=Math.abs(screen({lon:event.site.lon,lat:event.site.lat+1/km})[1]-sy);
  if(front.length*pixelsPerKm<32) {
    // 不放大实际接触长度。用独立指示圈定位极短接触和孤立相切点。
    c.beginPath();c.arc(sx,sy,12,0,Math.PI*2);stroke('#402809',4);stroke('#ffdc56',2);
    c.beginPath();c.moveTo(sx-8,sy-9);c.lineTo(sx-24,sy-26);stroke('#402809',4);stroke('#ffdc56',2);
    c.fillStyle='#402809';c.fillRect(sx-67,sy-38,46,18);
    c.font='bold 12px sans-serif';c.fillStyle='#ffdc56';c.textBaseline='middle';c.textAlign='center';
    c.fillText(front.length?'战斗面':'点接触',sx-44,sy-29);
  }
  drawCounters(c,hits,selected);
  for(const {x,y,items,scale} of hits) if(items[0].committed>0) {
    c.beginPath();c.arc(x+19*scale,y-11*scale,5*scale,0,2*Math.PI);
    c.fillStyle='#ffdc56';c.fill();stroke('#442d10',2);
  }
  c.restore();
}
