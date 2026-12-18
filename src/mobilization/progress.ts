import { canonicalEquipmentKey } from "../formations/equipment.js";
import type { FormationNode } from "../formations/model.js";
import { collectSubtreeNodes } from "../formations/subtree.js";
import { syncUnitProjection } from "../deployment/projection.js";
import type { CampaignState } from "../model/campaign.js";
import type { MobilizationStock } from "./types.js";

function halfEven(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const floor = Math.floor(abs);
  const fraction = abs - floor;
  const rounded = Math.abs(fraction - 0.5) <= 1e-9 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(abs);
  return rounded * sign;
}

export interface WeightedId {
  id: string;
  weight: number;
}

/** 按权重分配整数总量，余数按小数部分降序、稳定 ID 升序破同分。 */
export function allocateInteger(total: number, weights: WeightedId[]): Record<string, number> {
  if (!Number.isInteger(total) || total < 0) {
    throw new Error("分配总量必须是非负整数");
  }
  const sorted = [...weights].sort((a, b) => a.id.localeCompare(b.id));
  const output: Record<string, number> = {};
  for (const item of sorted) output[item.id] = 0;
  if (total === 0 || sorted.length === 0) return output;
  let cleaned = sorted.map((item) => ({
    id: item.id,
    weight: Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 0,
  }));
  let sum = cleaned.reduce((acc, item) => acc + item.weight, 0);
  if (sum <= 0) {
    cleaned = cleaned.map((item) => ({ ...item, weight: 1 }));
    sum = cleaned.length;
  }
  let allocated = 0;
  const fractions: Array<{ id: string; fraction: number }> = [];
  for (const item of cleaned) {
    const exact = (total * item.weight) / sum;
    const base = Math.floor(exact + 1e-12);
    output[item.id] = base;
    allocated += base;
    fractions.push({ id: item.id, fraction: exact - base });
  }
  let remainder = total - allocated;
  fractions.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
  let index = 0;
  while (remainder > 0) {
    const target = fractions[index % fractions.length]!;
    output[target.id] = (output[target.id] ?? 0) + 1;
    remainder -= 1;
    index += 1;
  }
  return output;
}

export function directStockOfFormationNode(node: FormationNode): MobilizationStock {
  const personnelQuantity = node.direct.personnel;
  const personnel =
    personnelQuantity.status === "known" || personnelQuantity.status === "estimated"
      ? personnelQuantity.value ?? 0
      : 0;
  const equipment: Record<string, number> = {};
  for (const [rawKey, quantity] of Object.entries(node.direct.equipment ?? {})) {
    if (quantity.status !== "known" && quantity.status !== "estimated") continue;
    const key = canonicalEquipmentKey(undefined, rawKey);
    equipment[key] = (equipment[key] ?? 0) + (quantity.value ?? 0);
  }
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) {
    if (equipment[key]! > 0) sorted[key] = equipment[key]!;
  }
  return { personnel: Math.max(0, personnel), equipment: sorted };
}

export function collectInventoryNodeIds(tree: CampaignState["formations"], scopeNodeId: string): string[] {
  const nodeMap = new Map(tree.nodes.map((node) => [node.id, node]));
  if (!nodeMap.has(scopeNodeId)) throw new Error(`未知编制节点：${scopeNodeId}`);
  const subtree = collectSubtreeNodes(tree, scopeNodeId).map((node) => node.id);
  const withStock = subtree.filter((nodeId) => {
    const node = nodeMap.get(nodeId)!;
    const stock = directStockOfFormationNode(node);
    return stock.personnel > 0 || Object.keys(stock.equipment).length > 0;
  });
  return withStock.length > 0 ? withStock : [scopeNodeId];
}

export function deriveStockByRatio(target: MobilizationStock, ratio: number): MobilizationStock {
  const bounded = Math.min(1, Math.max(0, ratio));
  const equipment: Record<string, number> = {};
  for (const [model, count] of Object.entries(target.equipment)) {
    equipment[model] = Math.min(count, Math.max(0, halfEven(count * bounded)));
  }
  return {
    personnel: Math.min(target.personnel, Math.max(0, halfEven(target.personnel * bounded))),
    equipment,
  };
}

export function allocateStockToNodes(
  stock: MobilizationStock,
  nodeIds: string[],
  nodeSupplier: (nodeId: string) => FormationNode | undefined,
): Record<string, MobilizationStock> {
  const ids = [...new Set(nodeIds)].sort();
  const output: Record<string, MobilizationStock> = {};
  for (const id of ids) output[id] = { personnel: 0, equipment: {} };
  if (ids.length === 0) return output;
  const direct = new Map(ids.map((id) => [id, nodeSupplier(id)]));
  const fallbackWeight = (id: string): number => {
    const node = direct.get(id);
    if (!node) return 1;
    const own = directStockOfFormationNode(node);
    const total = own.personnel + Object.values(own.equipment).reduce((a, b) => a + b, 0);
    return total > 0 ? total : 1;
  };
  const personnelAllocation = allocateInteger(
    stock.personnel,
    ids.map((id) => {
      const node = direct.get(id);
      const weight = node ? directStockOfFormationNode(node).personnel : 0;
      return { id, weight: weight > 0 ? weight : 0 };
    }),
  );
  for (const id of ids) output[id]!.personnel = personnelAllocation[id] ?? 0;
  const models = Object.keys(stock.equipment).sort();
  for (const model of models) {
    const canonical = canonicalEquipmentKey(undefined, model);
    const weights = ids.map((id) => {
      const node = direct.get(id);
      const own = node ? directStockOfFormationNode(node) : { personnel: 0, equipment: {} };
      const exact = own.equipment[canonical] ?? own.equipment[model] ?? 0;
      return { id, weight: exact > 0 ? exact : 0 };
    });
    const sum = weights.reduce((acc, item) => acc + item.weight, 0);
    const finalized =
      sum > 0
        ? weights
        : ids.map((id) => ({
            id,
            weight: fallbackWeight(id),
          }));
    const allocation = allocateInteger(stock.equipment[model] ?? 0, finalized);
    for (const id of ids) {
      const amount = allocation[id] ?? 0;
      if (amount > 0) output[id]!.equipment[model] = amount;
    }
  }
  return output;
}

function addQuantity(
  quantity: { status: string; value?: number; basis?: string; note?: string; source?: unknown },
  delta: number,
): void {
  if (delta <= 0) return;
  if (quantity.status === "known" || quantity.status === "estimated") {
    quantity.value = (quantity.value ?? 0) + delta;
    return;
  }
  quantity.status = "estimated";
  quantity.value = delta;
  quantity.basis = quantity.basis ?? "动员到位";
}

export function applyStockDeltaToFormation(
  state: CampaignState,
  formationNodeId: string,
  delta: MobilizationStock,
): void {
  if (delta.personnel <= 0 && Object.keys(delta.equipment).length === 0) return;
  const node = state.formations.nodes.find((item) => item.id === formationNodeId);
  if (!node) throw new Error(`未知编制节点：${formationNodeId}`);
  if (delta.personnel > 0) {
    addQuantity(node.direct.personnel, delta.personnel);
  }
  for (const [rawModel, amount] of Object.entries(delta.equipment)) {
    if (amount <= 0) continue;
    const canonical = canonicalEquipmentKey(undefined, rawModel);
    node.direct.equipment = node.direct.equipment ?? {};
    const existingKey =
      Object.keys(node.direct.equipment).find(
        (key) => key === rawModel || canonicalEquipmentKey(undefined, key) === canonical,
      ) ?? rawModel;
    const existing = node.direct.equipment[existingKey];
    if (existing) {
      addQuantity(existing, amount);
    } else {
      node.direct.equipment[existingKey] = {
        status: "estimated",
        value: amount,
        basis: "动员到位",
      };
    }
  }
}

export function applyStockDeltaToState(
  state: CampaignState,
  formationNodeId: string,
  delta: MobilizationStock,
): void {
  if (delta.personnel <= 0 && Object.keys(delta.equipment).length === 0) return;
  applyStockDeltaToFormation(state, formationNodeId, delta);
  const synced = syncUnitProjection(state);
  Object.assign(state, synced);
}

export function gapStock(initial: MobilizationStock, target: MobilizationStock): MobilizationStock {
  const equipment: Record<string, number> = {};
  const models = new Set([...Object.keys(initial.equipment), ...Object.keys(target.equipment)]);
  for (const model of [...models].sort()) {
    equipment[model] = Math.max(0, (target.equipment[model] ?? 0) - (initial.equipment[model] ?? 0));
  }
  return {
    personnel: Math.max(0, target.personnel - initial.personnel),
    equipment,
  };
}

function issuedForItem(gap: number, effectiveSeconds: number, normalSeconds: number): number {
  if (gap <= 0) return 0;
  if (normalSeconds <= 0) return gap;
  const bounded = Math.min(Math.max(0, effectiveSeconds), normalSeconds);
  if (bounded >= normalSeconds) return gap;
  return Math.floor((gap * bounded) / normalSeconds);
}

export function cumulativeIssuedFor(
  initial: MobilizationStock,
  target: MobilizationStock,
  effectiveSeconds: number,
  normalSeconds: number,
): MobilizationStock {
  const gap = gapStock(initial, target);
  const equipment: Record<string, number> = {};
  for (const [model, amount] of Object.entries(gap.equipment)) {
    equipment[model] = issuedForItem(amount, effectiveSeconds, normalSeconds);
  }
  return {
    personnel: issuedForItem(gap.personnel, effectiveSeconds, normalSeconds),
    equipment,
  };
}

export function stockDifference(
  after: MobilizationStock,
  before: MobilizationStock,
): MobilizationStock {
  const equipment: Record<string, number> = {};
  const models = new Set([...Object.keys(after.equipment), ...Object.keys(before.equipment)]);
  for (const model of [...models].sort()) {
    const delta = Math.max(0, (after.equipment[model] ?? 0) - (before.equipment[model] ?? 0));
    if (delta > 0) equipment[model] = delta;
  }
  return {
    personnel: Math.max(0, after.personnel - before.personnel),
    equipment,
  };
}

export function stockIsComplete(issued: MobilizationStock, initial: MobilizationStock, target: MobilizationStock): boolean {
  const gap = gapStock(initial, target);
  return (
    issued.personnel >= gap.personnel &&
    Object.entries(gap.equipment).every(([model, amount]) => (issued.equipment[model] ?? 0) >= amount)
  );
}

export function effectiveSecondsForInterval(
  startHour: number,
  endHour: number,
  reduction: number,
): number {
  if (endHour <= startHour) return 0;
  const millionths = Math.round(Math.min(1, Math.max(0, reduction)) * 1_000_000);
  const seconds = Math.round((endHour - startHour) * 3600);
  return Math.floor((seconds * (1_000_000 - millionths)) / 1_000_000);
}
