import type { EffectiveReadinessAccess } from "./access.js";
import { MATERIALS, ReadinessError, type Material, type OperationalReadiness, type ReadinessActivity,
  type ReadinessIntensity, type Stock } from "./model.js";
import type { ReadinessRules } from "./rules.js";

export type SupplyItem = "reserve" | Material;
interface Flow { item: SupplyItem; stock: Stock; demand: number; refill: number }
export interface SupplyFlowReceipt {
  item: SupplyItem;
  before: number;
  supplied: number;
  consumed: number;
  unmet: number;
  balance: number;
}

export function supplyFlows(state: OperationalReadiness, rules: ReadinessRules,
  access: EffectiveReadinessAccess, activity: ReadinessActivity, intensity?: ReadinessIntensity): Flow[] {
  const demand = activity === "engage" && intensity !== undefined ? rules.supply.intensity[intensity] : rules.supply.ordinary;
  const rate = access.status === "normal" || access.status === "limited" ? rules.supply.refill[access.status] : 0;
  const refill = Math.min(rate, access.throughput);
  function scaled(item: SupplyItem, stock: Stock, need: number, rate: number): Flow {
    const share = state.flowShares?.[item] ?? 1;
    if (!Number.isFinite(share) || share < 0 || share > 1+1e-9) throw new ReadinessError('INVALID_READINESS','INVALID_FLOW_SHARE');
    if (state.flowShares && need > 0 && (!share || !stock.capacity) && activity!=='hold' && activity!=='rest') return {item,stock,demand:need,refill:0};
    return {item,stock,demand:need*share,refill:rate*share};
  }
  if (state.supply.mode === "simplified") return [scaled('reserve',state.supply.reserve,demand,refill)];
  const profile = rules.supply.detailed;
  if (!profile) throw new ReadinessError("NEEDS_RULING", "详细账缺少任务物资口径");
  const material = profile.demand[activity === "engage" ? "engage" : activity === "move" || activity === "forced-march" ? "move" : "hold"];
  const supply = state.supply;
  return MATERIALS.map(item => scaled(item,supply.materials[item],material[item]*demand,profile.refill[item]*refill));
}

/** 任何一种本行动必需物资耗尽便结束现有计划。无限表示在当前速率下不会耗尽。 */
export function secondsUntilShortage(flows: readonly Flow[]): number {
  return flows.reduce((result, flow) => flow.demand > flow.refill
    ? Math.min(result, flow.stock.balance * 3600 / (flow.demand - flow.refill)) : result, Infinity);
}

export function carryHours(flows: readonly Flow[]): number | undefined {
  const required = flows.filter(flow => flow.demand > 0);
  return required.length ? Math.min(...required.map(flow => flow.stock.balance / flow.demand)) : undefined;
}

/** 只修改试算副本，报实际消耗与接纳量，满仓拒收量不算供给。 */
export function debitElapsedSupply(flows: readonly Flow[], seconds: number): SupplyFlowReceipt[] {
  return flows.map(({ item, stock, demand, refill }) => {
    const before = stock.balance;
    const requests = demand * (seconds / 3600);
    const arrivals = refill * (seconds / 3600);
    const consumed = Math.min(requests, before + arrivals);
    const supplied = Math.min(arrivals, Math.max(0, stock.capacity - before + consumed));
    stock.balance = Math.max(0, Math.min(stock.capacity, before + (supplied - consumed)));
    return { item, before, supplied, consumed, unmet: Math.max(0, requests - consumed), balance: stock.balance };
  });
}

export function supplyAccounts(state: OperationalReadiness): Array<{ item: SupplyItem; stock: Stock }> {
  const supply = state.supply;
  return supply.mode === "simplified" ? [{ item: "reserve", stock: supply.reserve }]
    : MATERIALS.map(item => ({ item, stock: supply.materials[item] }));
}
