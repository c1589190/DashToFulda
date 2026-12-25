import { rules, seats } from './fulda-brief.mjs';
import { checkReconFeasibility } from '../dist/src/reconnaissance/feasibility.js';
import { pointInArea } from '../dist/src/reconnaissance/geometry.js';
import { loadPublishedRecon } from '../dist/src/storage/recon-store.js';

export function observe(state,item) {
  const feasible = checkReconFeasibility(state,item,rules);
  if (item.method !== 'point-observation' || !feasible.canCoverFully) throw Error('RECON_NEEDS_RULING');
  const targets = Object.values(state.units).filter(u=>u.side!==item.side && u.personnel>0 && u.location && pointInArea(u.location,item.area));
  const observedAtHour = state.hour + 0.2, availableAtHour = state.hour + rules.decisionEffectiveMinutes/60;
  const observations = targets.length ? targets.map((u,i)=>({outcome:'detected',observedAtHour,availableAtHour,
    estimatedPosition:{lon:Math.round(u.location.lon*100)/100,lat:Math.round(u.location.lat*100)/100,errorRadiusKm:1},
    description:'观察区内出现地面活动迹象，番号与规模未明',targetUnitIds:[u.id],linkKind:'true',
    recipients:[{seat:item.seat,availableAtHour}],observationId:`H${state.hour}-${item.side}-obs-${i}`})) : [{outcome:'missed',observedAtHour}];
  return {requestId:item.id,status:'completed',coverage:[item.area],
    basis:'GM 本局估算：15分钟原地观察，按8公里范围核对申请区；以本轮期初部署点判定活动迹象，不推断番号，不额外计算视线遮挡。',
    executions:[{unitIds:item.force.unitIds,startHour:state.hour,endHour:availableAtHour}],observations};
}
export function publish({runtime,host,saveDir,state,round,dm}) {
  const requests = Object.values(round().frozenRecon.items).filter(i=>i.kind==='recon');
  const tasks = requests.map(i=>observe(state,i));
  const openingHour=state.hour,decisionEffectiveHour=openingHour+rules.decisionEffectiveMinutes/60;
  runtime.publishRecon(host,{openingHour,operationId:`publish-recon-${openingHour}`,referee:{turn:openingHour,targetTurn:round().targetHour,deadlineHour:openingHour+rules.deadlineMinutes/60,decisionEffectiveHour,rules,tasks}});
  const published = loadPublishedRecon(saveDir,openingHour).publication;
  if (published.result.decisionEffectiveHour!==decisionEffectiveHour) throw Error('WRONG_PUBLICATION_TIME');
  for (const seat of seats) {
    const receipt = runtime.getReconReceipt(dm(seat),{openingHour,seat});
    const expected = requests.filter(i=>i.seat===seat);
    if (receipt.tasks.length!==expected.length || !receipt.tasks.every(t=>expected.some(i=>i.id===t.requestId) && t.coveredFraction>=0.999 && t.observations.length)) throw Error('INVALID_RECON_RECEIPT');
    console.log(`H+${decisionEffectiveHour}`,seat,'回执',receipt.tasks.length,'覆盖',receipt.tasks.map(t=>t.coveredFraction),'未发现',receipt.tasks.filter(t=>t.negativeFinding).length);
  }
}
