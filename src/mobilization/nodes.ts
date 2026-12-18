import { TrialError } from "../simulation/errors.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { normalizeMobilizationPlan } from "./normalize.js";
import { cloneStock, emptyStock } from "./stock.js";
import {
  allocateStockToNodes,
  collectInventoryNodeIds,
  deriveStockByRatio,
  directStockOfFormationNode,
  gapStock,
} from "./progress.js";
import type {
  MobilizationNodeStatus,
  MobilizationPlan,
  MobilizationStock,
} from "./types.js";

export function stockGapZero(initial: MobilizationStock, target: MobilizationStock): boolean {
  const gap = gapStock(initial, target);
  return gap.personnel === 0 && Object.values(gap.equipment).every((value) => value === 0);
}

function sumStocks(stocks: MobilizationStock[]): MobilizationStock {
  const equipment: Record<string, number> = {};
  let personnel = 0;
  for (const stock of stocks) {
    personnel += stock.personnel;
    for (const [model, amount] of Object.entries(stock.equipment)) {
      equipment[model] = (equipment[model] ?? 0) + amount;
    }
  }
  return { personnel, equipment };
}

function nodeStock(state: CampaignState, nodeId: string): MobilizationStock {
  const node = state.formations.nodes.find((item) => item.id === nodeId);
  if (!node) {
    throw new TrialError("NEEDS_RULING", "summary", `动员计划引用未知编制节点：${nodeId}`, {
      missing: [`formation.nodes.${nodeId}`],
    });
  }
  return directStockOfFormationNode(node);
}

function resolvePlanTargetAndArrived(
  state: CampaignState,
  plan: MobilizationPlan,
  scopeNodes: string[],
  explicit: MobilizationPlan["nodes"],
): {
  arrived: MobilizationStock;
  target: MobilizationStock;
  arrivedEstimated: boolean;
} {
  if (explicit && explicit.length > 0) {
    const entries = [...explicit].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    if (entries.some((item) => !state.formations.nodes.some((node) => node.id === item.nodeId))) {
      const unknown = entries.find((item) => !state.formations.nodes.some((node) => node.id === item.nodeId));
      throw new TrialError("NEEDS_RULING", "summary", `动员计划引用未知编制节点：${unknown?.nodeId}`, {
        missing: [`plans.${plan.planId}.nodes.${unknown?.nodeId}`],
      });
    }
    const perNodeArrived = entries.map((entry) => entry.arrived ?? nodeStock(state, entry.nodeId));
    const arrived = plan.arrived ?? sumStocks(perNodeArrived);
    const targetRaw =
      plan.target ??
      (entries.every((entry) => entry.target)
        ? sumStocks(entries.map((entry) => entry.target!))
        : undefined);
    if (!targetRaw) {
      throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 缺少核定目标`, {
        missing: [`plans.${plan.planId}.target`],
      });
    }
    return {
      arrived,
      target: targetRaw,
      arrivedEstimated:
        plan.arrivedEstimated === true || (!plan.arrived && plan.initialRatio !== undefined),
    };
  }
  const nodes = scopeNodes.map((nodeId) => nodeStock(state, nodeId));
  const stateArrived = sumStocks(nodes);
  const target = plan.target;
  if (!target) {
    throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 缺少核定目标`, {
      missing: [`plans.${plan.planId}.target`],
    });
  }
  if (plan.arrived) {
    return { arrived: plan.arrived, target, arrivedEstimated: plan.arrivedEstimated === true };
  }
  if (plan.initialRatio !== undefined) {
    return {
      arrived: deriveStockByRatio(target, plan.initialRatio),
      target,
      arrivedEstimated: true,
    };
  }
  return { arrived: stateArrived, target, arrivedEstimated: false };
}

function validatePlanValues(plan: MobilizationPlan, arrived: MobilizationStock, target: MobilizationStock): void {
  const items: Array<[string, number, number]> = [
    ["personnel", arrived.personnel, target.personnel],
    ...Object.keys(arrived.equipment)
      .sort()
      .map((model): [string, number, number] => [
        `equipment.${model}`,
        arrived.equipment[model] ?? 0,
        target.equipment[model] ?? 0,
      ]),
  ];
  for (const [item, initial, full] of items) {
    if (!Number.isInteger(initial) || initial < 0) {
      throw new TrialError("INVALID_RULING", "summary", `动员计划 ${plan.planId} 初始数量非负整数`, {
        details: { planId: plan.planId, item },
      });
    }
    if (!Number.isInteger(full) || full < initial) {
      throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 目标低于初始或无效`, {
        missing: [`plans.${plan.planId}.target.${item}`],
        details: { planId: plan.planId, item, initial, target: full },
      });
    }
  }
  for (const [model, full] of Object.entries(target.equipment)) {
    if (!Number.isInteger(full) || full < 0) {
      throw new TrialError("INVALID_RULING", "summary", `动员计划 ${plan.planId} 目标装备无效`, {
        details: { planId: plan.planId, model },
      });
    }
  }
  const gap = gapStock(arrived, target);
  const hasGap = gap.personnel > 0 || Object.values(gap.equipment).some((value) => value > 0);
  if (hasGap) {
    if (plan.normalHours === undefined || !Number.isFinite(plan.normalHours) || plan.normalHours <= 0) {
      throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 缺少有效的正常工时`, {
        missing: [`plans.${plan.planId}.normalHours`],
      });
    }
  }
}

export function statusForPlan(plan: MobilizationPlan, gapZero: boolean): {
  status: MobilizationNodeStatus;
  firstStartedHour?: number;
} {
  if (gapZero || plan.configStatus === "completed") return { status: "completed" };
  if (plan.configStatus === "terminated") return { status: "terminated" };
  const ordered = plan.orderedHour;
  if (typeof ordered === "number" && Number.isFinite(ordered)) {
    return { status: "active", firstStartedHour: ordered };
  }
  if (plan.configStatus === "active") {
    return { status: "active", firstStartedHour: 0 };
  }
  return { status: "pending" };
}

export function nodeAllocations(
  state: CampaignState,
  plan: MobilizationPlan,
): Array<{ nodeId: string; arrived: MobilizationStock; target: MobilizationStock }> {
  const tree = state.formations;
  if (!tree.nodes.some((node) => node.id === plan.nodeId)) {
    throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 引用未知编制节点 ${plan.nodeId}`, {
      missing: [`plans.${plan.planId}.nodeId`],
    });
  }
  const explicit = plan.nodes && plan.nodes.length > 0 ? plan.nodes : undefined;
  const scopeNodes = explicit ? explicit.map((item) => item.nodeId) : collectInventoryNodeIds(tree, plan.nodeId);
  const totals = resolvePlanTargetAndArrived(state, plan, scopeNodes, explicit);
  validatePlanValues(plan, totals.arrived, totals.target);
  if (explicit) {
    const entries = [...explicit].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    const allArrivedExplicit = entries.every((entry) => entry.arrived !== undefined);
    const allTargetExplicit = entries.every((entry) => entry.target !== undefined);
    const arrivedAllocations = allArrivedExplicit
      ? Object.fromEntries(entries.map((entry) => [entry.nodeId, cloneStock(entry.arrived!)]))
      : allocateStockToNodes(totals.arrived, scopeNodes, (nodeId) =>
          tree.nodes.find((node) => node.id === nodeId),
        );
    const targetAllocations = allTargetExplicit
      ? Object.fromEntries(entries.map((entry) => [entry.nodeId, cloneStock(entry.target!)]))
      : allocateStockToNodes(totals.target, scopeNodes, (nodeId) =>
          tree.nodes.find((node) => node.id === nodeId),
        );
    return entries.map((entry) => ({
      nodeId: entry.nodeId,
      arrived: arrivedAllocations[entry.nodeId] ?? emptyStock(),
      target: targetAllocations[entry.nodeId] ?? emptyStock(),
    }));
  }
  const arrivedAllocations = allocateStockToNodes(totals.arrived, scopeNodes, (nodeId) =>
    tree.nodes.find((node) => node.id === nodeId),
  );
  const targetAllocations = allocateStockToNodes(totals.target, scopeNodes, (nodeId) =>
    tree.nodes.find((node) => node.id === nodeId),
  );
  return scopeNodes
    .slice()
    .sort((a, b) => a.localeCompare(b))
    .map((nodeId) => ({
      nodeId,
      arrived: arrivedAllocations[nodeId] ?? emptyStock(),
      target: targetAllocations[nodeId] ?? emptyStock(),
    }));
}
