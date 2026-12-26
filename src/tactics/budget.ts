import type { CombatVector } from "../formations/combat-definition.js";
import { zeroCombatVector } from "../formations/combat-contribution.js";
import { ReadinessError, type OperationalReadiness } from "../readiness/model.js";
import type { SupplyItem } from "../readiness/supply.js";
import type { CompiledTactic } from "./compiler.js";
import type { TacticRules } from "./rules.js";

export type TacticFallbackReason = "organization" | "reserveHours" | "capacity" | "time-limit" | "supply" | "organization-cost";
export class TacticUnavailable extends ReadinessError {
  constructor(readonly reason: TacticFallbackReason) { super("NEEDS_RULING", "冻结战术超出实际窗口或预算"); }
}

export function priceTacticEnhancement(card: CompiledTactic, rules: TacticRules, state: OperationalReadiness,
  base: CombatVector, exchange: { result: CombatVector; targetRemaining: CombatVector }, duration: number) {
  if (duration > (card.instructions.limit?.actionMinutes ?? Infinity) * 60) throw new TacticUnavailable("time-limit");
  const result = { ...exchange.result };
  const cost = card.instructions.cost;
  const stock: Partial<Record<SupplyItem, number>> = {};
  let organization = 0, reservedSeconds = 0;
  const enhancements = [];
  const targets = zeroCombatVector();
  const requests = (["supply", "organization", "actionMinutes"] as const).flatMap(kind => {
    const amount = cost?.[kind];
    if (amount === undefined) return [];
    const item = state.supply.mode==='simplified' ? 'reserve' : rules.priceByKind.get(kind)?.material ?? 'ammunition';
    const units = kind==='supply' ? amount*(state.flowShares?.[item] ?? 1) : amount;
    if (!units) return [];
    const plan = rules.priceByKind.get(kind);
    if (!plan) throw new ReadinessError("NEEDS_RULING", "冻结战术缺少剧本价格");
    if (base[plan.target] <= 0) throw new TacticUnavailable("capacity");
    const requested = units * plan.pointsPerUnit;
    targets[plan.target] += requested;
    if (!Number.isFinite(targets[plan.target])) throw new ReadinessError("INVALID_READINESS", "剧本强化价格或目标限额无效");
    return [{ kind, requested, units, plan }];
  });
  for (const { kind, requested, units, plan } of requests) {
    const gained = requested * Math.min(1, exchange.targetRemaining[plan.target] / targets[plan.target]);
    if (gained <= 0) continue;
    const spent = Math.min(units, gained / plan.pointsPerUnit);
    if (kind === "actionMinutes") {
      reservedSeconds = Math.ceil(spent * 60 - 1e-9);
      if (reservedSeconds >= duration) throw new TacticUnavailable("time-limit");
    } else if (kind === "organization") {
      if (spent > state.organization) throw new TacticUnavailable("organization-cost");
      organization = spent;
    } else {
      const material = plan.material ?? "ammunition";
      const [item, balance] = state.supply.mode === "simplified" ? ["reserve", state.supply.reserve.balance] as const
        : [material, state.supply.materials[material].balance] as const;
      if (spent > balance) throw new TacticUnavailable("supply");
      stock[item] = spent;
    }
    enhancements.push({ kind, target: plan.target, gained, spent });
    result[plan.target] += gained;
  }
  return { result, enhancements, stock, organization, reservedSeconds };
}

/** 权重只重分配已给定的暴露预算；未暴露类别不能分得损失。 */
export function allocateTacticLossBudget(exposedBudget: Readonly<Record<string, number>>, card: CompiledTactic, rules: TacticRules) {
  const entries = Object.entries(exposedBudget).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const weights = card.instructions.focus ? rules.policy.focuses[card.instructions.focus]?.weights : undefined;
  if (card.instructions.focus && !weights) throw new ReadinessError("NEEDS_RULING", "缺少冻结的战损侧重定义");
  const total = entries.reduce((sum, [, amount]) => sum + amount, 0);
  const weighted = entries.map(([group, amount]) => amount * (weights && Object.hasOwn(weights, group) ? weights[group]! : 1));
  const totalWeighted = weighted.reduce((sum, amount) => sum + amount, 0);
  if (entries.some(([, amount]) => !Number.isFinite(amount) || amount < 0) || !Number.isFinite(total) ||
      !Number.isFinite(totalWeighted) || (total > 0 && totalWeighted <= 0)) {
    throw new ReadinessError("INVALID_READINESS", "暴露类别的战损预算无效");
  }
  if (!weights || total === 0) return Object.fromEntries(entries);
  const last = weighted.reduce((found, amount, index) => amount > 0 ? index : found, -1);
  let remaining = total;
  return Object.fromEntries(entries.map(([group], index) => {
    const amount = index === last ? remaining : Math.min(remaining, total * (weighted[index]! / totalWeighted));
    remaining -= amount;
    return [group, amount];
  }));
}
