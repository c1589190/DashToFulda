import type { CampaignState } from '../model/campaign.js';
import type { Side } from '../model/types.js';
import { ReadinessError } from '../readiness/model.js';
import { digestOf } from '../storage/digest.js';
import type { TacticWindowReceipt } from '../tactics/settlement.js';
import { parseR2DiceDraft, type R2DiceDraft } from './r2-draft-store.js';
import type { GroundLock } from './r2-ground-scheduler.js';
import type { GroundFace } from './r2-ground-fronts.js';

type Pair = { red:string; blue:string };
export const pairId=(red:string,blue:string)=>JSON.stringify([red,blue]);
export interface GroundSeries {
  dice:R2DiceDraft;
  attack:Side;
  effectiveSeconds:number;
  settledSecond:number;
  lossEvent:string;
  paid:{deploymentId:string; tactics:string[]}[];
  digest:string;
}
function conflict():never { throw new ReadinessError('NEEDS_RULING','GROUND_CONTINUATION_CONFLICT'); }
function ambiguous():never { throw new ReadinessError('NEEDS_RULING','GROUND_LINEAGE_AMBIGUOUS'); }
const root=(s:GroundSeries)=>s.dice.contest.engagementId;
const links=(state:CampaignState,id:string)=>state.r2GroundContacts?.filter(p=>p.contest===id) ?? [];
function checksum(state:CampaignState,{digest:_,...basis}:GroundSeries) {
  return digestOf([basis,links(state,basis.dice.contest.engagementId)]);
}

/** 一轮入口只校验一次；未签副本内的新时段要到节点总结算才会有核销行。 */
export function checkGroundSeries(state:CampaignState, enabled:boolean) {
  const contacts=state.r2GroundContacts ?? [], series=state.r2GroundSeries ?? [];
  if(!enabled) { if(series.length) conflict(); return; }
  const ids=new Set<string>();
  for(const entry of series) {
    const dice=parseR2DiceDraft(entry.dice), id=root(entry), last=entry.settledSecond;
    const pairs=links(state,id);
    if(ids.has(id) || !pairs.length || entry.digest!==checksum(state,entry) ||
      dice.contest.campaignId!==state.campaignId || dice.contest.rulesDigest!==state.combatRules?.digest ||
      !Number.isSafeInteger(last) || last>state.hour*3600 || !Number.isSafeInteger(entry.effectiveSeconds) ||
      entry.effectiveSeconds<=0 || entry.effectiveSeconds>last-dice.contest.openingSecond ||
      !state.lossLedger?.r2BatchDigests?.[digestOf(entry.lossEvent)] ||
      pairs.some(p=>p.diceDigest!==dice.digest || p.openingHour*3600!==dice.contest.openingSecond || p.settledSecond>last)) conflict();
    ids.add(id);
  }
  if(contacts.some(p=>!ids.has(p.contest)) || new Set(contacts.map(p=>pairId(p.red,p.blue))).size!==contacts.length) conflict();
}

export function retainGroundContacts(state:CampaignState,pairs:Pair[]) {
  if(!state.r2GroundContacts) return;
  const present=new Set(pairs.map(p=>pairId(p.red,p.blue)));
  const retained=state.r2GroundContacts.filter(p=>present.has(pairId(p.red,p.blue)));
  if(retained.length===state.r2GroundContacts.length) return;
  if(retained.length) state.r2GroundContacts=retained;
  else delete state.r2GroundContacts;
  if(state.r2GroundSeries) {
    const remaining=state.r2GroundSeries.filter(s=>links(state,root(s)).length);
    for(const s of remaining) s.digest=checksum(state,s);
    if(remaining.length) state.r2GroundSeries=remaining;
    else delete state.r2GroundSeries;
  }
}

/** 先按未脱离且本刻有资格的对位认原场，再决定几何切段中的唯一承接面。
 * 只有同环、所有对位共同覆盖，且已有段仍在或各对位的最长接触段一致时才能消歧。 */
export function continuationSegments(state:CampaignState,faces:GroundFace[],eligible:Pair[]) {
  const active=new Set(eligible.map(p=>pairId(p.red,p.blue)));
  const owners=new Map<string,string>();
  for(const series of state.r2GroundSeries ?? []) {
    const old=links(state,root(series)).filter(p=>active.has(pairId(p.red,p.blue)));
    if(!old.length) continue;
    const lengths=old.map(p=>new Map(faces.flatMap(f=>{
      const row=f.pairs.find(q=>p.red===q.red && p.blue===q.blue);
      return row ? [[f,row.length] as const] : [];
    })));
    const candidates=[...new Set(lengths.flatMap(m=>[...m.keys()]))];
    if(candidates.length<2) continue;
    if(new Set(candidates.map(f=>f.ring)).size!==1) return ambiguous();
    const common=candidates.filter(f=>lengths.every(m=>m.has(f)));
    const previous=common.filter(f=>old.every(p=>p.face===f.id));
    const maxima=lengths.map(m=>Math.max(...m.values()));
    const best=previous.length ? previous : common.filter(f=>lengths.every((m,i)=>maxima[i]!-m.get(f)!<=1e-8));
    if(best.length!==1) return ambiguous();
    for(const p of old) owners.set(pairId(p.red,p.blue),best[0]!.id);
  }
  return owners;
}

interface GroundTurnover {
  actual:readonly Pair[];
  deployed:ReadonlySet<string>;
  paths:{has(id:string):boolean};
  actions:ReadonlyMap<string,{encounters:readonly string[];stopped?:string}>;
  origins:ReadonlyMap<string,string>;
}

type PriorPair=Pair & {contest:string};

/** 两个原场必须通过同一实际部署相连；同一几何面或同一母体不够。 */
function merger(pairs:PriorPair[]) {
  const ids=[...new Set(pairs.map(p=>p.contest))].sort();
  if(ids.length!==2 || !pairs.some(p=>pairs.some(q=>p.contest!==q.contest && (p.red===q.red || p.blue===q.blue)))) return ambiguous();
  return {mergedFrom:ids};
}

/** 先排除已续行或因战果退出的旧对手，再区分独立新敌、复战与合并。 */
function resolveTurnover(old:PriorPair[],{actual,deployed,paths,actions,origins}:GroundTurnover) {
  const retained=new Set<string>(), withdrawn=new Set<string>();
  const resumed=old.filter(p=>deployed.has(p.red) && deployed.has(p.blue));
  for(const {red,blue} of old) {
    if(deployed.has(red) && deployed.has(blue)) continue;
    if(!deployed.has(red) && !deployed.has(blue)) return ambiguous();
    const [stay,leave]=deployed.has(red)?[red,blue]:[blue,red];
    const action=actions.get(leave);
    if(!action?.encounters.length || !(paths.has(leave) || action.stopped==='combat-disengagement' || action.stopped==='combat-movement')) return ambiguous();
    retained.add(stay);withdrawn.add(leave);
  }
  if(retained.size>1 || deployed.size<2) return ambiguous();
  if(resumed.some(p=>!actual.some(q=>q.red===p.red && q.blue===p.blue))) return ambiguous();
  const source=(id:string)=>{
    while(origins.has(id)) id=origins.get(id)!;
    return id;
  };
  const former=new Set([...withdrawn].map(source));
  if([...deployed].some(id=>former.has(source(id)))) return ambiguous();
  if(new Set(resumed.map(p=>p.contest)).size>1) return merger(resumed);
  if(resumed.some(p=>!retained.has(p.red) && !retained.has(p.blue))) return ambiguous();
  return resumed[0]?.contest;
}

/** 不靠几何面编号、命令编号或数组次序找原骰。一个来源不能同时交给两个面。 */
export function matchGroundSeries(state:CampaignState,pairs:Pair[],claimed:Set<string>,turnover?:GroundTurnover) {
  const keys=new Set(pairs.map(p=>pairId(p.red,p.blue)));
  const old=state.r2GroundContacts?.filter(p=>keys.has(pairId(p.red,p.blue))) ?? [];
  if(!old.length) return;
  if(old.some(p=>claimed.has(p.contest))) return ambiguous();
  const id=old.every(p=>p.contest===old[0]!.contest) ? old[0]!.contest :
    turnover ? resolveTurnover(old,turnover) : ambiguous();
  if(id===undefined) return;
  if(typeof id!=='string') {
    for(const source of id.mergedFrom) claimed.add(source);
    return id;
  }
  claimed.add(id);
  return state.r2GroundSeries?.find(s=>root(s)===id) ?? conflict();
}

export function previousGroundSeries(state:CampaignState,id:string,series:string|undefined,from:number) {
  if(id===series) return;
  const prior=state.r2GroundSeries?.find(s=>root(s)===series);
  if(!prior || prior.settledSecond>from) return conflict();
  return prior;
}

function actualPairs(state:CampaignState,lock:GroundLock) {
  const red=new Set(state.deployments!.entities.filter(e=>e.side==='red').map(e=>e.id));
  return lock.matchups.filter(m=>red.has(m.deploymentId)).flatMap(m=>m.opponents.map(blue=>({red:m.deploymentId,blue})));
}

export function verifyExposedSeries(state:CampaignState,lock:GroundLock,prior:GroundSeries|undefined) {
  const actual=actualPairs(state,lock);
  if(lock.mergedFrom) {
    // 正面上限或战术回退可能排除一端。再次核对来源，缺场不能按合并取骰。
    const exposed=new Set(actual.map(p=>pairId(p.red,p.blue)));
    const old=state.r2GroundContacts?.filter(p=>exposed.has(pairId(p.red,p.blue))) ?? [];
    if(prior || digestOf(merger(old).mergedFrom)!==digestOf(lock.mergedFrom)) ambiguous();
    return;
  }
  const exact=matchGroundSeries(state,actual,new Set());
  if(exact===prior) return;
  // 正面接替时旧接触对可能已不上场。只有仍在同面且有一端实际接续才能沿用，不能复制到新分遣面。
  if(exact || !prior || !links(state,root(prior)).some(old=>actual.some(p=>p.red===old.red || p.blue===old.blue))) ambiguous();
}

export function settleGroundContact(state:CampaignState,lock:GroundLock,dice:R2DiceDraft,settledSecond:number,
  node?:{attack:Side;effectiveSeconds:number;lossEvent:string;commitments:TacticWindowReceipt[]}) {
  const contest=dice.contest.engagementId;
  for(const {red,blue} of actualPairs(state,lock)) {
    const rows=state.r2GroundContacts??=[];
    const row={red,blue,openingHour:dice.contest.openingSecond/3600,contest,face:lock.face.id,batch:lock.batch,diceDigest:dice.digest,settledSecond};
    const old=node && rows.find(p=>p.red===red && p.blue===blue);
    if(old) Object.assign(old,row);
    else rows.push(row);
  }
  if(!node) return;
  const all=state.r2GroundSeries??=[];
  // 仅迁移本段实投对位。其余仍有接触的原场保留原骰、已付记录和累计时钟。
  for(const id of lock.mergedFrom ?? []) {
    const index=all.findIndex(s=>root(s)===id);
    if(index<0 || id===contest) return conflict();
    if(!links(state,id).length) all.splice(index,1);
    else all[index]!.digest=checksum(state,all[index]!);
  }
  const existing=all.find(s=>root(s)===contest);
  const paid=existing?.paid ?? [];
  for(const {scope:{deploymentId},effectiveDigest} of node.commitments) {
    let unit=paid.find(p=>p.deploymentId===deploymentId);
    if(!unit) paid.push(unit={deploymentId,tactics:[]});
    if(!unit.tactics.includes(effectiveDigest)) unit.tactics.push(effectiveDigest);
  }
  const basis={dice,attack:node.attack,settledSecond,effectiveSeconds:node.effectiveSeconds,lossEvent:node.lossEvent,paid,digest:''};
  basis.digest=checksum(state,basis);
  if(existing) Object.assign(existing,basis);
  else all.push(basis);
}
