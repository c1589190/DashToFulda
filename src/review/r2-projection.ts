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
    movement: ownMovements(summary, action.deploymentId, action.actionId),
  }));
}
