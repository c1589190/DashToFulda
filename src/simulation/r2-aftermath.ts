import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployment } from "../deployment/state-ops.js";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { readinessActionGate } from "../readiness/access.js";
import { advanceReadiness, applyReadinessEffect } from "../readiness/advance.js";
import { assertReadinessSecond, readinessSecond, ReadinessError } from "../readiness/model.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { digestOf } from "../storage/digest.js";
import { r2PointAt, validateR2Trajectories, type R2ContactWindow, type R2TrajectorySegment } from "./r2-contacts.js";
import { parseR2DiceDraft, type R2DiceDraft } from "./r2-draft-store.js";
import { r2EffectBudget, type R2EffectRules } from "./r2-loss-budget.js";
import { outcomeForR2Roll, type R2Outcome } from "./r2-probability.js";

export type R2FollowUpMode = "advance" | "pursue" | "counter" | "withdraw";
export interface R2AftermathSide {
  deploymentId: string;
  actionId: string;
  /** 冻结原令或独立裁定中已有的行动授权。 */
  authorized: readonly R2FollowUpMode[];
  route?: { mode: R2FollowUpMode; path: R2TrajectorySegment; proofRef: string };
  /** 由剧本预先指定的败退路线，不能借用主动推进路线。 */
  withdrawalRoute?: { mode: "withdraw"; path: R2TrajectorySegment; proofRef: string };
}
export interface R2AftermathInput {
  dice: R2DiceDraft;
  effects?: R2EffectRules;
  contact: R2ContactWindow;
  roundEndSecond: number;
  a: R2AftermathSide;
  b: R2AftermathSide;
  /** 来自剧本的目标坐标，以及本窗各方有原令依据的申请。 */
  objectives?: readonly { id: string; point: GeoPoint; claimants: readonly ("a" | "b")[] }[];
  delay?: { actionId: string; secondsRequired: number };
}

const permits: Record<R2Outcome, { a: readonly R2FollowUpMode[]; b: readonly R2FollowUpMode[]; required?: "a" | "b" }> = {
  "a-decisive": { a: ["advance", "pursue"], b: ["withdraw"], required: "b" },
  "a-limited": { a: ["advance"], b: ["withdraw"] },
  draw: { a: [], b: [] },
  "b-limited": { a: ["withdraw"], b: [] },
  "b-decisive": { a: ["withdraw"], b: ["counter"], required: "a" },
};
const at = (a: GeoPoint, b: GeoPoint) => a.lon === b.lon && a.lat === b.lat;
const validPoint = (p: GeoPoint) => Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90;
function invalid(): never { throw new ReadinessError("NEEDS_RULING", "战果回写缺少同场原骰、行动、时点或可核对的目标依据"); }

function settleSide(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput, side: "a" | "b", outcome: R2Outcome) {
  const command = input[side];
  const document = ensureDeploymentDocument(opening);
  const entity = findDeploymentEntity(document, command.deploymentId);
  if (!entity?.readiness || entity.id !== command.deploymentId || !command.actionId ||
      opening.r2PendingWithdrawals?.some(row => row.deploymentId === entity.id)) return invalid();
  const start = input.contact.toSecond;
  const effectId = `post:${digestOf([input.dice.digest, entity.id])}`;
  const points = r2EffectBudget(outcome, input.effects)[side].organization;
  const before = entity.readiness.organization;
  const organization = applyReadinessEffect(entity.readiness, rules, { id: effectId, kind: "organization-loss", atSecond: start, points });
  if (organization.duplicate) return invalid();
  entity.readiness = organization.state;
  let state: CampaignState = { ...opening, deployments: document };
  const eligible = permits[outcome][side].filter(mode => mode === "withdraw" || command.authorized.includes(mode));
  const required = permits[outcome].required === side;
  const route = required ? command.withdrawalRoute ?? (command.route?.mode === "withdraw" ? command.route : undefined) : command.route;
  const defer = (elapsed: number) => {
    state.r2PendingWithdrawals = [...(state.r2PendingWithdrawals ?? []), { deploymentId: entity.id, actionId: command.actionId,
      diceDigest: input.dice.digest, atSecond: start, elapsed, ...(route ? { laneId: route.proofRef } : {}) }];
  };
  const common = { deploymentId: entity.id, actionId: command.actionId, eligible,
    organization: { effectId, before, after: organization.state.organization, points } };
  const receipt = (status: "paused" | "pending" | "needs-ruling" | "finished" | "partial", reason: string, ended = start) => ({
    ...common, status, reason, ended, ...(route ? { mode: route.mode, proofRef: route.proofRef } : {}),
    position: state.deployments!.entities.find(row => row.id === entity.id)!.location,
  });
  if (start === input.roundEndSecond) {
    if (required) defer(0);
    return { state, receipt: receipt("pending", "round-window-ended") };
  }
  if (!route || !eligible.includes(route.mode)) {
    return { state, receipt: receipt(required ? "needs-ruling" : "paused", required ? "withdrawal-route-required" : "no-authorized-follow-up") };
  }
  if (!route.proofRef || route.path.fromSecond !== start || !at(route.path.from, entity.location) ||
      (required && at(route.path.from, route.path.to))) return invalid();
  validateR2Trajectories([{ deploymentId: entity.id, side: entity.side, actionId: command.actionId, segments: [route.path] }]);
  const action = route.mode === "withdraw" ? "withdraw" : route.mode === "counter" ? "attack" : "move";
  let gate: ReturnType<typeof readinessActionGate>;
  try { gate = readinessActionGate(entity.readiness, rules, action); } catch (error) {
    if (!(error instanceof ReadinessError) || error.code !== "NEEDS_RULING") throw error;
    return { state, receipt: receipt("needs-ruling", "missing-route-evidence") };
  }
  if (!gate.allowed) return { state, receipt: receipt(required ? "needs-ruling" : "paused", gate.reason) };
  const result = advanceReadiness(entity.readiness, rules, { id: `move:${digestOf([input.dice.digest, command.actionId])}`,
    fromSecond: start, toSecond: Math.min(route.path.toSecond, input.roundEndSecond), activity: "move", action: action === "attack" ? "move" : action });
  entity.readiness = result.state;
  const end = result.state.settledSecond;
  if (end > start) state = moveDeployment(state, entity.id,
    end === route.path.toSecond ? route.path.to : r2PointAt(route.path, end), { readinessAtSecond: end });
  const complete = end === route.path.toSecond;
  if (required && !complete) defer(end - start);
  return { state, receipt: receipt(complete ? "finished" : required && result.status === "blocked" ? "needs-ruling" : "partial",
    complete ? "verified-route-completed" : result.reason ?? "remaining-route", end) };
}

/** 在隔离候选上回写战备、位置，并生成独立的控制权和任务回执。 */
export function applyR2Aftermath(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput) {
  const { fromSecond, toSecond } = input.contact;
  for (const second of [fromSecond, toSecond, input.roundEndSecond]) assertReadinessSecond(second);
  const dice = parseR2DiceDraft(input.dice);
  if (opening.combatRules?.version !== "R2" || opening.combatRules.digest !== dice.contest.rulesDigest ||
      dice.contest.campaignId !== opening.campaignId || dice.contest.openingSecond !== readinessSecond(opening.hour) ||
      fromSecond < dice.contest.openingSecond || toSecond <= fromSecond || toSecond > input.roundEndSecond ||
      input.a.deploymentId === input.b.deploymentId) return invalid();
  const outcome = outcomeForR2Roll(dice.table, dice.roll);
  const a = settleSide(opening, rules, input, "a", outcome);
  const b = settleSide(a.state, rules, input, "b", outcome);
  const motion = { a: a.receipt, b: b.receipt };
  const doc = b.state.deployments!;
  if (findDeploymentEntity(doc, input.a.deploymentId)!.side === findDeploymentEntity(doc, input.b.deploymentId)!.side) return invalid();
  const contested = new Set<string>();
  const ids = new Set<string>();
  const control = (input.objectives ?? []).map(row => {
    if (!row.id || !validPoint(row.point) || ids.has(row.id) || new Set(row.claimants).size !== row.claimants.length) return invalid();
    ids.add(row.id);
    const present = row.claimants.filter(side => {
      const result = motion[side];
      if (!result) return invalid();
      return at(result.position, row.point) && !["needs-ruling", "partial"].includes(result.status) &&
        !(permits[outcome].required === side);
    });
    if (present.length > 1) contested.add(row.id);
    return { objectiveId: row.id, status: present.length > 1 ? "conflict" : present.length === 1 ? "held" : "unconfirmed",
      ...(present.length === 1 ? { owner: motion[present[0]!].deploymentId, actionId: motion[present[0]!].actionId } : {}) };
  });
  if (input.delay && (input.delay.actionId !== input.b.actionId || !Number.isSafeInteger(input.delay.secondsRequired) || input.delay.secondsRequired <= 0)) return invalid();
  const delay = input.delay ? { actionId: input.delay.actionId, elapsed: toSecond - fromSecond,
    complete: toSecond - fromSecond >= input.delay.secondsRequired } : undefined;
  return { state: b.state, outcome, diceDigest: dice.digest, motion, control, delay,
    reviewable: contested.size === 0 && a.receipt.status !== "needs-ruling" && b.receipt.status !== "needs-ruling" };
}

/** 审签前以同一期内副本复核；正式 R2 签署仍由规则版本闸门控制。 */
export function assertR2AftermathReview(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput,
  candidate: ReturnType<typeof applyR2Aftermath>): void {
  const expected = applyR2Aftermath(opening, rules, input);
  if (!expected.reviewable || digestOf(expected) !== digestOf(candidate)) return invalid();
}
