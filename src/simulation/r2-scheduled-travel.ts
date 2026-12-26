import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployments } from "../deployment/state-ops.js";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { advanceReadiness } from "../readiness/advance.js";
import { ReadinessError, type OperationalReadiness } from "../readiness/model.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { digestOf } from "../storage/digest.js";
import type { R2CampaignRules } from "./r2-campaign-rules.js";
import { r2PointAt, type R2TrajectorySegment } from "./r2-contacts.js";
import { inRetreatContact, type RetreatPlan } from './r2-retreat.js';
import { reassessLane } from "./r2-isolated-routes.js";

export type ScheduledTravelLeg = { deploymentId: string; actionId: string; laneId: string; mode: string;
  path: R2TrajectorySegment; toSecond: number; endPosition: GeoPoint; arrived: boolean;
  before: OperationalReadiness; after: OperationalReadiness; retreat?: RetreatPlan };

export class R2TravelConflict extends ReadinessError {
  constructor(readonly second: number, readonly laneId: string, readonly mode: string) {
    super("NEEDS_RULING", "R2_FOLLOW_UP_CONTACT_CONFLICT");
  }
}

type Placement = { id: string; location: GeoPoint; readiness: OperationalReadiness };

// 同一事件边界只刷新一次投影。保留各自行程核过的时刻和通路，不把同步移动当成共用战备。
function place(state: CampaignState, rows: Placement[]) {
  if (!rows.length) return state;
  const deployments = ensureDeploymentDocument(state);
  const moves = rows.map(({ id, location, readiness }) => {
    findDeploymentEntity(deployments, id)!.readiness = structuredClone(readiness);
    return { id, location, readinessAtSecond: readiness.settledSecond };
  });
  const next = moveDeployments({ ...state, deployments }, moves);
  for (const { id, readiness } of rows) findDeploymentEntity(next.deployments, id)!.readiness = structuredClone(readiness);
  return next;
}

/** Undo only the speculative travel projection. Session-owned state stays at the first leg's departure. */
export function rewindTravel(state: CampaignState, legs: readonly ScheduledTravelLeg[]) {
  const first = new Map<string, Placement>();
  for (const leg of legs) if (!first.has(leg.deploymentId)) {
    first.set(leg.deploymentId, { id: leg.deploymentId, location: leg.path.from, readiness: leg.before });
  }
  return place(state, [...first.values()]);
}

export function scheduledTravel(config: R2CampaignRules, rules: ReadinessRules) {
  const schedules = new Map<string, ScheduledTravelLeg[]>();
  const arrivals = new Map<string, ScheduledTravelLeg>();
  // 距离版没有跨轮战斗面。只在尚未分离时免去与原对手重复结算；离开后再遇按新接触处理。
  const separating = new Map<string, Set<string>>();
  const leaving = (leg: ScheduledTravelLeg | undefined, other: string) =>
    !!leg?.retreat && separating.get(leg.deploymentId)?.has(other);
  const add = (legs: readonly ScheduledTravelLeg[]) => {
    for (const leg of legs) {
      if (!schedules.has(leg.deploymentId)) {
        schedules.set(leg.deploymentId, []);
        if (config.distanceModel && leg.retreat?.disengagingFrom) separating.set(leg.deploymentId, new Set(leg.retreat.disengagingFrom));
      }
      schedules.get(leg.deploymentId)!.push(leg);
    }
  };
  const active = (id: string, second: number) => schedules.get(id)?.find(row => row.path.fromSecond <= second && second < row.toSecond);
  const arrival = (id: string, second: number) => arrivals.get(id)?.toSecond === second && !active(id, second) ? arrivals.get(id) : undefined;
  const next = (second: number) => Math.min(Infinity, ...[...schedules.values()].flatMap(legs => legs.flatMap(leg =>
    [leg.path.fromSecond, leg.toSecond].filter(time => time > second))),
  [...arrivals.keys()].some(id => arrival(id, second)) ? second + 1 : Infinity);
  const pointAt = (leg: ScheduledTravelLeg, second: number) => second === leg.toSecond ? leg.endPosition : r2PointAt(leg.path, second);
  function advance(state: CampaignState, start: number, second: number, onMove: (leg: ScheduledTravelLeg, from: GeoPoint, to: GeoPoint) => void) {
    if (start >= second) return state;
    const steps: (Placement & { leg: ScheduledTravelLeg; before: GeoPoint })[] = [];
    for (const [id, legs] of schedules) {
      const leg = active(id, start);
      if (!leg) continue;
      if (second > leg.toSecond) throw new R2TravelConflict(leg.toSecond, leg.laneId, leg.mode);
      const unit = findDeploymentEntity(state.deployments!, id)!;
      const before = unit.location;
      const after = pointAt(leg, second);
      const readiness = second === leg.toSecond ? leg.after : advanceReadiness(leg.before, rules, {
        id: `transit:${digestOf([id, leg.laneId, leg.path.fromSecond, second])}`,
        fromSecond: leg.path.fromSecond, toSecond: second, activity: "move", action: leg.retreat?.kind === 'rout' ? 'rout' : leg.mode === "withdraw" ? "withdraw" : "move",
      }).state;
      if (readiness.settledSecond !== second) throw new R2TravelConflict(second, leg.laneId, leg.mode);
      if (second === leg.toSecond && legs[0] !== leg) throw new R2TravelConflict(second, leg.laneId, leg.mode);
      steps.push({ id, location: after, readiness, leg, before });
    }
    state = place(state, steps);
    for (const { id, leg, before, location } of steps) {
      onMove(leg, before, location);
      if (second === leg.toSecond) {
        reassessLane(state, config.lanes, id, leg.laneId, leg.arrived);
        const legs = schedules.get(id)!;
        legs.shift();
        if (!legs.length) { schedules.delete(id); arrivals.set(id, leg); }
      }
    }
    for (const [id, targets] of separating) {
      if (!schedules.has(id) && !arrival(id, second)) { separating.delete(id); continue; }
      const unit = findDeploymentEntity(state.deployments!, id)!;
      for (const other of targets) {
        const target = findDeploymentEntity(state.deployments!, other);
        if (!target || !inRetreatContact(unit.location, target.location, 10, config)) targets.delete(other);
      }
      const pending = state.r2PendingWithdrawals?.find(task => task.deploymentId === id);
      if (pending?.plan && pending.plan.disengagingFrom?.length !== targets.size) {
        pending.plan = { ...pending.plan, disengagingFrom: [...targets] };
      }
    }
    return state;
  }
  const corridor = (leg: ScheduledTravelLeg) => config.lanes.find(lane => lane.id === leg.laneId)?.corridor;
  const until = (id: string) => schedules.get(id)?.at(-1)?.toSecond;
  return { add, active, arrival, next, pointAt, advance, corridor, until, leaving };
}
