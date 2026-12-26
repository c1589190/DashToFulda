import type { DeploymentEntity } from '../deployment/types.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';
import { r2RangeWindow, type R2TrajectorySegment } from './r2-contacts.js';
import { groundFronts, type GroundDisk } from './r2-ground-fronts.js';
import { groundDistance } from './r2-distance.js';

type Rules=NonNullable<R2CampaignRules['groundFronts']>;
const km=6371*Math.PI/180;
export function groundScan(units:DeploymentEntity[], paths:ReadonlyMap<string,R2TrajectorySegment>,
  fromSecond:number,toSecond:number,rules:Rules) {
  const window={fromSecond,toSecond};
  const rows=units.filter(e=>e.status!=='destroyed').map(e=>{
    const value=Object.hasOwn(rules.radii,e.formationNodeId)?rules.radii[e.formationNodeId]:undefined;
    const radius=Math.max(rules.minimumKm,value?.km??0);
    const disk:GroundDisk={id:e.id,side:e.side,radius,x:e.location.lon*km*Math.cos(rules.latitude*Math.PI/180),y:e.location.lat*km};
    const path=paths.get(e.id)??{...window,from:e.location,to:e.location};
    return {disk,path,discovery:value?.discoveryKm??rules.discoveryKm};
  }).sort((a,b)=>a.disk.id.localeCompare(b.disk.id));
  let boundary=toSecond;
  const pairs=[];
  for(const [i,a] of rows.entries()) for(const b of rows.slice(i+1)) {
    const radius=a.disk.radius+b.disk.radius;
    const d=Math.hypot(a.disk.x-b.disk.x,a.disk.y-b.disk.y);
    const moving=[a.path,b.path].some(p=>p.from.lon!==p.to.lon || p.from.lat!==p.to.lat);
    const same=a.disk.side===b.disk.side;
    let grazing=false;
    const limits=new Set(same?[radius]:[radius,a.discovery,b.discovery]);
    // 内切（含等半径同心）是中点线版本进入或离开整圈接触的边界，不新增取骰资格。
    if(rules.version!=='ground-fronts-v1') limits.add(Math.abs(a.disk.radius-b.disk.radius));
    if(moving) for(const limit of limits) {
      const cut=r2RangeWindow(a.path,b.path,window,limit,true,rules.latitude);
      if(!cut) continue;
      boundary=Math.min(boundary,cut.fromSecond>fromSecond ? cut.fromSecond : cut.toSecond);
      if(limit===radius && cut.fromSecond===fromSecond && cut.toSecond===fromSecond+1 && cut.toSecond<toSecond) grazing=true;
    }
    if(same || d>radius+1e-8) continue;
    const [red,blue]=a.disk.side==='red'?[a,b]:[b,a];
    const receipt=groundDistance(red.disk.radius,blue.disk.radius,Math.abs(d-radius)<=1e-8?radius:d,rules.version)!;
    pairs.push({red:red.disk.id,blue:blue.disk.id,receipt,grazing,redSees:d<=red.discovery+1e-9,blueSees:d<=blue.discovery+1e-9});
  }
  const disks=rows.map(r=>r.disk);
  return {boundary,pairs,disks,...groundFronts(disks,rules.maxLengthKm,rules.version)};
}
