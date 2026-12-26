import type { CampaignState } from '../model/campaign.js';
import { ReadinessError } from '../readiness/model.js';
import type { Action } from './r2-campaign-movement.js';
import type { groundScan } from './r2-ground-scan.js';
import type { openR2Fronts } from './r2-open-fronts.js';

type Fronts=ReturnType<typeof openR2Fronts>;
type Scan=ReturnType<typeof groundScan>;
type Pair={red:string;blue:string};
function conflict():never { throw new ReadinessError('NEEDS_RULING','GROUND_LINEAGE_AMBIGUOUS'); }

/** 增援引起的同秒切段不是空闲窗口。不能以同秒另约新场或旧接触免去拦截复核。 */
export function checkContinuingInterceptors(state:CampaignState, fronts:Fronts, second:number, ids:ReadonlySet<string>) {
  for(const id of ids) {
    const held=fronts.held(id);
    const front=held && fronts.get(held.id);
    const continued=front && front.contact.fromSecond===second && second>state.hour*3600 &&
      state.r2GroundContacts?.some(p=>p.settledSecond===second && p.contest===front.fire.series &&
        (p.red===id || p.blue===id) && front.fire.ground?.matchups.some(m=>m.deploymentId===p.red && m.opponents.includes(p.blue)));
    if(!continued) throw new ReadinessError('NEEDS_RULING','GROUND_TRAVEL_CONFLICT');
  }
}

/** 只打断真正受影响的在场对抗。不因邻近单位的路径端点或无关情报重新摊账。 */
export function groundChanges(fronts:Fronts,scan:Scan,second:number,paths:Map<string,unknown>,deploymentSeconds:number) {
  const cuts=new Set<string>();
  const owners=new Map<string,string>();
  const rings=new Map<string,string>();
  const segments=new Map<string,Map<string,Set<string>>>();
  for(const face of scan.faces) for(const p of face.pairs) {
    const id=fronts.held(p.red)?.id;
    if(!id || id!==fronts.held(p.blue)?.id) continue;
    const front=fronts.get(id)!;
    const lock=front.fire.ground!;
    if(front.contact.fromSecond>=second || !lock.matchups.some(m=>m.deploymentId===p.red && m.opponents.includes(p.blue))) continue;
    // 同一交叠环因长度上限切段，不改变已锁定的实投名单，更不另起一次交火。
    // 两个不同原场挤到同段、一个原场分离到不同环仍需复核。
    if((owners.has(face.id) && owners.get(face.id)!==id) || (rings.has(id) && rings.get(id)!==face.ring)) conflict();
    owners.set(face.id,id);rings.set(id,face.ring);
    if(face.segments>1) {
      const pairs=segments.get(id) ?? new Map<string,Set<string>>();
      const key=JSON.stringify([p.red,p.blue]);
      const matched=pairs.get(key) ?? new Set<string>();
      pairs.set(key,matched.add(face.id));segments.set(id,pairs);
    }
    if(!!face.contained!==!!lock.face.contained) cuts.add(id);
  }
  for(const pairs of segments.values()) {
    // 各实投对位已分离到互不相交的段时，不能当作同一个段重复出现。
    const [first,...others]=pairs.values();
    if(![...first!].some(face=>others.every(faces=>faces.has(face)))) conflict();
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
