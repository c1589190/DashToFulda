import { applyReadinessEffect, readinessCombatPower } from "../readiness/advance.js";
import { assertReadinessSecond, ReadinessError, type OperationalReadiness, type ReadinessIntensity } from "../readiness/model.js";
import { assertReadinessRules, type ReadinessRules } from "../readiness/rules.js";
import { carryHours, supplyFlows } from "../readiness/supply.js";
import { assertR2ExposureExclusive, type R2ExposureWindow } from "../simulation/r2-frontage.js";
import { digestOf } from "../storage/digest.js";
import { allocateTacticLossBudget, priceTacticEnhancement, TacticUnavailable, type TacticFallbackReason } from "./budget.js";
import type { CompiledTactic } from "./compiler.js";
import { readTacticExposedPower, settleTacticExchange, type TacticPoolPower } from "./exchange.js";
import type { TacticRules } from "./rules.js";

// 备选窗口与原选窗口是互斥的工作副本；不能把失效计划的暴露当成回退投入。
export interface TacticWindowPlan {
  /** 整轮编排按该方案重新配员，回退时不能借用原方案的装备。 */
  actualPools?: TacticSettlementInput["pools"];
  exposure: readonly R2ExposureWindow[];
  lossBudget: Readonly<Record<string, number>>;
}
export interface TacticSettlementInput {
  actionId: string;
  scope: { engagementId: string; deploymentId: string; fromSecond: number; toSecond: number };
  intensity: ReadinessIntensity;
  distanceIntensity?:number;
  inactive?: readonly import("../formations/combat-definition.js").CombatDimension[];
  /** 已由部署统一账提供的训练后六维，尚未乘组织度。 */
  pools: readonly (TacticPoolPower & { lossGroups?: readonly string[] })[];
  chosen: TacticWindowPlan;
  alternatives?: Partial<Record<"balanced" | "preserve", TacticWindowPlan>>;
  retainedStock?: TacticWindowReceipt["stock"];
  /** 同一场已经付过的战术不重新购买强化；续战沿用原表，仅重算实际暴露。 */
  paidTactics?: readonly string[];
}

function executePlan(state: OperationalReadiness, ready: ReadinessRules, rules: TacticRules,
  card: CompiledTactic, input: TacticSettlementInput, plan: TacticWindowPlan) {
  assertR2ExposureExclusive(plan.exposure);
  const pools = plan.actualPools ?? input.pools;
  const trained = readTacticExposedPower(pools, plan.exposure, input.scope);
  const exposed = plan.exposure.filter(row => row.engagementId === input.scope.engagementId &&
    row.deploymentId === input.scope.deploymentId && row.fromSecond <= input.scope.fromSecond &&
    row.toSecond >= input.scope.toSecond);
  const actual = new Set(exposed.map(row => row.poolId));
  const exposedShares = exposed.reduce((sum, row) => sum + row.shares, 0);
  if (!Number.isSafeInteger(exposedShares)) throw new ReadinessError("NEEDS_RULING", "本时段实际投入份额超界");
  const groups = new Set(pools.filter(pool => actual.has(pool.poolId)).flatMap(pool => pool.lossGroups ?? []));
  if (Object.entries(plan.lossBudget).some(([group, budget]) => budget !== 0 && !groups.has(group))) {
    throw new ReadinessError("NEEDS_RULING", "战损侧重预算包含本时段未暴露类别");
  }
  const base = readinessCombatPower(trained, state, ready);
  if (card.instructions.exchange.some(({ source, target }) => base[source] <= 0 || base[target] <= 0 ||
      input.inactive?.includes(source) || input.inactive?.includes(target))) {
    throw new TacticUnavailable("capacity");
  }
  const exchange = settleTacticExchange(base, card, rules);
  const priced = input.paidTactics?.includes(card.digest)
    ? { result:exchange.result, stock:{}, organization:0, reservedSeconds:0, enhancements:[] }
    : priceTacticEnhancement(card, rules, state, base, exchange, input.scope.toSecond - input.scope.fromSecond);
  if (priced.enhancements.some(row => input.inactive?.includes(row.target))) throw new TacticUnavailable("capacity");
  return { base, exposedShares, result: priced.result, exchange: exchange.receipts, enhancements: priced.enhancements,
    stock: priced.stock, organization: priced.organization, reservedSeconds: priced.reservedSeconds,
    lossBudget: allocateTacticLossBudget(plan.lossBudget, card, rules) };
}

export type TacticWindowReceipt = ReturnType<typeof executePlan> & {
  key: string;
  requestDigest: string;
  scope: TacticSettlementInput["scope"];
  originalDigest: string;
  effectiveDigest: string;
  fallback?: { preset: "balanced" | "preserve"; reason: TacticFallbackReason };
  ruleStock?: ReturnType<typeof executePlan>["stock"];
};

/** 一个实际事件窗原子结算；不推进时钟，不给任何一方新增时间。 */
export function settleTacticWindow(opening: OperationalReadiness, ready: ReadinessRules, rules: TacticRules,
  card: CompiledTactic, input: TacticSettlementInput, previous?: TacticWindowReceipt) {
  assertReadinessRules(opening, ready);
  const { fromSecond, toSecond, deploymentId, engagementId } = input.scope;
  assertReadinessSecond(fromSecond);
  assertReadinessSecond(toSecond);
  if (fromSecond !== opening.settledSecond || toSecond <= fromSecond || !input.actionId || !engagementId || !deploymentId ||
      card.rulesDigest !== rules.compiler.digest) throw new ReadinessError("READINESS_CONFLICT", "战术时点、范围或规则未锁定");
  const key = `tactic:${digestOf([deploymentId, engagementId, fromSecond])}`;
  const requestDigest = digestOf([input, opening.rulesDigest, rules.compiler.digest, card.digest]);
  const marker = (receipt: TacticWindowReceipt) => ({ id: key, atSecond: fromSecond, kind: "tactic-receipt" as const,
    receiptDigest: digestOf(receipt) });
  if (Object.hasOwn(opening.effects ?? {}, key) || previous) {
    if (!previous || previous.key !== key || previous.requestDigest !== requestDigest || opening.effects?.[key] !== digestOf(marker(previous))) {
      throw new ReadinessError("READINESS_CONFLICT", "同一事件战术已结算，需匹配原回执，不能重复支付");
    }
    return { state: opening, receipt: structuredClone(previous), duplicate: true };
  }

  let effective = card;
  let fallback: TacticWindowReceipt["fallback"];
  const condition = card.instructions.when.find(row => {
    if (row.field === "organization") return opening.organization < row.value;
    // 条件看自带储备，不把路上可能到达的补给预记到账。
    const flows = supplyFlows(opening, ready, { status: "cutoff", withdrawal: "unknown", throughput: 0, allow: [], source: "graph" },
      "engage", input.intensity);
    if(input.distanceIntensity!==undefined) for(const flow of flows) flow.demand*=input.distanceIntensity;
    const reserve = carryHours(flows);
    return reserve !== undefined && reserve < row.value;
  });
  const applyFallback = (preset: "balanced" | "preserve" | undefined, reason: TacticFallbackReason) => {
    const plan = preset ? input.alternatives?.[preset] : undefined;
    const alternative = preset ? rules.presets.get(preset) : undefined;
    if (!preset || !plan || !alternative) throw new TacticUnavailable(reason);
    fallback = { preset, reason };
    effective = alternative;
    return executePlan(opening, ready, rules, effective, input, plan);
  };
  let plan: ReturnType<typeof executePlan>;
  if (condition) plan = applyFallback(condition.fallback, condition.field);
  else {
    try { plan = executePlan(opening, ready, rules, effective, input, input.chosen); }
    catch (error) {
      if (!(error instanceof TacticUnavailable)) throw error;
      plan = applyFallback(card.instructions.fallback, error.reason);
    }
  }
  const retained = input.retainedStock;
  if (retained && (Object.values(retained).some(value => !Number.isFinite(value) || value < 0) ||
      Object.entries(plan.stock).some(([item, cost]) => (retained[item as keyof typeof retained] ?? 0) < cost))) {
    throw new ReadinessError("NEEDS_RULING", "R2_REPLAY_SUPPLY_COST_CONFLICT");
  }
  const receipt: TacticWindowReceipt = { ...plan, ...(retained ? { ruleStock: plan.stock, stock: retained } : {}), key, requestDigest, scope: { ...input.scope },
    originalDigest: card.digest, effectiveDigest: effective.digest, ...(fallback ? { fallback } : {}) };
  let state = opening;
  if (Object.keys(receipt.stock).length) state = applyReadinessEffect(state, ready, {
    id: `${key}:stock`, atSecond: fromSecond, kind: "expense", stock: receipt.stock,
  }).state;
  if (plan.organization > 0) state = applyReadinessEffect(state, ready, {
    id: `${key}:org`, atSecond: fromSecond, kind: "organization-loss", points: plan.organization,
  }).state;
  state = applyReadinessEffect(state, ready, marker(receipt)).state;
  return { state, receipt, duplicate: false };
}
