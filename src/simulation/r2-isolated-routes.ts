import { z } from "zod";
import { findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployment } from "../deployment/state-ops.js";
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
import { readR2MovementOptions } from "./r2-movement-orders.js";

const point = z.strictObject({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });
const side = z.enum(["blue", "red"]);
export const isolatedLane = z.strictObject({
  id: z.string().trim().min(1), from: point, to: point, passable: z.boolean(), durationSeconds: z.int().positive(),
  withdrawalFor: side.optional(),
  // 单路段合成图将沿途和抵达点分开；通车不等于有补给。
  access: z.strictObject({ side, transit: z.string().min(1), arrival: z.string().min(1),
    normalCapacity: z.number().positive(), graph: z.unknown() }).optional(),
}).refine(lane => lane.from.lon !== lane.to.lon || lane.from.lat !== lane.to.lat);
type Lane = z.infer<typeof isolatedLane>;
export const lanePath = (lane: Lane, fromSecond: number) => ({ from: lane.from, to: lane.to,
  fromSecond, toSecond: fromSecond + lane.durationSeconds });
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
export function resumeWithdrawals(opening: CampaignState, frozen: FrozenOrders, rules: ReadinessRules, lanes: Lane[], end: number) {
  let state = opening;
  const start = readinessSecond(state.hour), receipts = [];
  const remaining: NonNullable<CampaignState["r2PendingWithdrawals"]> = [];
  for (const task of state.r2PendingWithdrawals ?? []) {
    const unit = state.deployments && findDeploymentEntity(state.deployments, task.deploymentId);
    if (!unit?.readiness || unit.id !== task.deploymentId || unit.readiness.settledSecond !== start ||
        !Number.isSafeInteger(task.elapsed) || task.elapsed < 0 || task.atSecond + task.elapsed !== start ||
        !task.diceDigest || !task.actionId || (!task.laneId && task.elapsed)) return invalid("强制脱离的部署、来源或剩余时间冲突");
    const command = task.laneId ? undefined : frozenWithdrawal(frozen, unit, start);
    const lane = lanes.find(row => row.id === (task.laneId ?? command?.laneId));
    if (!lane?.passable || task.elapsed >= lane.durationSeconds) return invalid("强制脱离缺少可走的剩余路段");
    const path = lanePath(lane, task.atSecond);
    const origin = task.elapsed ? r2PointAt(path, start) : path.from;
    const until = Math.min(path.toSecond, end);
    if (unit.location.lon !== origin.lon || unit.location.lat !== origin.lat || (command?.until !== undefined && command.until < until)) {
      return invalid("强制脱离与实际位置或撤令时限不符");
    }
    const result = advanceReadiness(unit.readiness, rules, { id: `withdraw:${digestOf([task, start])}`,
      activity: "move", action: "withdraw", fromSecond: start, toSecond: until });
    if (result.status !== "completed") return invalid("战备或通路不足以执行上轮强制脱离");
    unit.readiness = result.state;
    const arrived = until === path.toSecond;
    state = moveDeployment(state, unit.id, arrived ? lane.to : r2PointAt(path, until), { readinessAtSecond: until });
    const route = reassessLane(state, lanes, unit.id, lane.id, arrived);
    if (!arrived) remaining.push({ ...task, laneId: lane.id, elapsed: until - task.atSecond });
    receipts.push({ deploymentId: unit.id, diceDigest: task.diceDigest, actionId: command?.actionId ?? task.actionId,
      laneId: lane.id, fromSecond: start, toSecond: until, arrived, route });
  }
  if (remaining.length) state.r2PendingWithdrawals = remaining;
  else delete state.r2PendingWithdrawals;
  return { state, receipts };
}
