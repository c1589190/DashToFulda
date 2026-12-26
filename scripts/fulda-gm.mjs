import {loadPublishedChain} from '../dist/src/storage/campaign-store.js';
import {loadCombatManifest} from '../dist/src/storage/combat-resources.js';
import {digestOf} from '../dist/src/storage/digest.js';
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

export function settle({runtime,host,round,state,saveDir,dm,interactive},publish=false) {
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
  const operationId=`trial-${digestOf([work.frozenOrders.digest,refereeInput]).slice(0,20)}`;
  if(interactive && !work.interactiveDice?.enabled)runtime.setInteractiveDice(host,{openingHour,operationId:`interactive-${operationId}`,enabled:true});
  const completed=work.interactiveDice?.completed;
  const trial=completed?{status:'completed',trialId:completed.trialId,resultDigest:completed.digest}:runtime.runTrial(host,{openingHour,operationId,refereeInput});
  if(trial.status==='awaiting_dice'){console.log('awaiting_dice',trial.trialId);return;}
  if(trial.status!=='completed')throw Error(trial.errorCode??'TRIAL_FAILED');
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
