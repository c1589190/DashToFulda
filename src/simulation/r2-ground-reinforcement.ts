import { ReadinessError } from '../readiness/model.js';
import type { Action } from './r2-campaign-movement.js';
import type { groundScan } from './r2-ground-scan.js';
import type { openR2Fronts } from './r2-open-fronts.js';

type Fronts=ReturnType<typeof openR2Fronts>;
type Scan=ReturnType<typeof groundScan>;
type Pair={red:string;blue:string};
function conflict():never { throw new ReadinessError('NEEDS_RULING','GROUND_LINEAGE_AMBIGUOUS'); }

/** 只打断真正受影响的在场对抗。不因邻近单位的路径端点或无关情报重新摊账。 */
export function groundChanges(fronts:Fronts,scan:Scan,second:number,paths:Map<string,unknown>,deploymentSeconds:number) {
  const cuts=new Set<string>();
  const owners=new Map<string,string>();
  const faces=new Map<string,string>();
  for(const face of scan.faces) for(const p of face.pairs) {
    const id=fronts.held(p.red)?.id;
    if(!id || id!==fronts.held(p.blue)?.id) continue;
    const front=fronts.get(id)!;
    const lock=front.fire.ground!;
    if(front.contact.fromSecond>=second || !lock.matchups.some(m=>m.deploymentId===p.red && m.opponents.includes(p.blue))) continue;
    if((owners.has(face.id) && owners.get(face.id)!==id) || (faces.has(id) && faces.get(id)!==face.id)) conflict();
    owners.set(face.id,id);faces.set(id,face.id);
    if(!!face.contained!==!!lock.face.contained) cuts.add(id);
  }
  function arrival(p:Pair,red:Action,blue:Action) {
    const left=fronts.held(p.red), right=fronts.held(p.blue);
    if(left && right && left.id!==right.id) return conflict();
    const id=left?.id ?? right?.id;
    if(!id) return false;
    const front=fronts.get(id)!;
    const incoming=left ? blue : red;
    const unit=incoming.deploymentId;
    const ready=incoming.deployedAt ?? second+(paths.has(unit) ? deploymentSeconds : 0);
    if(ready>=Math.min(red.until,blue.until,front.contact.toSecond)) return true;
    // 增援从实际抵达地点展开，原部队在此期间仍交火。就绪时才释放旧占位、重验实投。
    if(ready>second) {
      incoming.deployedAt=ready;
      paths.delete(unit);
      scan.boundary=Math.min(scan.boundary,ready);
    } else if(front.contact.fromSecond<second) cuts.add(id);
    else if(front.fire.knownSecond<second) conflict();
    return true;
  }
  function close() {
    for(const id of cuts) fronts.get(id)!.contact.toSecond=second;
    return cuts.size>0;
  }
  return {arrival,close};
}
