import type { SeatId } from "../model/types.js";
import type { R2TrialSummary } from "../simulation/r2-ground-phase.js";

function ownMovements(summary: R2TrialSummary, deploymentId: string, actionId: string) {
  type Row = R2TrialSummary["movement"][number];
  const visible: Row[] = [];
  for (const row of summary.movement) {
    if (row.deploymentId !== deploymentId || row.actionId !== actionId) continue;
    const last = visible.at(-1);
    // 不让无关情报投放或并行战场的调度切点变成席位可见事件。
    if (last && last.laneId === row.laneId && last.toSecond === row.fromSecond && last.to.lon === row.from.lon && last.to.lat === row.from.lat) {
      last.to = row.to;
      last.toSecond = row.toSecond;
    } else visible.push({ ...row });
  }
  return visible.map(row => ({ arrived: row.to, startSecond: row.fromSecond, endSecond: row.toSecond }));
}

/** 仅公开本部署实际进度，不复制内含对位凭据的整份计划。 */
function ownRetreat(summary: R2TrialSummary, action: R2TrialSummary['actions'][number]) {
  const resumed = summary.withdrawals?.find(row => row.deploymentId === action.deploymentId)?.retreat;
  const retreats = summary.engagements.flatMap(row => [row.effects.motion.a,row.effects.motion.b,...row.effects.reinforcementMotion ?? []]
    .flatMap(m => m.deploymentId === action.deploymentId && m.actionId === action.actionId && m.retreat ? [{
      kind: m.retreat.kind, position: m.position, complete: m.status === 'finished',
      seconds: m.ended - row.contact.toSecond, ...(m.retreat.hubId ? {hubId:m.retreat.hubId} : {}),
    }] : []));
  if (resumed) retreats.unshift({kind:resumed.kind,position:resumed.position,complete:resumed.complete,
    seconds:resumed.steps.reduce((total,s)=>total+s.toSecond-s.fromSecond,0)});
  return retreats.length ? { retreats } : {};
}

/** 只投影本席冻结行动的回执：排除对方、场次关联、通路凭据及战损账。 */
export function projectR2Receipts(summary: R2TrialSummary, seat: SeatId) {
  return summary.actions.filter(action => action.seat === seat).map(action => ({
    actionId: action.actionId, deploymentId: action.deploymentId, status: action.status, reason: action.reason,
    candidateId: action.candidateId, candidateVersion: action.candidateVersion, tacticDigest: action.tacticDigest,
    fromSecond: action.fromSecond, toSecond: action.toSecond, objectives: action.objectives,
    ...(action.route ? { route: { source: action.route.source, plannedSeconds: action.route.plannedSeconds } } : {}),
    ...(action.disturbance?.length ? { disturbance: action.disturbance.map(row => ({ fromSecond: row.fromSecond, toSecond: row.toSecond })) } : {}),
    ...(action.contactNotes?.length ? { contactNotes: action.contactNotes.map(row => ({ second: row.second, reason: row.reason })) } : {}),
    exposure: summary.engagements.flatMap(row => (row.participants ?? []).flatMap(member =>
      member.seat === seat && member.deploymentId === action.deploymentId && member.actionId === action.actionId && member.exposure
        ? [{ fromSecond: member.exposure.fromSecond, toSecond: member.exposure.toSecond, shares: member.exposure.shares }] : [])),
    ...ownRetreat(summary,action),
    movement: ownMovements(summary, action.deploymentId, action.actionId),
  }));
}
