import { z } from "zod";
import { assertReadinessSecond, ISOLATION_EXCEPTIONS, ReadinessError, type IsolationException, type OperationalReadiness,
  type ReadinessAction, type ReadinessOverrideInput, type RouteAccess, type SupplyStatus, type WithdrawalStatus } from "./model.js";
import { organizationBand, type ReadinessRules } from "./rules.js";

const secondSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const supplyStatusSchema = z.enum(["normal", "limited", "cutoff", "isolated"]);
const routeAccessSchema = z.strictObject({
  supply: z.enum(["normal", "limited", "cutoff"]),
  withdrawal: z.enum(["open", "blocked", "unknown"]),
  throughput: z.number().finite().nonnegative().max(1e9),
  evaluatedSecond: secondSchema,
  source: z.strictObject({ kind: z.literal("graph"), revision: z.string().regex(/^[A-Za-z0-9._:-]{1,96}$/) }),
}).refine(route => (route.supply === "cutoff") === (route.throughput === 0));
export const readinessOverrideSchema = z.strictObject({
  status: supplyStatusSchema.optional(), allow: z.array(z.enum(ISOLATION_EXCEPTIONS)).max(ISOLATION_EXCEPTIONS.length).default([]),
  untilSecond: secondSchema,
}).refine(override => (override.status !== undefined || override.allow.length > 0) && new Set(override.allow).size === override.allow.length);

export function setReadinessRoute(state: OperationalReadiness, input: RouteAccess) {
  const parsed = routeAccessSchema.safeParse(input);
  if (!parsed.success || parsed.data.evaluatedSecond !== state.settledSecond) {
    throw new ReadinessError("READINESS_CONFLICT", "通路结果须有效并与部署核算秒相同");
  }
  return { state: { ...state, route: parsed.data }, previous: state.route, current: parsed.data };
}

export function currentReadinessOverride(state: OperationalReadiness, second = state.settledSecond) {
  const entry = state.override;
  if (!entry) return undefined;
  const { sinceSecond, basis, ...input } = entry;
  if (!Number.isSafeInteger(sinceSecond) || sinceSecond < 0 || typeof basis !== "string" || !basis.trim() ||
      !readinessOverrideSchema.safeParse(input).success || input.untilSecond <= sinceSecond || sinceSecond > state.settledSecond) {
    throw new ReadinessError("INVALID_READINESS", "人工覆盖缺少有效依据或期限");
  }
  return second >= sinceSecond && second < input.untilSecond ? entry : undefined;
}

export function correctReadiness(state: OperationalReadiness, correction:
  { organization: number } | { override: ReadinessOverrideInput | null }, basis: string,
): OperationalReadiness {
  if (typeof basis !== "string" || !basis.trim()) throw new ReadinessError("NEEDS_RULING", "战备更正须登记依据");
  assertReadinessSecond(state.settledSecond);
  if ("organization" in correction) {
    if (!Number.isFinite(correction.organization) || correction.organization < 0 || correction.organization > 100) {
      throw new ReadinessError("INVALID_READINESS", "更正须给出实际组织度，不能由档位猜值");
    }
    return { ...state, organization: correction.organization, lastOrganizationChange: {
      atSecond: state.settledSecond, before: state.organization, after: correction.organization, basis: basis.trim(),
    } };
  }
  const next = { ...state };
  if (correction.override === null) delete next.override;
  else {
    const parsed = readinessOverrideSchema.safeParse(correction.override);
    if (!parsed.success || parsed.data.untilSecond <= state.settledSecond) {
      throw new ReadinessError("INVALID_READINESS", "状态特批须有有效的未来解除时刻");
    }
    next.override = { ...(parsed.data.status ? { status: parsed.data.status } : {}), allow: parsed.data.allow,
      untilSecond: parsed.data.untilSecond, sinceSecond: state.settledSecond, basis: basis.trim() };
  }
  next.lastOverrideChange = { atSecond: state.settledSecond, action: correction.override === null ? "released" : "set", basis: basis.trim() };
  return next;
}

export interface EffectiveReadinessAccess {
  status: SupplyStatus;
  withdrawal: WithdrawalStatus;
  throughput: number;
  allow: readonly IsolationException[];
  source: "graph" | "host";
}

export function effectiveReadinessAccess(state: OperationalReadiness, rules: ReadinessRules,
  second = state.settledSecond): EffectiveReadinessAccess {
  const override = currentReadinessOverride(state, second);
  const route = state.route;
  if (override?.status) {
    const status = override.status;
    return {
      status, throughput: status === "normal" ? rules.supply.refill.normal : status === "limited" ? rules.supply.refill.limited : 0,
      withdrawal: status === "isolated" ? "blocked" : status === "cutoff" ? "open" : route?.withdrawal ?? "unknown",
      source: "host", allow: override.allow,
    };
  }
  if (!route || !routeAccessSchema.safeParse(route).success || route.evaluatedSecond > second) {
    throw new ReadinessError("NEEDS_RULING", "缺少当前部署的补给通路依据");
  }
  if (route.supply === "cutoff" && route.withdrawal === "unknown") {
    throw new ReadinessError("NEEDS_RULING", "断供但缺少正常撤出通路依据，不能判为包围");
  }
  return { status: route.supply === "cutoff" && route.withdrawal === "blocked" ? "isolated" : route.supply,
    throughput: route.throughput, withdrawal: route.withdrawal, source: "graph", allow: override?.allow ?? [] };
}

export function readinessActionGate(state: OperationalReadiness, rules: ReadinessRules, action: ReadinessAction) {
  const band = organizationBand(rules, state.organization);
  if (action === "hold") return { allowed: true as const }; // 被动经过时间，不授权继续行动。
  if (band.morale === "collapse" && !["disengage", "rout"].includes(action)) {
    return { allowed: false as const, reason: "collapse" as const };
  }
  if (band.morale === "very-low" && !["defend", "withdraw", "rest", "disengage", "rout"].includes(action)) {
    return { allowed: false as const, reason: "very-low" as const };
  }
  const access = effectiveReadinessAccess(state, rules);
  if (action === "withdraw" && access.withdrawal === "unknown" && !access.allow.includes("withdraw")) {
    throw new ReadinessError("NEEDS_RULING", "缺少正常撤出依据");
  }
  if ((action === "withdraw" && access.withdrawal === "blocked" && !access.allow.includes("withdraw")) ||
      (action === "reinforce" && access.status === "isolated" && !access.allow.includes("reinforce")) ||
      (action === "replenish" && (access.status === "isolated" || access.status === "cutoff") && !access.allow.includes("replenish"))) {
    return { allowed: false as const, reason: "route-blocked" as const };
  }
  return { allowed: true as const };
}
