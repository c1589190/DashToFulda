import { ReadinessError } from '../readiness/model.js';
import { digestOf } from '../storage/digest.js';
import type { Side } from '../model/types.js';
import type { GroundFrontVersion } from './r2-campaign-rules.js';
import { cutMidline, groundMidline } from './r2-ground-midline.js';

const tau = Math.PI * 2, eps = 1e-8;
export interface GroundPoint { x: number; y: number }
export interface GroundDisk extends GroundPoint { id: string; side: Side; radius: number }
export interface GroundFace {
  id: string; ring: string; segment: number; segments: number; length: number; point: GroundPoint;
  pairs: { red: string; blue: string; length: number }[];
  contact: Record<string, number>;
  arcs: {disk:string;from:number;to:number}[];
  lines?: GroundPoint[][];
  contained?: true;
}
const distance = (a: GroundPoint, b: GroundPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const point = (c: GroundDisk, angle: number) => ({ x: c.x + c.radius * Math.cos(angle), y: c.y + c.radius * Math.sin(angle) });
const acos = (x: number) => Math.acos(Math.max(-1, Math.min(1, x)));
const half = (r: number, s: number, d: number) => acos((d*d + r*r - s*s) / (2*d*r));
export function intersectionLength(r: number, s: number, d: number) {
  if (![r,s,d].every(Number.isFinite) || Math.min(r,s) <= 0 || d < 0) throw Error('INVALID_GROUND_DISTANCE');
  if (d > r+s) return undefined;
  if (d === r+s) return 0;
  if (d <= Math.abs(r-s)) return tau * Math.min(r,s);
  return 2 * (r * half(r,s,d) + s * half(s,r,d));
}

export interface GroundArc { circle: GroundDisk; side:Side; from: number; length: number; start: GroundPoint; end: GroundPoint; owners: GroundDisk[] }
// 将所有圆交点作为弧端点；弧内部的覆盖名单恒定。重合圆共享一条弧。
function outline(disks: GroundDisk[], mode: 'intersection' | 'union' = 'intersection') {
  const arcs: GroundArc[] = [], points: GroundPoint[] = [];
  const uncovered=new Set<string>();
  for (const c of disks) {
    const cuts = [Math.PI, 3*Math.PI];
    let duplicate = false;
    for (const b of disks) {
      const raw = distance(c,b), outer=c.radius+b.radius, inner=Math.abs(c.radius-b.radius);
      const d = Math.abs(raw-outer)<eps ? outer : Math.abs(raw-inner)<eps ? inner : raw;
      if (!d && c.radius === b.radius) { if (b.id < c.id) duplicate = true; continue; }
      if (d > c.radius+b.radius || d < Math.abs(c.radius-b.radius)) continue;
      const bearing = Math.atan2(b.y-c.y,b.x-c.x);
      if (d === c.radius+b.radius) {
        if (b.side !== c.side) points.push(point(c,bearing));
      }
      const angle = d===outer ? 0 : d===inner ? (c.radius>b.radius?0:Math.PI) : half(c.radius,b.radius,d);
      for (const a of [bearing-angle,bearing+angle]) cuts.push(Math.PI + ((a+Math.PI) % tau + tau) % tau);
    }
    if (duplicate) continue;
    cuts.sort((a,b)=>a-b);
    for (let i=1; i<cuts.length; i++) {
      const from = cuts[i-1]!, to = cuts[i]!, length = (to-from)*c.radius;
      if (length < eps) continue;
      const mid = point(c,(from+to)/2);
      const owners = disks.filter(b=>distance(mid,b) <= b.radius+eps);
      const inside = (b: GroundDisk) => distance(mid,b) < b.radius-eps;
      let side=c.side;
      if (mode === 'union') {
        if (owners.some(inside)) continue;
      } else {
        if (!owners.some(b=>b.side!==c.side)) { uncovered.add(c.id); continue; }
        const interior=owners.filter(inside);
        if (interior.some(b=>b.side==='red') && interior.some(b=>b.side==='blue')) continue;
        // 敌群的外露边深入己方内部，边外必有一块己方未被覆盖（包括敌群孔洞）。
        for(const b of interior) uncovered.add(b.id);
        if(interior.length) side=interior[0]!.side==='red'?'blue':'red';
      }
      arcs.push({ circle:c, side, from, length, start:point(c,from), end:point(c,to), owners });
    }
  }
  return { arcs, points, uncovered };
}

function trace(arcs: GroundArc[]) {
  const remaining = new Set(arcs), rings: GroundArc[][] = [];
  const west = (a: GroundArc,b: GroundArc) => Math.abs(a.start.x-b.start.x)>eps ? a.start.x-b.start.x : a.start.y-b.start.y;
  while (remaining.size) {
    const first = [...remaining].sort(west)[0]!;
    const ring = [first];
    remaining.delete(first);
    while (distance(ring.at(-1)!.end,first.start)>eps) {
      const prior = ring.at(-1)!;
      const choices = [...remaining].filter(a=>distance(a.start,prior.end)<=eps);
      const next = choices.find(a=>a.circle===prior.circle) ?? (choices.length===1 ? choices[0] : undefined);
      if (!next) throw new ReadinessError('NEEDS_RULING','GROUND_RING_AMBIGUOUS');
      ring.push(next);
      remaining.delete(next);
    }
    rings.push(ring);
  }
  return rings;
}

function makeFace(ring: string, segment: number, segments: number, length: number, position: GroundPoint) {
  const face: GroundFace = { id:`${ring}:${segment}/${segments}`, ring, segment, segments, length, point:position, pairs:[], contact:{}, arcs:[] };
  const add = (owners: GroundDisk[], n: number) => {
    for (const owner of owners) {
      const old = Object.hasOwn(face.contact,owner.id) ? face.contact[owner.id]! : 0;
      Object.defineProperty(face.contact,owner.id,{ value:old+n, enumerable:true, configurable:true });
      if (owner.side==='red') for (const other of owners.filter(o=>o.side==='blue')) {
        const pair = face.pairs.find(p=>p.red===owner.id && p.blue===other.id);
        if (pair) pair.length+=n;
        else face.pairs.push({red:owner.id,blue:other.id,length:n});
      }
    }
  };
  return { face, add };
}

function connected(disks: GroundDisk[]) {
  const groups: GroundDisk[][] = [];
  for (const c of disks) {
    const group = [c];
    for (let i=groups.length-1;i>=0;i--) if (groups[i]!.some(b=>b.side===c.side && distance(b,c)<=c.radius+b.radius+eps)) {
      group.push(...groups.splice(i,1)[0]!);
    }
    groups.push(group);
  }
  return groups;
}

/** 只从锁面时的圆盘恢复同色并集。内含圆保留成员身份，但不在群内画接缝。 */
export function groundCoverage(snapshot: readonly GroundDisk[], face: GroundFace) {
  const groups = connected([...snapshot].sort((a,b)=>a.id<b.id ? -1 : 1))
    .filter(group=>group.some(d=>Object.hasOwn(face.contact,d.id)));
  const disks = groups.flat().sort((a,b)=>a.id<b.id ? -1 : 1);
  const coverage = groups.map(group=>({
    side:group[0]!.side, members:group.map(d=>d.id).sort(),
    arcs:outline(group,'union').arcs.map(({circle,from,length})=>({disk:circle.id,from,to:from+length/circle.radius})),
  }));
  return { disks, coverage };
}

export function groundFrontView(snapshot:{disks:GroundDisk[];second:number;latitude:number},face:GroundFace) {
  return {...groundCoverage(snapshot.disks,face),arcs:face.arcs,latitude:snapshot.latitude,second:snapshot.second,
    segment:face.segment,segments:face.segments,length:face.length,
    ...(face.lines ? {lines:face.lines} : {}),...(face.contained ? {contained:true} : {})};
}

/** 主持待骰与已发布复盘共用同一份锁面几何；不带账本、原令或相邻战场。 */
export function groundBattleMap(snapshot: {disks: GroundDisk[]; second: number}, lock: import('./r2-ground-scheduler.js').GroundLock) {
  const { face, latitude, meeting } = lock;
  const km=6371*Math.PI/180;
  const site={name:'战斗面代表点',lon:face.point.x/(km*Math.cos(latitude*Math.PI/180)),lat:face.point.y/km};
  const front={...groundFrontView({disks:snapshot.disks,second:snapshot.second,latitude},face),meeting,
    ...(lock.meleeLossMultiplier!==undefined ? {meleeLossMultiplier:lock.meleeLossMultiplier} : {}),
    groups:lock.groups.map(g=>({source:g.source,deployments:g.deploymentIds,quota:g.quota,people:g.people}))};
  return {site,front};
}

export function groundFronts(input: readonly GroundDisk[], maxLength = tau*30, version:GroundFrontVersion='ground-fronts-v1') {
  const disks = [...input].sort((a,b)=>a.id<b.id ? -1 : 1);
  if (!(maxLength>0 && Number.isFinite(maxLength)) || disks.some((c,i)=>!c.id || c.id===disks[i-1]?.id ||
    ![c.x,c.y,c.radius].every(Number.isFinite) || c.radius<=0)) throw Error('INVALID_GROUND_DISK');
  const groups = connected(disks);
  const faces: GroundFace[] = [];
  const { arcs, points, uncovered } = outline(disks);
  const ids = new Map<string,number>();
  for (const ring of trace(arcs)) {
    const sources = [...new Set(ring.flatMap(a=>a.owners.map(o=>o.id)))].sort();
    const sides=version!=='ground-fronts-v1' ? groups.filter(g=>g.some(c=>sources.includes(c.id))) : undefined;
    const contained=sides?.some(group=>group.every(c=>!uncovered.has(c.id)));
    const line=sides && !contained ? groundMidline(ring,sides.flat()) : undefined;
    const key = digestOf(sides ? [sources,contained?'contained':line?'midline':'ring'] : sources), index = ids.get(key) ?? 0;
    ids.set(key,index+1);
    const total = (line??ring).reduce((n,a)=>n+a.length,0);
    const count = Math.max(1,Math.ceil(total/maxLength-1e-13)), length = total/count;
    if (count>10000) throw Error('GROUND_SEGMENT_LIMIT');
    for (let i=0;i<count;i++) {
      const {face,add} = makeFace(`${key}:${index}`,i,count,length,ring[0]!.start);
      if(line) {
        Object.assign(face,cutMidline(line,i*length,(i+1)*length,add));
        faces.push(face);
        continue;
      }
      if(contained) face.contained=true;
      let cursor = 0;
      for (const arc of ring) {
        const stop = cursor+arc.length;
        const overlap = Math.min(stop,(i+1)*length)-Math.max(cursor,i*length);
        if (overlap>eps) {
          add(arc.owners,overlap);
          const from=arc.from+Math.max(0,i*length-cursor)/arc.circle.radius;
          face.arcs.push({disk:arc.circle.id,from,to:from+overlap/arc.circle.radius});
        }
        const middle = (i+0.5)*length;
        if (cursor<=middle && middle<stop) face.point=point(arc.circle,arc.from+(middle-cursor)/arc.circle.radius);
        cursor=stop;
      }
      faces.push(face);
    }
  }
  for (const [i,p] of points.entries()) {
    if (points.slice(0,i).some(q=>distance(p,q)<eps)) continue;
    const owners = disks.filter(c=>distance(c,p)<=c.radius+eps);
    if (owners.some(c=>distance(c,p)<c.radius-eps) || arcs.some(a=>distance(a.start,p)<eps || distance(a.end,p)<eps)) continue;
    const {face,add} = makeFace(`point:${digestOf(owners.map(c=>c.id))}`,0,1,0,p);
    add(owners,0); faces.push(face);
  }
  const reserves = disks.filter(c=>!faces.some(f=>Object.hasOwn(f.contact,c.id)) &&
    disks.some(b=>b.side!==c.side && distance(c,b)<=c.radius+b.radius)).map(c=>c.id);
  return { groups:groups.map(group=>group.map(c=>c.id).sort()), faces, reserves };
}
