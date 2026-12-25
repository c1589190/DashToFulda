import { digestOf } from "../storage/digest.js";
import { addCombatVector, zeroCombatVector } from "../formations/combat-contribution.js";
import type { CombatVector } from "../formations/combat-definition.js";
import { currentReadinessOverride, effectiveReadinessAccess, readinessActionGate } from "./access.js";
import { assertReadinessSecond, INTENSITIES, ReadinessError, type OperationalReadiness, type ReadinessAction,
  type ReadinessActivity, type ReadinessIntensity, type SupplyStatus } from "./model.js";
import { assertReadinessRules, organizationBand, type ReadinessMorale, type ReadinessRules } from "./rules.js";
import { debitElapsedSupply, secondsUntilShortage, supplyAccounts, supplyFlows, type SupplyFlowReceipt, type SupplyItem } from "./supply.js";

export interface ReadinessSegment {
  id: string;
  fromSecond: number;
  toSecond: number;
  activity: ReadinessActivity;
  action?: ReadinessAction;
  /** 已由剧本/主持确定安全，缺省不恢复。 */
  safe?: boolean;
  intensity?: ReadinessIntensity;
  distanceIntensity?: number;
}
export interface OrganizationSlice {
  fromSecond: number;
  toSecond: number;
  before: number;
  after: number;
  morale: ReadinessMorale;
  supply: SupplyStatus;
}
export interface ReadinessAdvance {
  state: OperationalReadiness;
  status: "completed" | "blocked" | "duplicate";
  reason?: string;
  slices: OrganizationSlice[];
  supply: SupplyFlowReceipt[];
}
const actionChoices: Record<ReadinessActivity, readonly ReadinessAction[]> = {
  hold: ["hold", "defend", "reinforce", "replenish"], rest: ["rest"],
  move: ["move", "withdraw", "breakout", "disengage", "rout"],
  "forced-march": ["move", "withdraw", "breakout", "disengage", "rout"],
  engage: ["attack", "defend", "breakout", "disengage", "rout"],
};
const keyPattern = /^[A-Za-z0-9._:-]{1,96}$/;

function normalizeSegment(segment: ReadinessSegment): ReadinessSegment & { action: ReadinessAction; safe: boolean } {
  assertReadinessSecond(segment.fromSecond);
  assertReadinessSecond(segment.toSecond);
  const actions = Object.hasOwn(actionChoices, segment.activity) ? actionChoices[segment.activity] : undefined;
  const action = segment.action ?? actions?.[0];
  if (typeof segment.id !== "string" || !keyPattern.test(segment.id) || segment.fromSecond >= segment.toSecond || !action || !actions?.includes(action) ||
      (segment.distanceIntensity !== undefined && (segment.activity !== 'engage' || !Number.isFinite(segment.distanceIntensity) ||
        segment.distanceIntensity <= 0 || segment.distanceIntensity > 1)) ||
      (segment.safe !== undefined && typeof segment.safe !== "boolean") ||
      (segment.activity === "engage" ? !INTENSITIES.includes(segment.intensity!) : segment.intensity !== undefined)) {
    throw new ReadinessError("INVALID_READINESS", "行动类型、互斥活动、烈度或时段无效");
  }
  return { id: segment.id, fromSecond: segment.fromSecond, toSecond: segment.toSecond,
    ...(segment.distanceIntensity !== undefined ? {distanceIntensity:segment.distanceIntensity} : {}),
    activity: segment.activity, action, safe: segment.safe ?? false, ...(segment.intensity ? { intensity: segment.intensity } : {}) };
}

function advanceOrganization(state: OperationalReadiness, rules: ReadinessRules, from: number, to: number,
  perHour: number, supply: SupplyStatus, slices: OrganizationSlice[]): void {
  if (to <= from) return;
  const before = state.organization;
  const delta = perHour / 3600;
  const valueAt = (second: number) => Math.max(0, Math.min(100, before + delta * (second - from)));
  const breaks = delta === 0 ? [] : rules.bands.map(band => from + (band.lower - before) / delta)
    .filter(second => second > from && second < to).sort((a, b) => a - b);
  let cursor = from;
  for (const end of [...breaks, to]) {
    const midpoint = valueAt(cursor + (end - cursor) / 2);
    slices.push({ fromSecond: cursor, toSecond: end, before: valueAt(cursor), after: valueAt(end),
      morale: organizationBand(rules, midpoint).morale, supply });
    cursor = end;
  }
  state.organization = valueAt(to);
}

/** 只推进一条互斥时轴。门槛切段随结果返回，下一项命令按届时状态判资格。 */
export function advanceReadiness(opening: OperationalReadiness, rules: ReadinessRules, input: ReadinessSegment): ReadinessAdvance {
  assertReadinessRules(opening, rules);
  const segment = normalizeSegment(input);
  const digest = digestOf(segment);
  if (opening.lastStep?.id === segment.id) {
    if (opening.lastStep.digest !== digest) throw new ReadinessError("READINESS_CONFLICT", "时段编号绑定的行动已改变");
    return { state: opening, status: "duplicate", slices: [], supply: [] };
  }
  if (opening.settledSecond !== segment.fromSecond) {
    throw new ReadinessError("READINESS_CONFLICT", "部署时段重叠或未补齐；先核对已结算时点");
  }
  const state = structuredClone(opening);
  const slices: OrganizationSlice[] = [];
  const supply: SupplyFlowReceipt[] = [];
  let reason: string | undefined;
  while (state.settledSecond < segment.toSecond) {
    const from = state.settledSecond;
    // 组织度只在开始新行动时审查；内部切片仍按当前通路重算许可和供给。
    const gate = readinessActionGate({ ...state, organization: opening.organization }, rules, segment.action);
    if (!gate.allowed) { reason = gate.reason; break; }
    const access = effectiveReadinessAccess(state, rules);
    const until = Math.min(segment.toSecond, currentReadinessOverride(state)?.untilSecond ?? Infinity);
    const flows = supplyFlows(state, rules, access, segment.activity, segment.intensity);
    if (segment.distanceIntensity !== undefined) for (const flow of flows) flow.demand *= segment.distanceIntensity;
    const shortage = secondsUntilShortage(flows);
    const active = segment.activity === "engage" || segment.activity === "move" || segment.activity === "forced-march";
    const available = active ? Math.min(until - from, Math.floor(shortage + 1e-8)) : until - from;
    const to = from + available;
    const split = Math.min(to, from + shortage);
    const cutoff = access.status === "cutoff" || access.status === "isolated";
    const recovering = segment.safe && (!cutoff || access.allow.includes("recover"));
    const rates = rules.organizationRates;
    const movement = segment.activity === "move" ? -rates.move : segment.activity === "forced-march" ? -rates.forcedMarch : 0;
    const recovery = recovering ? (segment.activity === "rest" ? rates.rest : segment.activity === "hold" ? rates.safeHold : 0) : 0;
    advanceOrganization(state, rules, from, split, movement + recovery, access.status, slices);
    advanceOrganization(state, rules, split, to, movement - (cutoff ? rates.exhaustedCutoff : 0), access.status, slices);
    if (to > from) {
      supply.push(...debitElapsedSupply(flows, available));
      state.settledSecond = to;
      delete state.effects;
    }
    if (to < until) { reason = "supply-shortage"; break; }
  }
  const status = reason ? "blocked" : "completed";
  state.lastStep = { id: segment.id, digest, fromSecond: segment.fromSecond, toSecond: state.settledSecond, status };
  return { state, status, ...(reason ? { reason } : {}), slices, supply };
}

export type ReadinessEffect = { id: string; atSecond: number } & (
  { kind: "organization-loss"; points: number } | { kind: "expense"; stock: Partial<Record<SupplyItem, number>> } |
  { kind: "tactic-receipt"; receiptDigest: string }
);
export function applyReadinessEffect(opening: OperationalReadiness, rules: ReadinessRules, effect: ReadinessEffect) {
  assertReadinessRules(opening, rules);
  if (typeof effect.id !== "string" || !keyPattern.test(effect.id) || ["__proto__", "constructor", "prototype"].includes(effect.id) ||
      effect.atSecond !== opening.settledSecond) throw new ReadinessError("READINESS_CONFLICT", "效果只能记在部署当前核算秒");
  const digest = digestOf(effect);
  if (Object.hasOwn(opening.effects ?? {}, effect.id)) {
    if (opening.effects![effect.id] !== digest) throw new ReadinessError("READINESS_CONFLICT", "已记账的效果输入已变更");
    return { state: opening, duplicate: true };
  }
  if (Object.keys(opening.effects ?? {}).length >= 256) throw new ReadinessError("NEEDS_RULING", "单时点效果过多，须核对重复来源");
  const state = structuredClone(opening);
  if (effect.kind === "organization-loss") {
    if (!Number.isFinite(effect.points) || effect.points < 0 || effect.points > 100) {
      throw new ReadinessError("INVALID_READINESS", "战果组织度扣点无效");
    }
    state.organization = Math.max(0, state.organization - effect.points);
  } else if (effect.kind === "expense") {
    if (!effect.stock || typeof effect.stock !== "object" || Array.isArray(effect.stock)) {
      throw new ReadinessError("INVALID_READINESS", "一次性费用须按库存项提供");
    }
    const accounts = new Map(supplyAccounts(state).map(account => [account.item, account.stock]));
    for (const [item, amount] of Object.entries(effect.stock)) {
      const stock = accounts.get(item as SupplyItem);
      if (!stock || !Number.isFinite(amount) || amount < 0) throw new ReadinessError("INVALID_READINESS", "费用与当前库存模式不符");
      if (amount > stock.balance) throw new ReadinessError("SUPPLY_SHORTAGE", "一次性费用超过实际可用库存");
      stock.balance -= amount;
    }
  } else if (effect.kind !== "tactic-receipt" || !/^[a-f0-9]{64}$/.test(effect.receiptDigest)) {
    throw new ReadinessError("INVALID_READINESS", "战备效果类型或回执摘要无效");
  }
  state.effects = { ...state.effects, [effect.id]: digest };
  return { state, duplicate: false };
}

/** R2 只从训练后的六维乘当前组织度倍率，不读取 R1 缓存。 */
export function readinessCombatPower(trained: CombatVector, state: OperationalReadiness, rules: ReadinessRules): CombatVector {
  assertReadinessRules(state, rules);
  const output = zeroCombatVector();
  addCombatVector(output, trained, organizationBand(rules, state.organization).factor);
  return output;
}
