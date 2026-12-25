import type {CampaignState} from '../model/campaign.js';
import type {SeatId} from '../model/types.js';
import {loadCombatManifest} from '../storage/combat-resources.js';
import {r2CampaignRules,type R2CampaignRules} from '../simulation/r2-campaign-rules.js';
import {bindCampaignRoute,r2Destination} from '../simulation/r2-campaign-route.js';
import {movementOptions} from '../simulation/r2-movement-orders.js';
import {haversineKm} from '../intelligence/contact.js';
import type {MovementPreviewOptions,MovementPreviewOutcome} from './command-preview-movement.js';

export function previewRules(saveDir:string,state:CampaignState) {
  if(state.combatRules?.version!=='R2')return;
  return r2CampaignRules.parse(loadCombatManifest(saveDir,state.combatRules).rules.r2Campaign);
}
/** 仅预演通路与可用时窗。接触、战损、补给中断只能由冻结后的战役试算决定。 */
export function previewR2(options:MovementPreviewOptions,seat:SeatId,config:R2CampaignRules):MovementPreviewOutcome {
  const {unit,action,parameters,state,round}=options;
  const fail={kind:'error' as const,code:'R2_ACTION_ROUTE_UNVERIFIED',message:'请核对行动、时间窗、目的地与连续可用路段'};
  try {
    const before=unit.location;
    const stationary=['attack','defend','hold','delay','screen'].includes(action.type);
    if(!stationary&&!['move','advance','march','withdraw','redeploy'].includes(action.type))return fail;
    const {engagementAuthorization:authorization,routeLaneIds}=movementOptions.parse(parameters);
    const targets=[parameters.destination,parameters.to,parameters.targetPosition].filter(t=>t!==undefined);
    if(targets.length>1 || (stationary&&(routeLaneIds||targets.length)) || action.conditions?.length || action.dependencies?.length)return fail;
    if(action.type==='delay' && (!Number.isSafeInteger(parameters.delaySeconds)||Number(parameters.delaySeconds)<=0))return fail;
    const destination=r2Destination.optional().parse(targets[0]);
    const decision=round.reconRefereeInput?.decisionEffectiveHour ?? round.reconConfig.deadlineHour ?? round.openingHour;
    const start=Math.max(decision,action.startHour??0,action.earliestEffectiveHour??0);
    const end=Math.min(round.targetHour,action.endHour??round.targetHour);
    if(end<=start)return fail;
    const lanes=stationary?[]:bindCampaignRoute({state,seat,side:unit.side,config,second:Math.round(decision*3600),
      from:before,authorization,destination,routeLaneIds,withdraw:action.type==='withdraw'}).lanes;
    const plannedRoute=[before,...lanes.map(l=>l.to)], route=[before];
    let left=Math.round((end-start)*3600),distanceKm=0,remainingKm=0;
    for(const lane of lanes){
      const f=Math.min(1,left/lane.durationSeconds);
      const {from,to}=lane;
      const length=haversineKm(from,to);
      remainingKm+=length*(1-f);distanceKm+=length*f;
      if(f>0)route.push(f===1?to:{lon:from.lon+(to.lon-from.lon)*f,lat:from.lat+(to.lat-from.lat)*f});
      left=Math.max(0,left-lane.durationSeconds);
    }
    const after=route.at(-1)!;
    return {kind:'projected',movementStatus:remainingKm?'in-progress':'completed',
      stateAfter:{...state,units:{...state.units,[unit.id]:{...unit,location:after}}},
      position:{unitId:unit.id,name:unit.name,side:unit.side,before,after,route,plannedRoute,target:plannedRoute.at(-1),
        distanceKm,remainingKm,moved:distanceKm>0,status:'projected',actionId:action.actionId,intentId:options.intentId,intentVersion:options.intentVersion}};
  }catch{return fail;}
}
