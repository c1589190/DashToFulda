import {
  canonicalEquipmentKey,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import type {
  AggregateQuantity,
  FormationNode,
  FormationTree,
} from "../formations/model.js";
import { effectiveDeploymentForNode } from "./deployments.js";
import type {
  DeploymentDocument,
  DeploymentEntity,
  DeploymentStateView,
  StrengthSummary,
} from "./types.js";
import { DeploymentError } from "./types.js";
import { currentOperationalStrength, deploymentStrength } from "./strength.js";
import { canonicalEquipmentMap, historicalLossAnchors } from "./accounting.js";

export interface NormalizedLossAmounts {
  personnel: number;
  equipment: Record<string, number>;
}

export interface DirectQuantityDeduction {
  key: string;
  amount: number;
}

export interface DirectLossPlan {
  nodeId: string;
  node: FormationNode;
  personnel: number;
  deductions: DirectQuantityDeduction[];
}

/** 校验并合并别名装备键；所有字段先完成校验，不在此阶段修改状态。 */
export function normalizeLossAmounts(
  request: { personnel?: number; equipment?: Record<string, number> },
  catalog?: EquipmentCatalog,
): NormalizedLossAmounts {
  const personnel = request.personnel ?? 0;
  if (!Number.isInteger(personnel) || personnel < 0) {
    throw new DeploymentError("INVALID_LOSS", "人员损失必须是非负整数");
  }
  const rawEquipment: Record<string, number> = {};
  for (const [key, count] of Object.entries(request.equipment ?? {})) {
    if (!key.trim()) throw new DeploymentError("INVALID_LOSS", "装备损失键不能为空");
    if (!Number.isInteger(count) || count < 0) {
      throw new DeploymentError("INVALID_LOSS", `装备 ${key} 损失必须是非负整数`);
    }
    rawEquipment[key] = count;
  }
  return {
    personnel,
    equipment: canonicalEquipmentMap(rawEquipment, catalog),
  };
}

function equipmentKeysForCanonical(
  node: FormationNode,
  canonical: string,
  catalog?: EquipmentCatalog,
): string[] {
  return Object.keys(node.direct.equipment ?? {})
    .filter((key) => key === canonical || canonicalEquipmentKey(catalog, key) === canonical)
    .sort();
}

function directNodePlan(
  tree: FormationTree,
  nodeId: string,
  amounts: NormalizedLossAmounts,
  catalog?: EquipmentCatalog,
): DirectLossPlan {
  const nodes = validateFormationTree(tree);
  const node = nodes.get(nodeId);
  if (!node) {
    throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  }
  if (amounts.personnel > 0) {
    const quantity = node.direct.personnel;
    if (quantity.status !== "known" && quantity.status !== "estimated") {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 人数为未知或歧义，不能直接扣损`);
    }
    if (amounts.personnel > (quantity.value ?? 0)) {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 人员损失超过现有余额`);
    }
  }
  const deductions: DirectQuantityDeduction[] = [];
  for (const [canonical, count] of Object.entries(amounts.equipment)) {
    if (count === 0) continue;
    const keys = equipmentKeysForCanonical(node, canonical, catalog);
    if (keys.length === 0) {
      throw new DeploymentError(
        "LOSS_EXCEEDS_AVAILABLE",
        `节点 ${nodeId} 没有装备 ${canonical} 可供扣减`,
      );
    }
    let available = 0;
    for (const key of keys) {
      const quantity = node.direct.equipment?.[key];
      if (!quantity || (quantity.status !== "known" && quantity.status !== "estimated")) {
        throw new DeploymentError(
          "LOSS_EXCEEDS_AVAILABLE",
          `节点 ${nodeId} 装备 ${canonical} 数量未知或歧义，不能直接扣损`,
        );
      }
      available += quantity.value ?? 0;
    }
    if (count > available) {
      throw new DeploymentError(
        "LOSS_EXCEEDS_AVAILABLE",
        `节点 ${nodeId} 装备 ${canonical} 损失超过直属余额`,
      );
    }
    let remaining = count;
    for (const key of keys) {
      if (remaining <= 0) break;
      const quantity = node.direct.equipment![key]!;
      const take = Math.min(remaining, quantity.value ?? 0);
      if (take > 0) {
        deductions.push({ key, amount: take });
        remaining -= take;
      }
    }
  }
  return { nodeId, node, personnel: amounts.personnel, deductions };
}

function checkQuantityAvailable(
  quantity: AggregateQuantity | undefined,
  requested: number,
  label: string,
  scopeId: string,
): void {
  if (requested <= 0) return;
  if (!quantity) {
    throw new DeploymentError(
      "LOSS_EXCEEDS_AVAILABLE",
      `部署或编制范围 ${scopeId} 没有 ${label} 可用余额`,
    );
  }
  if (!quantity.complete) {
    throw new DeploymentError(
      "LOSS_EXCEEDS_AVAILABLE",
      `部署或编制范围 ${scopeId} 的 ${label} 数量存在未知或歧义，无法确认实际可用余额`,
    );
  }
  if (requested > quantity.total) {
    throw new DeploymentError(
      "LOSS_EXCEEDS_AVAILABLE",
      `部署或编制范围 ${scopeId} 的 ${label} 损失超过实际可用余额（可用 ${quantity.total}）`,
    );
  }
}

function findSummaryEquipment(
  summary: StrengthSummary,
  canonical: string,
  catalog?: EquipmentCatalog,
): AggregateQuantity | undefined {
  const direct = summary.equipment[canonical];
  if (direct) return direct;
  for (const key of Object.keys(summary.equipment)) {
    if (canonicalEquipmentKey(catalog, key) === canonical) return summary.equipment[key];
  }
  return undefined;
}

function checkOperationalScope(
  summary: StrengthSummary,
  scopeId: string,
  amounts: NormalizedLossAmounts,
  catalog?: EquipmentCatalog,
): void {
  checkQuantityAvailable(summary.personnel, amounts.personnel, "人员", scopeId);
  for (const [canonical, count] of Object.entries(amounts.equipment)) {
    if (count <= 0) continue;
    checkQuantityAvailable(
      findSummaryEquipment(summary, canonical, catalog),
      count,
      `装备 ${canonical}`,
      scopeId,
    );
  }
}

/** 校验直属损失：节点直属库存 + 所属部署/范围实际可用余额均须一次性满足。 */
export function validateDirectLoss(
  state: DeploymentStateView,
  doc: DeploymentDocument,
  nodeId: string,
  amounts: NormalizedLossAmounts,
  catalog?: EquipmentCatalog,
): DirectLossPlan {
  const plan = directNodePlan(state.formations, nodeId, amounts, catalog);
  const effective = effectiveDeploymentForNode(state.formations, doc, nodeId);
  if (effective) {
    const summary = deploymentStrength(state, effective.deployment.id, {
      ...(catalog ? { catalog } : {}),
    });
    checkOperationalScope(summary, effective.deployment.id, amounts, catalog);
  } else {
    const summary = currentOperationalStrength(state, nodeId, {
      ...(catalog ? { catalog } : {}),
    });
    checkOperationalScope(summary, `编制节点 ${nodeId}`, amounts, catalog);
  }
  const anchors = historicalLossAnchors(state, doc);
  if (anchors.size) {
    const nodes = validateFormationTree(state.formations);
    // 独立部署以下的扣损不会消耗其上级当前可用库存。
    const boundary = effective?.deployment.formationNodeId;
    let cursor: string | null | undefined = nodeId;
    while (cursor && cursor !== boundary) {
      if (anchors.has(cursor)) {
        const balance = currentOperationalStrength(state, cursor, catalog ? { catalog } : {});
        checkOperationalScope(balance, cursor, amounts, catalog);
      }
      cursor = nodes.get(cursor)?.parent_id;
    }
  }
  return plan;
}

export function applyDirectLossPlan(plan: DirectLossPlan): void {
  if (plan.personnel > 0) {
    const quantity = plan.node.direct.personnel;
    quantity.value = (quantity.value ?? 0) - plan.personnel;
  }
  for (const deduction of plan.deductions) {
    const quantity = plan.node.direct.equipment?.[deduction.key];
    if (!quantity) {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${plan.nodeId} 缺少可扣减装备 ${deduction.key}`);
    }
    quantity.value = (quantity.value ?? 0) - deduction.amount;
  }
}

/** 校验部署级聚合损失：合并别名后逐项核对部署当前实际余额，全部通过才允许记账。 */
export function validateAggregateLoss(
  state: DeploymentStateView,
  entity: DeploymentEntity,
  amounts: NormalizedLossAmounts,
  catalog?: EquipmentCatalog,
): void {
  const summary = deploymentStrength(state, entity.id, {
    ...(catalog ? { catalog } : {}),
  });
  checkOperationalScope(summary, entity.id, amounts, catalog);
}
