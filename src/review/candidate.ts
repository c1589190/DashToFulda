import { verifyFrozenOrders } from '../orders/freeze.js';
import type { FrozenOrders } from '../orders/types.js';
import type { WorkStore } from '../runtime/store.js';
import type { RoundWorkFile, TrialRecord } from '../runtime/work-types.js';
import { selectCombatRules } from '../simulation/combat-selection.js';
import { computeResultDigest, verifySignature } from '../simulation/signing.js';
import type { TrialResult } from '../simulation/types.js';
import { digestOf } from '../storage/digest.js';
import { projectTrace } from './details.js';
import { computeNodeChanges, eventLosses, stateProjector } from './timeline.js';
import type { CampaignState } from '../model/campaign.js';

export function orderEvidence(orders:FrozenOrders, result?:Pick<TrialResult,'r2'|'r1'>) {
  verifyFrozenOrders(orders);
  return Object.values(orders.decisions).map(d=>({
    seat:d.seat, kind:d.kind, version:d.version, units:d.units, text:d.text,
    actions:d.actions?.map(a=>{
      const execution=result?.r2?.actions.filter(row=>row.seat===d.seat && row.actionId===a.actionId)
        .map(({deploymentId,status,reason,encounters})=>({deploymentId,status,reason,encounters})) ??
        result?.r1?.receipts?.filter(row=>row.actionId===a.actionId).map(({status,reason})=>({status,reason}));
      return {actionId:a.actionId,type:a.type,target:a.targetUnitIds ?? a.targetUnit ?? a.targetId,execution};
    }),
  }));
}

export function matchesSignature(store:WorkStore,round:RoundWorkFile, record:TrialRecord) {
  const s=round.signed, review=round.review;
  if(!s || s.trialId!==record.trialId || s.digest!==record.resultDigest || round.phase!=='signed') return false;
  const campaign=store.readCampaign(), signer=s.signerParticipantId;
  if(campaign?.participants[signer]?.status!=='active' || !campaign.appointments.some(a=>
    a.status==='active' && a.participantId===signer && ['host','gm'].includes(a.role))) return false;
  const a=s.signature;
  return !!a && a.trialId===s.trialId && a.digest===s.digest && a.role==='gm' && a.campaignId===round.campaignId &&
    a.openingHour===round.openingHour && a.signerId===s.signerId && a.signerId===s.signerParticipantId && a.signedAt===s.signedAt &&
    (!review || (review.stage==='approved' && !!review.approvedBy && review.trialId===s.trialId && review.resultDigest===s.digest &&
      !!review.blind && review.blind.ordersDigest===round.frozenOrders?.digest));
}

// 只验证保存的输入与结果。待裁的 R2 也允许复核，不能调用重演或发布校验中的试算。
export function checkedTrial(store:WorkStore,round:RoundWorkFile,record:TrialRecord,opening:CampaignState){
  const orders=round.frozenOrders;
  if(!orders || record.status!=='completed' || !/^[A-Za-z0-9_.-]{1,64}$/.test(record.trialId)) throw Error();
  verifyFrozenOrders(orders);
  const file=store.readTrial(round.openingHour,record.trialId);
  if(!file || file.campaignId!==round.campaignId || file.frozenOrdersDigest!==orders.digest) throw Error();
  const r=file.result, after=r.candidateState;
  if(r.trialId!==record.trialId || r.campaignId!==round.campaignId || r.openingHour!==round.openingHour ||
    r.closingHour!==round.targetHour || after.hour!==r.closingHour || after.campaignId!==r.campaignId ||
    orders.campaignId!==r.campaignId || orders.turn!==r.openingHour || r.ordersDigest!==orders.digest ||
    r.openingDigest!==digestOf(opening) || r.refereeDigest!==digestOf(file.refereeInput) ||
    (record.refereeDigest && record.refereeDigest!==r.refereeDigest) || r.reconDigest!==round.reconPublication?.digest ||
    computeResultDigest(r)!==record.resultDigest) throw Error();
  const rules=selectCombatRules(opening,file.refereeInput,store.saveDir);
  if((r.rulesVersion??'traditional')!==rules.version || r.rulesDigest!==record.rulesDigest ||
    digestOf(after.combatRules??null)!==digestOf(opening.combatRules??null) ||
    digestOf(r.combatAdjudication??null)!==digestOf(rules.audit??null)) throw Error();
  const signature=matchesSignature(store,round,record) ? round.signed!.signature : undefined;
  if(signature) verifySignature(r,signature);
  return {r,signature,orders};
}

export function candidateDetail(store:WorkStore, round:RoundWorkFile, record:TrialRecord, opening:CampaignState, privateOrders:boolean){
  const {r,signature,orders}=checkedTrial(store,round,record,opening);
  const project=stateProjector(store.saveDir,true), state=project(r.candidateState);
  const changes=computeNodeChanges(project(opening),state);
  const facts=eventLosses({stateAfter:r.candidateState,r2:r.r2});
  changes.lossEvidence=facts?'events':'legacy-unverified';
  if(facts) changes.losses=facts;
  const trace=projectTrace({...r,stateAfter:r.candidateState,frozenOrders:orders,digest:record.resultDigest!,signature},true,privateOrders);
  return {node:{state,changesFromPrevious:changes,trace,kind:'candidate',label:`H+${state.hour}`,hour:state.hour,
    openingHour:round.openingHour,rules:r.rulesVersion??'traditional'},
    ...(privateOrders ? {orders:orderEvidence(orders,r)}:{})};
}
