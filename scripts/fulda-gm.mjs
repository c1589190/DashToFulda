import {loadPublishedChain} from '../dist/src/storage/campaign-store.js';
import {loadCombatManifest} from '../dist/src/storage/combat-resources.js';
import {digestOf} from '../dist/src/storage/digest.js';
import {inputDigest} from '../dist/src/runtime/core.js';
import {appendLiveBranch} from '../dist/src/timeline/live-branch.js';
import {seats} from './fulda-brief.mjs';

export function checkReviews(round,stage,status='confirmed') {
  for(const seat of seats) {
    const i=Object.values(round.commandInterpretations).find(i=>i.seat===seat&&i.stage===stage);
    if(i?.status!==status || i.confirmation?.contentDigest!==i.contentDigest || i.confirmation?.confirmedBy.role!=='dm') throw Error('DM_CONFIRM_REQUIRED');
    const current=i.versions.at(-1);
    const approved=Object.values(round.commandAssessments).some(a=>a.intentId===i.intentId && a.status==='completed' && a.reviewer.role==='ga' &&
      !a.findings.some(f=>f.severity==='critical') && ((a.version===current.version && a.contentDigest===i.contentDigest) ||
      (a.version===current.version-1 && a.contentDigest===i.versions.at(-2)?.contentDigest && a.suggestedCandidate && current.submittedBy?.role==='ga' && digestOf(a.suggestedCandidate)===digestOf(current.inputCandidate))));
    if(!approved)throw Error('GA_REQUIRED');
  }
}

// 普通重放只读回最近一次操作。显式指定末次失败编号才允许另发试算，重复指定仍复用同一次回执。
export function settlementOperation(work,refereeInput,retryFailed) {
  const base=`trial-${digestOf([work.frozenOrders.digest,refereeInput]).slice(0,20)}`;
  const digest=inputDigest('trial_run',{openingHour:work.openingHour,refereeInput});
  let id=base;
  for(const trial of work.trials) {
    const prior=work.receipts[id];
    if(trial.status!=='failed' || prior?.method!=='trial_run' || prior.requestDigest!==digest ||
        prior.result?.trialId!==trial.trialId || !['failed','needs_ruling'].includes(prior.result.status)) continue;
    const next=`${base}-retry-${trial.trialId}`;
    if(retryFailed===trial.trialId) {
      if(!work.receipts[next] && (work.phase!=='orders_frozen' || work.signed || work.interactiveDice?.enabled ||
          work.trials.at(-1)!==trial || work.trials.some(t=>t.status==='completed'))) throw Error('RETRY_NOT_ALLOWED');
      return next;
    }
    if(!work.receipts[next]) break;
    id=next;
  }
  if(retryFailed!==undefined) throw Error('RETRY_NOT_ALLOWED');
  return id;
}

export function settle({runtime,host,round,state,saveDir,dm,interactive,retryFailed},publish=false) {
  const work=round();
  const {openingHour,targetHour}=work;
  if(state.hour!==openingHour || work.phase==='published')throw Error('ALREADY_PUBLISHED');
  if(!work.reconPublication || !work.frozenOrders) throw Error('FREEZE_REQUIRED');
  for(const stage of ['recon','orders'])checkReviews(work,stage,'frozen');
  const {version,rules,synthetic}=loadCombatManifest(saveDir,state.combatRules);
  if(version!=='R2'||synthetic||!rules.r2Campaign.cityControl)throw Error('RULES_NOT_READY');
  const refereeInput={turn:openingHour,targetTurn:targetHour,synthetic,rulesVersion:version,rules,rulesDigest:digestOf(rules),
    air:{adjudication:{superiority:{fulda:'contested',northag:'contested'},availableSorties:{blue:0,red:0}},shares:[]},
    ground:{movements:[],engagements:[]},strikes:[]};
  if(retryFailed!==undefined && (interactive || publish)) throw Error('RETRY_NOT_ALLOWED');
  const operationId=settlementOperation(work,refereeInput,retryFailed);
  if(interactive && !work.interactiveDice?.enabled)runtime.setInteractiveDice(host,{openingHour,operationId:`interactive-${operationId}`,enabled:true});
  const completed=work.interactiveDice?.completed;
  const trial=completed?{status:'completed',trialId:completed.trialId,resultDigest:completed.digest}:runtime.runTrial(host,{openingHour,operationId,refereeInput});
  if(trial.status==='awaiting_dice'){console.log('awaiting_dice',trial.trialId);return;}
  if(trial.status!=='completed') {
    const reason=trial.missing?.find(code=>/^(GROUND|R2)_[A-Z_]+$/.test(code));
    if(/^[A-Za-z0-9_.-]{1,64}$/.test(trial.trialId))console.error('试算编号',trial.trialId);
    throw Error(reason??trial.errorCode??'TRIAL_FAILED');
  }
  const result=runtime.store.readTrial(openingHour,trial.trialId).result;
  if(!result.r2 || result.ordersDigest!==work.frozenOrders.digest || result.reconDigest!==work.reconPublication.digest ||
      result.candidateState.hour!==targetHour ||result.r2.engagements.some(e=>!e.effects.reviewable||e.dice.table.cells.reduce((s,n)=>s+n,0)!==100))throw Error('TRIAL_MISMATCH');
  console.log(`H+${targetHour} 六维试算`,trial.trialId,'行动',result.r2.actions.length,'交战',result.r2.engagements.length);
  if(!publish)return;
  if(!work.trials.some(t=>t.status==='completed'&&t.resultDigest===trial.resultDigest))throw Error('REVIEW_TRIAL_FIRST');
  runtime.signTrial(host,{openingHour,operationId:`sign-${trial.trialId}`,trialId:trial.trialId});
  runtime.publishRound(host,{openingHour,operationId:`publish-${trial.trialId}`});
  appendLiveBranch(saveDir);
  const history=loadPublishedChain(saveDir).rounds.at(-1).history;
  if(history.digest!==trial.resultDigest||history.closingHour!==targetHour)throw Error('PUBLICATION_MISMATCH');
  for(const seat of seats){
    const b=runtime.getSeatBriefing(dm(seat),{seat});
    if(b.officialHour!==targetHour||b.previousRound?.openingHour!==openingHour)throw Error('NO_ROUND_RECEIPT');
    console.log(seat,`H+${targetHour} 已收战报`);
  }
}
