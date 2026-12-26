import { z } from "zod";
import { findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployment } from "../deployment/state-ops.js";
import type { R2MotionDirective } from "./r2-effect-rulings.js";
import type { R2BoundMotion } from "./r2-aftermath.js";
import type { DeploymentEntity } from "../deployment/types.js";
import type { CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/types.js";
import { setReadinessRoute } from "../readiness/access.js";
import { advanceReadiness } from "../readiness/advance.js";
import { ReadinessError, readinessSecond } from "../readiness/model.js";
import { assessReadinessRoutes } from "../readiness/routes.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { digestOf } from "../storage/digest.js";
import { r2PointAt } from "./r2-contacts.js";
import type { ScheduledTravelLeg } from "./r2-scheduled-travel.js";
import { readR2MovementOptions } from "./r2-movement-orders.js";
import { retreatLegs } from './r2-retreat.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';

const point = z.strictObject({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });
const side = z.enum(["blue", "red"]);
export const isolatedLane = z.strictObject({
  id: z.string().trim().min(1), from: point, to: point, passable: z.boolean(), durationSeconds: z.int().positive(),
  withdrawalFor: side.optional(),
  exposurePoint: point.optional(),
  corridor: z.string().min(1).max(128).optional(),
  // 单路段合成图将沿途和抵达点分开；通车不等于有补给。
  access: z.strictObject({ side, transit: z.string().min(1), arrival: z.string().min(1),
    normalCapacity: z.number().positive(), graph: z.unknown() }).optional(),
}).refine(lane => lane.from.lon !== lane.to.lon || lane.from.lat !== lane.to.lat);
type Lane = z.infer<typeof isolatedLane>;
export const lanePath = (lane: Lane, fromSecond: number) => ({ from: lane.from, to: lane.to,
  fromSecond, toSecond: fromSecond + lane.durationSeconds });

/** 只从冻结事项引用的剧本路段按原序组装；不猜测起点、缺段或通路。 */
export function bindOrderedAdvance(ids: readonly string[] | undefined, lanes: readonly Lane[], entity: DeploymentEntity, fromSecond: number) {
  if (!ids?.length || ids.length > 50 || new Set(ids).size !== ids.length) return invalid("原令推进路线缺失、过长或重复");
  const byId = new Map(lanes.map(row => [row.id, row]));
  let point = entity.location, second = fromSecond;
  return ids.map(id => {
    const lane = byId.get(id);
    if (!lane?.passable || lane.access?.side !== entity.side || lane.withdrawalFor ||
        lane.from.lon !== point.lon || lane.from.lat !== point.lat) return invalid("未核实的推进路段、通路资料缺失或起点不连续");
    const path = lanePath(lane, second);
    if (!Number.isSafeInteger(path.toSecond)) return invalid("推进路线时窗超出允许范围");
    second = path.toSecond;
    point = path.to;
    return { proofRef: id, path };
  });
}
export function bindR2MotionDirective(directive: R2MotionDirective, lanes: readonly Lane[], entity: DeploymentEntity, fromSecond: number): R2BoundMotion {
  if (directive.mode === "hold") return { authority: directive.authority, position: directive.position };
  if (directive.mode === "withdraw" && directive.laneIds.length !== 1) return invalid("R2_EFFECT_WITHDRAWAL_ROUTE_REQUIRED");
  const permitted = lanes.filter(lane => directive.mode === "withdraw" ? !lane.withdrawalFor || lane.withdrawalFor === entity.side : !lane.withdrawalFor);
  // 同一绑定器核对途经起点与通行能力；撤退路段的阵营限制在此保留核验结果。
  const [first, ...remaining] = bindOrderedAdvance(directive.laneIds, permitted.map(lane => ({ ...lane, withdrawalFor: undefined })), entity, fromSecond);
  return { authority: directive.authority, position: directive.position,
    route: { ...first!, mode: directive.mode, ...(remaining.length ? { remaining } : {}) } };
}

function invalid(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }

/** moveDeployment 已废止旧地点的通路；须在继续计时或交给下一轮之前核验新地点。 */
export function reassessLane(state: CampaignState, lanes: Lane[], id: string, laneId: string | undefined, arrived: boolean) {
  const unit = state.deployments && findDeploymentEntity(state.deployments, id);
  const access = lanes.find(row => row.id === laneId)?.access;
  if (!unit?.readiness || !access || access.side !== unit.side) return invalid("请补充该阵营沿途及抵达点的补给与撤出通路图");
  const route = assessReadinessRoutes(access.graph, { nodeId: arrived ? access.arrival : access.transit,
    second: unit.readiness.settledSecond, normalCapacity: access.normalCapacity });
  unit.readiness = setReadinessRoute(unit.readiness, route).state;
  return route;
}

function frozenWithdrawal(frozen: FrozenOrders, unit: DeploymentEntity, second: number) {
  const matches = Object.values(frozen.decisions).flatMap(decision => (decision.actions ?? [])
    .filter(action => action.type === "withdraw" && decision.seat.startsWith(`${unit.side}:`) &&
      (action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : decision.units)).includes(unit.formationNodeId))
    .map(action => ({ decision, action })));
  if (matches.length !== 1) return invalid("上轮强制脱离未完成，须先确认本部署的撤退事项与路线");
  const { decision, action } = matches[0]!;
  const ids = readR2MovementOptions(decision, action.actionId, unit.formationNodeId).routeLaneIds;
  if (ids?.length !== 1 || readinessSecond(Math.max(decision.earliestEffectiveHour ?? 0, action.earliestEffectiveHour ?? 0,
    action.startHour ?? 0)) > second) return invalid("撤退事项缺少唯一且立即有效的撤路");
  return { laneId: ids[0]!, actionId: action.actionId, until: action.endHour === undefined ? undefined : readinessSecond(action.endHour) };
}

/** 在独立工作副本上，先清算上轮败退，再允许该部署开始本轮接战。 */
export function resumeWithdrawals(opening: CampaignState, frozen: FrozenOrders, rules: ReadinessRules, lanes: Lane[], end: number,
  capture?: (leg: ScheduledTravelLeg) => void, config?: R2CampaignRules) {
  let state = opening;
  const start = readinessSecond(state.hour), receipts = [];
  const remaining: NonNullable<CampaignState["r2PendingWithdrawals"]> = [];
  for (const task of state.r2PendingWithdrawals ?? []) {
    const unit = state.deployments && findDeploymentEntity(state.deployments, task.deploymentId);
    if (!unit?.readiness || unit.id !== task.deploymentId || unit.readiness.settledSecond !== start ||
        !Number.isSafeInteger(task.elapsed) || task.elapsed < 0 || task.atSecond + task.elapsed !== start ||
        !task.diceDigest || !task.actionId || (!task.laneId && task.elapsed)) return invalid("强制脱离的部署、来源或剩余时间冲突");
    if (!!task.plan !== !!config?.retreat) return invalid('R2_RETREAT_PLAN_INVALID');
    if (task.plan) {
      const { plan } = task;
      if (!config?.retreat || task.elapsed >= plan.seconds || task.laneId !== plan.laneIds?.[0]) return invalid('R2_RETREAT_PLAN_INVALID');
      const legs = retreatLegs(config, unit.side, plan, task.atSecond);
      const steps = [];
      for (const { proofRef, path, stopsInTransit } of legs) {
        if (path.toSecond <= start || path.fromSecond >= end) continue;
        const current = findDeploymentEntity(state.deployments!, unit.id)!;
        const fromSecond = Math.max(start, path.fromSecond), toSecond = Math.min(end, path.toSecond);
        const from = fromSecond === path.fromSecond ? path.from : r2PointAt(path, fromSecond);
        if (current.location.lon !== from.lon || current.location.lat !== from.lat) return invalid('R2_RETREAT_POSITION_CONFLICT');
        const result = advanceReadiness(current.readiness!, rules, { id: `withdraw:${digestOf([task, fromSecond])}`,
          activity: 'move', action: plan.kind === 'rout' ? 'rout' : 'withdraw', fromSecond, toSecond });
        if (result.status !== 'completed') return invalid('战备或通路不足以执行上轮强制脱离');
        const arrived = toSecond === path.toSecond && !stopsInTransit;
        const to = toSecond === path.toSecond ? path.to : r2PointAt(path, toSecond);
        capture?.({ deploymentId: unit.id, actionId: task.actionId, laneId: proofRef, mode: 'withdraw', retreat: plan,
          path: { fromSecond, toSecond, from, to }, toSecond, endPosition: to, arrived,
          before: structuredClone(current.readiness!), after: structuredClone(result.state) });
        current.readiness = result.state;
        state = moveDeployment(state, unit.id, to, { readinessAtSecond: toSecond });
        const route = reassessLane(state, lanes, unit.id, proofRef, arrived);
        steps.push({ laneId: proofRef, fromSecond, toSecond, arrived, to, route, supply: result.supply });
      }
      const last = steps.at(-1);
      if (!last) return invalid('R2_RETREAT_PLAN_INVALID');
      const elapsed = last.toSecond - task.atSecond, complete = elapsed === plan.seconds;
      if (!complete) remaining.push({ ...task, elapsed });
      receipts.push({ deploymentId: unit.id, diceDigest: task.diceDigest, actionId: task.actionId,
        laneId: last.laneId, fromSecond: start, toSecond: last.toSecond, arrived: last.arrived, route: last.route,
        retreat: { kind: plan.kind, complete, position: last.to, steps } });
      continue;
    }
    const command = task.laneId ? undefined : frozenWithdrawal(frozen, unit, start);
    const lane = lanes.find(row => row.id === (task.laneId ?? command?.laneId));
    if (!lane?.passable || lane.access?.side !== unit.side || (lane.withdrawalFor && lane.withdrawalFor !== unit.side) || task.elapsed >= lane.durationSeconds) return invalid("强制脱离缺少可走的剩余路段");
    const path = lanePath(lane, task.atSecond);
    const origin = task.elapsed ? r2PointAt(path, start) : path.from;
    const until = Math.min(path.toSecond, end);
    if (unit.location.lon !== origin.lon || unit.location.lat !== origin.lat || (command?.until !== undefined && command.until < until)) {
      return invalid("强制脱离与实际位置或撤令时限不符");
    }
    const result = advanceReadiness(unit.readiness, rules, { id: `withdraw:${digestOf([task, start])}`,
      activity: "move", action: "withdraw", fromSecond: start, toSecond: until });
    if (result.status !== "completed") return invalid("战备或通路不足以执行上轮强制脱离");
    const arrived = until === path.toSecond;
    const endPosition = arrived ? lane.to : r2PointAt(path, until);
    capture?.({ deploymentId: unit.id, actionId: command?.actionId ?? task.actionId, laneId: lane.id, mode: "withdraw",
      path: { fromSecond: start, toSecond: until, from: origin, to: endPosition }, toSecond: until, endPosition, arrived,
      before: structuredClone(unit.readiness), after: structuredClone(result.state) });
    unit.readiness = result.state;
    state = moveDeployment(state, unit.id, endPosition, { readinessAtSecond: until });
    const route = reassessLane(state, lanes, unit.id, lane.id, arrived);
    if (!arrived) remaining.push({ ...task, laneId: lane.id, elapsed: until - task.atSecond });
    receipts.push({ deploymentId: unit.id, diceDigest: task.diceDigest, actionId: command?.actionId ?? task.actionId,
      laneId: lane.id, fromSecond: start, toSecond: until, arrived, route });
  }
  if (remaining.length) state.r2PendingWithdrawals = remaining;
  else delete state.r2PendingWithdrawals;
  return { state, receipts };
}
