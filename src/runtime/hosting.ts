import type { CampaignState } from '../model/campaign.js';
import type { RoundWorkFile } from './work-types.js';
import { checkReconFeasibility } from '../reconnaissance/feasibility.js';
import { pointInArea } from '../reconnaissance/geometry.js';
import type { ReconRefereeInput } from '../reconnaissance/types.js';
import { digestOf } from '../storage/digest.js';
import { loadCombatManifest } from '../storage/combat-resources.js';
import { r2CampaignRules } from '../simulation/r2-campaign-rules.js';
import type { RefereeInput } from '../simulation/types.js';
import { RuntimeError } from './errors.js';
import type { RunContext } from './core.js';
import { verifyCombatCommit } from '../simulation/combat-selection.js';
import { computeResultDigest } from '../simulation/signing.js';
import { loadPublishedRecon } from '../storage/recon-store.js';

export const centralRecon={deadlineMinutes:15,decisionEffectiveMinutes:15,observationKm:{'point-observation':8},returnRequiredByDefault:true};
export function stop(message:string):never {throw new RuntimeError('INVALID_ROUND_STATE',message)}
export function objective(state:CampaignState) {
  const v=state.victory;
  return v ? {ended:true,winner:v.winner,hour:v.hour,cities:v.cities??[],reason:v.cities?.length?'城市控制':'已发布胜负'} : {ended:false};
}
export function centralManifest(dir:string,state:CampaignState) {
  if(!state.combatRules || state.combatRules.version!=='R2') stop('需要锁定 R2');
  const m=loadCombatManifest(dir,state.combatRules),r=r2CampaignRules.parse(m.rules.r2Campaign);
  if(!r.cityControl || r.groundFronts?.version!=='ground-fronts-v3') stop('需要战斗面 V3 和城市控制');
  return m;
}
export function regularTrial(dir:string,state:CampaignState):RefereeInput {
  const {rules,synthetic}=centralManifest(dir,state);
  return {turn:state.hour,targetTurn:state.hour+4,synthetic,rulesVersion:'R2',rulesDigest:digestOf(rules),rules,
    air:{adjudication:{superiority:{fulda:'contested',northag:'contested'},availableSorties:{blue:0,red:0}},shares:[]},
    ground:{movements:[],engagements:[]},strikes:[]};
}
export function regularRecon(state:CampaignState,r:RoundWorkFile):ReconRefereeInput {
  const rules=r.reconConfig.rules,availableAtHour=state.hour+.25,observedAtHour=state.hour+.2;
  if(!r.frozenRecon || digestOf(rules)!==digestOf(centralRecon)) stop('请复核侦察规则和冻结依据');
  return {turn:state.hour,targetTurn:r.targetHour,rules,deadlineHour:availableAtHour,decisionEffectiveHour:availableAtHour,
    tasks:Object.values(r.frozenRecon.items).filter(i=>i.kind==='recon').map(i=>{
      const area=i.area;
      if(!area || i.method!=='point-observation' || !checkReconFeasibility(state,i,centralRecon).canCoverFully) stop('侦察任务须人工裁定');
      const targets=Object.values(state.units).filter(u=>u.side!==i.side && u.personnel>0 && u.location && pointInArea(u.location,area));
      return {requestId:i.id,status:'completed',coverage:[area],basis:'测试估算：期初部署点，15 分钟原地观察，不另算视线遮挡',
        executions:[{unitIds:i.force.unitIds,startHour:state.hour,endHour:availableAtHour}],
        observations:targets.length ? targets.map((u,n)=>({outcome:'detected',observedAtHour,availableAtHour,
          estimatedPosition:{lon:Math.round(u.location.lon*100)/100,lat:Math.round(u.location.lat*100)/100,errorRadiusKm:1},
          description:'观察区内出现地面活动迹象，番号与规模未明',targetUnitIds:[u.id],linkKind:'true',
          recipients:[{seat:i.seat,availableAtHour}],observationId:`H${state.hour}-${i.id}-${n}`})):[{outcome:'missed',observedAtHour}]};
    })};
}
export function reviewRegular(ctx:RunContext,state:CampaignState,r:RoundWorkFile){
  const last=r.trials.at(-1),dir=ctx.deps.saveDir;
  if(!last || last.status!=='completed' || r.trials.length!==1 || r.interactiveDice?.enabled || r.interactiveDice?.pending ||
      r.review && r.review.stage!=='approved' || !r.jointReviews?.recon || !r.jointReviews.orders || !r.frozenOrders || !r.frozenRecon) stop('请人工核查预演、试算、骰稿及审查链');
  // 冻结摘要、委托、确认和联合预演由签署、提交的共用入口在持锁时复查。
  const f=ctx.deps.store.readTrial(r.openingHour,last.trialId),pub=loadPublishedRecon(dir,r.openingHour);
  if(!f || !pub || pub.publication.signature.digest!==r.reconPublication?.digest || f.result.reconDigest!==r.reconPublication.digest ||
    f.frozenOrdersDigest!==r.frozenOrders.digest || f.result.ordersDigest!==r.frozenOrders.digest ||
    f.result.openingDigest!==digestOf(state) || computeResultDigest(f.result)!==last.resultDigest ||
    digestOf(f.refereeInput)!==digestOf(regularTrial(dir,state)) || !f.result.r2 ||
    f.result.r2.engagements.some(e=>!e.effects.reviewable || !e.dice.digest || e.dice.roll===undefined) ||
    f.result.r2.actions.some(a=>a.status!=='executed') || Object.values(r.frozenOrders.decisions).some(d=>
      d.actions?.some(a=>!f.result.r2!.actions.some(row=>row.actionId===a.actionId && row.candidateId===d.candidateId))) || r.signed && r.signed.digest!==last.resultDigest) stop('原令、执行、侦察、原骰或结果存在待复核差异');
  verifyCombatCommit(dir,state,f.refereeInput,f.result);
  return last.trialId;
}
