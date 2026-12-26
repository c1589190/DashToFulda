import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployment } from "../deployment/state-ops.js";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { readinessActionGate } from "../readiness/access.js";
import { advanceReadiness, applyReadinessEffect } from "../readiness/advance.js";
import { assertReadinessSecond, readinessSecond, ReadinessError } from "../readiness/model.js";
import { organizationBand, type ReadinessRules } from "../readiness/rules.js";
import { planRetreat, retreatLegs, type RetreatContext } from './r2-retreat.js';
import { digestOf } from "../storage/digest.js";
import { r2PointAt, validateR2Trajectories, type R2ContactWindow, type R2TrajectorySegment } from "./r2-contacts.js";
import { parseR2DiceDraft, r2DraftOutcome, type R2DiceDraft } from "./r2-draft-store.js";
import { r2EffectBudget, type R2EffectRules } from "./r2-loss-budget.js";
import type { R2ControlDirective, R2EffectAuthority } from "./r2-effect-rulings.js";
import type { ScheduledTravelLeg } from "./r2-scheduled-travel.js";
import type { R2Outcome } from "./r2-probability.js";

export type R2FollowUpMode = "advance" | "pursue" | "counter" | "withdraw";
type RouteLeg = { path: R2TrajectorySegment; proofRef: string; stopsInTransit?: boolean };
type RouteRefresh = (state: CampaignState, deploymentId: string, proofRef: string) => void;
export interface R2AftermathSide {
  deploymentId: string;
  actionId: string;
  /** 冻结原令或独立裁定中已有的行动授权。 */
  authorized: readonly R2FollowUpMode[];
  route?: RouteLeg & { mode: R2FollowUpMode; remaining?: readonly RouteLeg[] };
  withdrawalDestination?: GeoPoint;
  /** 旧版由剧本预先指定的败退路线，不能借用主动推进路线。 */
  withdrawalRoute?: { mode: "withdraw"; path: R2TrajectorySegment; proofRef: string };
}
export type R2BoundMotion = { authority: R2EffectAuthority; position?: GeoPoint; route?: R2AftermathSide["route"]; withdrawalLaneIds?: string[] };
export interface R2AftermathInput {
  retreat?: RetreatContext;
  dice: R2DiceDraft;
  /** 仅由可核验的同场续战依据提供。已处理过的部署不重复兑现战果。 */
  continued?: string;
  effects?: R2EffectRules;
  distanceIntensity?: number;
  groupIntensity?: ReadonlyMap<string,number>;
  organizationRuling?: { a?: number; b?: number; basis: string; refereeId: string; decidedAt: string };
  retainedOrganization?: ReadonlyMap<string, number>;
  motionRulings?: ReadonlyMap<string, R2BoundMotion>;
  controlRulings?: readonly R2ControlDirective[];
  contact: R2ContactWindow;
  roundEndSecond: number;
  a: R2AftermathSide;
  b: R2AftermathSide;
  reinforcements?: readonly (R2AftermathSide & { side: "a" | "b" })[];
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

function settleSide(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput, side: "a" | "b", outcome: R2Outcome,
  refresh?: RouteRefresh, capture?: (leg: ScheduledTravelLeg) => void) {
  const command = input[side];
  const document = ensureDeploymentDocument(opening);
  const entity = findDeploymentEntity(document, command.deploymentId);
  if (!entity?.readiness || entity.id !== command.deploymentId || !command.actionId ||
      opening.r2PendingWithdrawals?.some(row => row.deploymentId === entity.id)) return invalid();
  const start = input.contact.toSecond;
  const effectId = `post:${digestOf([input.dice.digest, entity.id])}`;
  const rulePoints = r2EffectBudget(outcome, input.effects)[side].organization * (input.groupIntensity?.get(entity.id) ?? input.distanceIntensity ?? 1);
  const overridden = input.organizationRuling?.[side];
  const retained = input.retainedOrganization?.get(entity.id);
  if (retained !== undefined && (overridden !== undefined || !Number.isFinite(retained) || retained < 0 || retained > 100)) return invalid();
  const paid=!!input.continued && opening.r2GroundSeries?.some(s=>s.dice.digest===input.dice.digest &&
    s.paid.some(p=>p.deploymentId===entity.id));
  if(paid && (overridden!==undefined || retained || input.motionRulings?.has(entity.id))) return invalid();
  const points = paid ? 0 : retained ?? overridden ?? rulePoints;
  if (overridden !== undefined && (!Number.isFinite(overridden) || overridden < 0 || overridden > 100 ||
      !input.organizationRuling?.basis.trim() || !input.organizationRuling.refereeId.trim() || !Number.isFinite(Date.parse(input.organizationRuling.decidedAt)))) return invalid();
  const before = entity.readiness.organization;
  const organization = paid ? {state:entity.readiness,duplicate:false} :
    applyReadinessEffect(entity.readiness, rules, { id: effectId, kind: "organization-loss", atSecond: start, points });
  if (organization.duplicate) return invalid();
  entity.readiness = organization.state;
  let state: CampaignState = { ...opening, deployments: document };
  const directive = input.motionRulings?.get(entity.id);
  const eligible = paid ? [] : permits[outcome][side].filter(mode => mode === "withdraw" || command.authorized.includes(mode) || directive?.route?.mode === mode);
  const required = permits[outcome].required === side;
  const ruleRoute = required ? command.withdrawalRoute ?? (command.route?.mode === "withdraw" ? command.route : undefined) : command.route;
  const context = input.retreat;
  const dynamic = !paid && context && (directive ? !!directive.withdrawalLaneIds : required);
  const rout = dynamic && organizationBand(rules, organization.state.organization).morale === 'collapse';
  const plan = dynamic && context ? planRetreat(context.config, entity.side, entity.location, {
    destination: command.withdrawalDestination, rout: rout ? context.zones.get(entity.id) : undefined,
    ruling: directive?.withdrawalLaneIds,
  }) : undefined;
  let route: R2AftermathSide['route'] = directive ? directive.route : ruleRoute;
  if (plan && context) {
    if (context.config.distanceModel) plan.disengagingFrom = context.opponents.get(entity.id);
    const [first, ...remaining] = retreatLegs(context.config, entity.side, plan, start);
    route = { mode: 'withdraw', ...first!, remaining };
  }
  if (directive && (required && route?.mode !== "withdraw" || route && !eligible.includes(route.mode))) {
    throw new ReadinessError("NEEDS_RULING", "R2_EFFECT_MOTION_CONFLICT");
  }
  const defer = (elapsed: number) => {
    state.r2PendingWithdrawals = [...(state.r2PendingWithdrawals ?? []), { deploymentId: entity.id, actionId: command.actionId,
      diceDigest: input.dice.digest, atSecond: start, elapsed, ...(route ? { laneId: route.proofRef } : {}), ...(plan ? { plan } : {}) }];
  };
  const common = { deploymentId: entity.id, actionId: command.actionId, eligible,
    organization: { effectId, before, after: organization.state.organization, points,
      ...(overridden !== undefined ? { rulePoints, ruling: input.organizationRuling } : {}), ...(retained !== undefined ? { rulePoints, retained: true } : {}) } };
  let proofRef = route?.proofRef;
  const legs: Array<{ proofRef: string; fromSecond: number; toSecond: number; arrived: boolean }> = [];
  const supply: ReturnType<typeof advanceReadiness>["supply"] = [];
  const receipt = (status: "paused" | "pending" | "needs-ruling" | "finished" | "partial", reason: string, ended = start) => {
    const position = state.deployments!.entities.find(row => row.id === entity.id)!.location;
    if (directive && (status === "needs-ruling" || (directive.position && !at(directive.position, position)))) {
      throw new ReadinessError("NEEDS_RULING", "R2_EFFECT_POSITION_UNREACHED");
    }
    return { ...common, status, reason, ended, ...(route ? { mode: route.mode, proofRef } : {}), ...(legs.length ? { legs } : {}), position,
      ...(plan ? { retreat: plan } : {}),
      ...(supply.length ? { supply } : {}), ...(directive ? { ruling: directive.authority, ruleMotion: ruleRoute ? { mode: ruleRoute.mode, proofRef: ruleRoute.proofRef } : null } : {}) };
  };
  if (paid) return { state, receipt: receipt('paused','continued-fire') };
  if (dynamic && !plan) return { state, receipt: receipt('needs-ruling', 'withdrawal-route-required') };
  if (start === input.roundEndSecond) {
    if (required) defer(0);
    return { state, receipt: receipt("pending", "round-window-ended") };
  }
  if (!route || !eligible.includes(route.mode)) {
    return { state, receipt: receipt(required ? "needs-ruling" : "paused", required ? "withdrawal-route-required" : "no-authorized-follow-up") };
  }
  if (!route.proofRef || route.path.fromSecond !== start || !at(route.path.from, entity.location) ||
      (required && at(route.path.from, route.path.to))) return invalid();
  const remaining = route.remaining ?? [];
  const chain = [route, ...remaining];
  if (remaining.length && (route.mode === "withdraw" && !plan || !refresh || new Set(chain.map(row => row.proofRef)).size !== chain.length ||
      chain.some((leg, index) => !leg.proofRef || (index > 0 && chain[index - 1]!.path.toSecond !== leg.path.fromSecond)))) return invalid();
  validateR2Trajectories([{ deploymentId: entity.id, side: entity.side, actionId: command.actionId, segments: chain.map(leg => leg.path) }]);
  const action = rout ? 'rout' : route.mode === "withdraw" ? "withdraw" : route.mode === "counter" ? "attack" : "move";
  let gate: ReturnType<typeof readinessActionGate>;
  try { gate = readinessActionGate(entity.readiness, rules, action); } catch (error) {
    if (!(error instanceof ReadinessError) || error.code !== "NEEDS_RULING") throw error;
    return { state, receipt: receipt("needs-ruling", "missing-route-evidence") };
  }
  if (!gate.allowed) return { state, receipt: receipt(required ? "needs-ruling" : "paused", gate.reason) };
  let end = start, reason: string | undefined, stopped = false, complete = false;
  for (const [index, leg] of chain.entries()) {
    if (end >= input.roundEndSecond) break;
    const unit = findDeploymentEntity(state.deployments!, entity.id)!;
    const beforeTravel = unit.readiness!;
    const result = advanceReadiness(beforeTravel, rules, { id: `move:${digestOf([input.dice.digest, command.actionId, ...(index ? [index] : [])])}`,
      fromSecond: leg.path.fromSecond, toSecond: Math.min(leg.path.toSecond, input.roundEndSecond), activity: "move", action: action === "attack" ? "move" : action });
    unit.readiness = result.state;
    supply.push(...result.supply);
    end = result.state.settledSecond;
    const finished = end === leg.path.toSecond;
    const arrived = finished && !leg.stopsInTransit;
    if (end > leg.path.fromSecond) {
      const endPosition = finished ? leg.path.to : r2PointAt(leg.path, end);
      capture?.({ deploymentId: entity.id, actionId: command.actionId, laneId: leg.proofRef, mode: route.mode, path: leg.path, retreat: plan,
        toSecond: end, endPosition, arrived, before: structuredClone(beforeTravel), after: structuredClone(result.state) });
      state = moveDeployment(state, entity.id, endPosition, { readinessAtSecond: end });
      proofRef = leg.proofRef;
    }
    if (remaining.length || plan) legs.push({ proofRef: leg.proofRef, fromSecond: leg.path.fromSecond, toSecond: end, arrived });
    reason = result.reason;
    stopped = result.status === "blocked";
    complete = finished && index === chain.length - 1;
    if (!finished) break;
    if (!complete && end < input.roundEndSecond) refresh!(state, entity.id, leg.proofRef);
  }
  if (required && !complete) defer(end - start);
  return { state, receipt: receipt(complete ? "finished" : required && stopped ? "needs-ruling" : "partial",
    complete ? "verified-route-completed" : reason ?? "remaining-route", end) };
}

/** 在隔离候选上回写战备、位置，并生成独立的控制权和任务回执。 */
export function applyR2Aftermath(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput, refresh?: RouteRefresh,
  capture?: (leg: ScheduledTravelLeg) => void) {
  const { fromSecond, toSecond } = input.contact;
  for (const second of [fromSecond, toSecond, input.roundEndSecond]) assertReadinessSecond(second);
  const dice = parseR2DiceDraft(input.dice);
  if (opening.combatRules?.version !== "R2" || opening.combatRules.digest !== dice.contest.rulesDigest ||
      dice.contest.campaignId !== opening.campaignId || (input.continued ?
        input.continued!==dice.contest.engagementId || !opening.r2GroundSeries?.some(s=>s.dice.digest===dice.digest && s.settledSecond<=fromSecond) ||
        dice.contest.openingSecond>readinessSecond(opening.hour) || fromSecond<readinessSecond(opening.hour) :
        dice.contest.openingSecond !== readinessSecond(opening.hour)) ||
      fromSecond < dice.contest.openingSecond || toSecond <= fromSecond || toSecond > input.roundEndSecond ||
      input.a.deploymentId === input.b.deploymentId) return invalid();
  const outcome = r2DraftOutcome(dice);
  const a = settleSide(opening, rules, input, "a", outcome, refresh, capture);
  const b = settleSide(a.state, rules, input, "b", outcome, refresh, capture);
  const motion = { a: a.receipt, b: b.receipt };
  const doc = b.state.deployments!;
  const sides = { a: findDeploymentEntity(doc, input.a.deploymentId)!.side, b: findDeploymentEntity(doc, input.b.deploymentId)!.side };
  if (sides.a === sides.b) return invalid();
  const seen = new Set([input.a.deploymentId, input.b.deploymentId]);
  let state = b.state;
  const reinforcementMotion = (input.reinforcements ?? []).map(row => {
    if (seen.has(row.deploymentId) || findDeploymentEntity(doc, row.deploymentId)?.side !== sides[row.side]) return invalid();
    seen.add(row.deploymentId);
    const result = settleSide(state, rules, { ...input, [row.side]: row }, row.side, outcome, refresh, capture);
    state = result.state;
    return { ...result.receipt, side: row.side };
  });
  if ([...(input.motionRulings?.keys() ?? []), ...(input.retainedOrganization?.keys() ?? [])].some(deploymentId => !seen.has(deploymentId))) return invalid();
  const contested = new Set<string>();
  const ids = new Set<string>();
  const controlRulings = new Map((input.controlRulings ?? []).map(row => [row.objectiveId, row]));
  if (controlRulings.size !== (input.controlRulings ?? []).length) return invalid();
  const control = (input.objectives ?? []).map(row => {
    if (!row.id || !validPoint(row.point) || ids.has(row.id) || new Set(row.claimants).size !== row.claimants.length) return invalid();
    ids.add(row.id);
    const present = row.claimants.filter(side => {
      const result = motion[side];
      if (!result) return invalid();
      return at(result.position, row.point) && !["needs-ruling", "partial"].includes(result.status) &&
        !(permits[outcome].required === side);
    });
    const automatic = { status: present.length > 1 ? "conflict" : present.length === 1 ? "held" : "unconfirmed",
      ...(present.length === 1 ? { owner: motion[present[0]!].deploymentId, actionId: motion[present[0]!].actionId } : {}) };
    const directive = controlRulings.get(row.id);
    if (!directive) {
      if (present.length > 1) contested.add(row.id);
      return { objectiveId: row.id, ...automatic };
    }
    controlRulings.delete(row.id);
    const participants = [{ ...motion.a, side: "a" as const }, { ...motion.b, side: "b" as const }, ...reinforcementMotion];
    const owner = directive.status === "held" ? participants.find(unit => unit.deploymentId === directive.deploymentId &&
      unit.side !== permits[outcome].required && !["needs-ruling", "partial"].includes(unit.status) && at(unit.position, row.point)) : undefined;
    if (directive.status === "held" && !owner) throw new ReadinessError("NEEDS_RULING", "R2_EFFECT_CONTROL_NO_PRESENCE");
    return { objectiveId: row.id, status: directive.status, ...(owner ? { owner: owner.deploymentId, actionId: owner.actionId } : {}),
      rules: automatic, ruling: directive.authority };
  });
  if (controlRulings.size) return invalid();
  if (input.delay && (input.delay.actionId !== input.b.actionId || !Number.isSafeInteger(input.delay.secondsRequired) || input.delay.secondsRequired <= 0)) return invalid();
  const delay = input.delay ? { actionId: input.delay.actionId, elapsed: toSecond - fromSecond,
    complete: toSecond - fromSecond >= input.delay.secondsRequired } : undefined;
  return { state, outcome, diceDigest: dice.digest, motion, control, delay, ...(reinforcementMotion.length ? { reinforcementMotion } : {}),
    reviewable: contested.size === 0 && a.receipt.status !== "needs-ruling" && b.receipt.status !== "needs-ruling" &&
      reinforcementMotion.every(row => row.status !== "needs-ruling") };
}

/** 审签前以同一期内副本复核；正式 R2 签署仍由规则版本闸门控制。 */
export function assertR2AftermathReview(opening: CampaignState, rules: ReadinessRules, input: R2AftermathInput,
  candidate: ReturnType<typeof applyR2Aftermath>): void {
  const expected = applyR2Aftermath(opening, rules, input);
  if (!expected.reviewable || digestOf(expected) !== digestOf(candidate)) return invalid();
}
