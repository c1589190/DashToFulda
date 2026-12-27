import type {CampaignState} from '../model/campaign.js';
import type {SeatId} from '../model/types.js';
import {loadCombatManifest} from '../storage/combat-resources.js';
import {r2CampaignRules,type R2CampaignRules} from '../simulation/r2-campaign-rules.js';
import {bindCampaignRoute,r2Destination,validWithdrawalDestination} from '../simulation/r2-campaign-route.js';
import {pendingRetreat} from '../simulation/r2-retreat.js';
import {r2PointAt} from '../simulation/r2-contacts.js';
import {movementOptions,r2EngagementAuthorization} from '../simulation/r2-movement-orders.js';
import {haversineKm} from '../intelligence/contact.js';
import type {MovementPreviewOptions,MovementPreviewOutcome} from './command-preview-movement.js';

export function previewRules(saveDir:string,state:CampaignState) {
  if(state.combatRules?.version!=='R2')return;
  return r2CampaignRules.parse(loadCombatManifest(saveDir,state.combatRules).rules.r2Campaign);
}
/** R2 冻结的是编制节点；预演只读取本视角中由该节点独立部署的实体，不能回退到母部署。 */
export function r2OrderUnit(state:CampaignState,nodeId:string) {
  const entity=state.deployments?.entities.find(row=>row.formationNodeId===nodeId);
  const unit=entity && state.units[entity.id];
  return unit?.formationNodeId===nodeId ? unit : undefined;
}

/** 仅预演通路与可用时窗。接触、战损、补给中断只能由冻结后的战役试算决定。 */
export function previewR2(options:MovementPreviewOptions,seat:SeatId,config:R2CampaignRules):MovementPreviewOutcome {
  const {unit,action,parameters,state,round}=options;
  const fail={kind:'error' as const,code:'R2_ACTION_ROUTE_UNVERIFIED',message:'请核对行动、时间窗、目的地与连续可用路段'};
  try {
    const before=unit.location;
    const stationary=['attack','defend','hold','delay','screen'].includes(action.type);
    if(!stationary&&!['move','advance','march','withdraw','redeploy'].includes(action.type))return fail;
    const parsed=movementOptions.safeParse(parameters);
    if(!parsed.success){
      if(parsed.error.issues.some(issue=>issue.path[0]==='engagementAuthorization')){
        return {kind:'error',code:'R2_ENGAGEMENT_AUTHORIZATION_INVALID',
          message:`parameters.engagementAuthorization 只接受 ${r2EngagementAuthorization.options.join('、')}`};
      }
      return fail;
    }
    const {engagementAuthorization:authorization,routeLaneIds,withdrawalDestination}=parsed.data;
    if(withdrawalDestination && !validWithdrawalDestination(config,unit.side,withdrawalDestination))return fail;
    const targets=[parameters.destination,parameters.to,parameters.targetPosition].filter(t=>t!==undefined);
    if(targets.length>1 || (stationary&&(routeLaneIds||targets.length)) || action.conditions?.length || action.dependencies?.length)return fail;
    if(action.type==='delay' && (!Number.isSafeInteger(parameters.delaySeconds)||Number(parameters.delaySeconds)<=0))return fail;
    const destination=r2Destination.optional().parse(targets[0]);
    const decision=round.reconRefereeInput?.decisionEffectiveHour ?? round.reconConfig.deadlineHour ?? round.openingHour;
    const start=Math.max(decision,action.startHour??0,action.earliestEffectiveHour??0);
    const end=Math.min(round.targetHour,action.endHour??round.targetHour);
    if(end<=start)return fail;
    const pending=pendingRetreat(state,config,unit.side,unit.id);
    const origin=pending?.paths.at(-1)?.to ?? before;
    const leftAt=Math.max(Math.round(start*3600),pending?.until ?? 0);
    const lanes=stationary || pending?.kind==='rout' || leftAt>=Math.round(end*3600) ? [] :
      bindCampaignRoute({state,seat,side:unit.side,config,second:Math.round(decision*3600),
        from:origin,authorization,destination,routeLaneIds,withdraw:action.type==='withdraw'}).lanes;
    const route=[before],plannedRoute=[before];
    let left=Math.round(end*3600)-leftAt,distanceKm=0,remainingKm=0;
    const closing=Math.round(round.targetHour*3600);
    for(const path of pending?.paths ?? []){
      const from=plannedRoute.at(-1)!;
      plannedRoute.push(path.to);
      if(path.fromSecond>=closing){remainingKm+=haversineKm(from,path.to);continue;}
      const to=path.toSecond<=closing?path.to:r2PointAt(path,closing);
      route.push(to);distanceKm+=haversineKm(from,to);remainingKm+=haversineKm(to,path.to);
    }
    plannedRoute.push(...lanes.map(l=>l.to));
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
