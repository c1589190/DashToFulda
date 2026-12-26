import type { SeatId } from "../model/types.js";
import { readinessActionGate } from "../readiness/access.js";
import { requireReadinessCheckpoint } from "../readiness/formation.js";
import { assertReadinessSecond, ReadinessError, type OperationalReadiness } from "../readiness/model.js";
import { assertReadinessRules, type ReadinessRules } from "../readiness/rules.js";
import type { R2EngagementAuthorization } from "./r2-movement-orders.js";

export interface R2ContactReviewInput {
  source: string;
  seat: SeatId;
  actionId: string;
  second: number;
  authorization: R2EngagementAuthorization;
  screen: boolean;
  encounter: boolean;
  underAttack: boolean;
  withinTask: boolean;
  observation?: { targetRef?: string; level: "none" | "signs" | "identified"; knownSecond: number; basisRef: string };
  attempt?: { mode: "direct" | "disturbance"; targetRef: string; range?: "inside" | "outside"; resourceRef?: string;
    available?: boolean; durationSeconds?: number };
  readiness?: OperationalReadiness;
  rules?: ReadinessRules;
}

type R2AuthorizationReview = "not-requested" | "denied" | "cleared" | "needs-ruling";
type R2ContactReceipt = "continue" | "seek-detour" | "ineligible" | "needs-ruling" | "eligible";

export function reviewR2Contact(input: R2ContactReviewInput) {
  assertReadinessSecond(input.second);
  const observation = input.observation && input.observation.knownSecond <= input.second && input.observation.basisRef
    ? structuredClone(input.observation) : undefined;
  const attempt = input.attempt;
  const output = (action: R2ContactReceipt, authorization: R2AuthorizationReview, reason: string) => ({
    source: input.source, seat: input.seat, actionId: input.actionId, second: input.second,
    observation, authorization, receipt: { action, reason },
    direct: action === "eligible" && attempt?.mode === "direct" ? { ...attempt } : undefined,
    disturbance: action === "eligible" && attempt?.mode === "disturbance" ? { ...attempt } : undefined,
  });
  if (!attempt) return output(input.authorization === "avoid" && observation?.level === "identified" ? "seek-detour" : "continue", "not-requested", "no-attempt");
  if (!input.withinTask || (input.authorization === "avoid" || input.authorization === "self-defense") && !input.underAttack ||
      (input.authorization === "screen" && !input.screen && !input.underAttack) ||
      (attempt.mode === "direct" && !input.encounter && !input.screen && !input.underAttack)) {
    return output("ineligible", "denied", "out-of-authorization");
  }
  if (!attempt.targetRef || observation?.level !== "identified" || observation.targetRef !== attempt.targetRef) {
    return output("ineligible", "cleared", "no-verified-target");
  }
  if (attempt.range === "outside") return output("ineligible", "cleared", "out-of-range");
  if (attempt.available === false) return output("ineligible", "cleared", "resource-unavailable");
  if (attempt.range !== "inside" || attempt.available !== true || !attempt.resourceRef ||
      !Number.isSafeInteger(attempt.durationSeconds) || attempt.durationSeconds! <= 0 || !input.rules || !input.readiness) {
    return output("needs-ruling", "needs-ruling", "missing-evidence");
  }
  try {
    assertReadinessRules(input.readiness, input.rules);
    requireReadinessCheckpoint(input.readiness, input.second);
    const gate = readinessActionGate(input.readiness, input.rules, input.underAttack ? "defend" : "attack");
    if (!gate.allowed) return output("ineligible", "cleared", gate.reason);
  } catch (error) {
    if (!(error instanceof ReadinessError)) throw error;
    return output("needs-ruling", "needs-ruling", error.code);
  }
  return output("eligible", "cleared", "conditions-met");
}

/** 接触源编号含裁判真值，响应只返回本席已知的观察等级与本人行动状态。 */
export function projectR2ContactReviews(rows: readonly ReturnType<typeof reviewR2Contact>[], seat: SeatId) {
  return rows.filter(row => row.seat === seat).map(row => ({ actionId: row.actionId, second: row.second,
    observed: row.observation?.level ?? "none", authorization: row.authorization, receipt: { ...row.receipt } }));
}
