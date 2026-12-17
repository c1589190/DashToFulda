import { canonicalEquipmentKey, type EquipmentCatalog } from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import type { FormationNode } from "../formations/model.js";
import {
  effectiveDeploymentForNode,
  includedNodeIds,
} from "./deployments.js";
import {
  DeploymentError,
  type DeploymentDocument,
  type DeploymentEntity,
  type DeploymentStateView,
  type LossEffect,
  type LossRecord,
} from "./types.js";

export interface SplitLossConflict {
  deploymentId?: string;
  deploymentName?: string;
  nodeId: string;
  nodeName?: string;
  loss: LossEffect;
}

// 归建删除部署实体，但原聚合损失仍约束其编制子树。当前独立部署由外层校验负责。
export function historicalLossAnchors(state: DeploymentStateView, doc: DeploymentDocument): Set<string> {
  const anchors = new Set<string>();
  for (const record of state.lossLedger?.records ?? []) {
    if (record.allocation === 'aggregate') anchors.add(record.targetNodeId);
  }
  for (const entity of doc.entities) anchors.delete(entity.formationNodeId);
  return anchors;
}

export function emptyLossEffect(): LossEffect {
  return { personnel: 0, equipment: {}, records: [] };
}

export function canonicalEquipmentMap(
  equipment: Record<string, number>,
  catalog?: EquipmentCatalog,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) {
    const canonical = canonicalEquipmentKey(catalog, key);
    merged[canonical] = (merged[canonical] ?? 0) + (equipment[key] ?? 0);
  }
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(merged).sort()) sorted[key] = merged[key]!;
  return sorted;
}

export function addRecordToLossEffect(
  effect: LossEffect,
  record: LossRecord,
  catalog?: EquipmentCatalog,
): void {
  effect.personnel += record.personnel;
  for (const [key, count] of Object.entries(record.equipment ?? {})) {
    const canonical = canonicalEquipmentKey(catalog, key);
    effect.equipment[canonical] = (effect.equipment[canonical] ?? 0) + count;
  }
  effect.records.push(structuredClone(record));
}

/** 收集作用于节点集合/部署实体的聚合损失；每条记录只计一次，不重复扣减。 */
export function collectAggregateLoss(
  state: DeploymentStateView,
  nodeIds: readonly string[],
  deploymentId?: string,
  catalog?: EquipmentCatalog,
): LossEffect {
  const included = new Set(nodeIds);
  const effect = emptyLossEffect();
  for (const record of state.lossLedger?.records ?? []) {
    if (record.allocation !== "aggregate") continue;
    const matchesNode = included.has(record.targetNodeId);
    const matchesDeployment = deploymentId !== undefined && record.targetDeploymentId === deploymentId;
    if (!matchesNode && !matchesDeployment) continue;
    addRecordToLossEffect(effect, record, catalog);
  }
  for (const key of Object.keys(effect.equipment).sort()) {
    effect.equipment[key] = effect.equipment[key] ?? 0;
  }
  return effect;
}

function isStrictAncestor(
  nodes: Map<string, FormationNode>,
  ancestorId: string,
  nodeId: string,
): boolean {
  let cursor = nodes.get(nodeId)?.parent_id ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === ancestorId) return true;
    seen.add(cursor);
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  return false;
}

/** 查找拆分拟拆出节点时会破坏守恒/归属明确的未分配聚合损失。 */
export function findAmbiguousSplitLoss(
  state: DeploymentStateView,
  doc: DeploymentDocument,
  nodeId: string,
  catalog?: EquipmentCatalog,
): SplitLossConflict | null {
  const nodes = validateFormationTree(state.formations);
  const node = nodes.get(nodeId);
  if (!node) return null;
  const found = effectiveDeploymentForNode(state.formations, doc, nodeId);
  const parent: DeploymentEntity | undefined = found?.deployment;
  const parentIncluded = parent
    ? new Set(includedNodeIds(state.formations, doc, parent.id))
    : undefined;
  const loss = emptyLossEffect();
  let deploymentId = parent?.id;
  let deploymentName = parent?.name;
  for (const record of state.lossLedger?.records ?? []) {
    if (record.allocation !== "aggregate") continue;
    let ambiguous = false;
    if (parent && parentIncluded) {
      const appliesByNode = parentIncluded.has(record.targetNodeId);
      const appliesByDeployment = record.targetDeploymentId === parent.id;
      if (!appliesByNode && !appliesByDeployment) continue;
      // 归类到部署锚点或拆分节点的严格祖先时，拆出子树无法可靠分摊这笔损失；
      // 若损失已明确锚定在拟拆出节点自身/其内部，则随新部署实体带走，仍守恒。
      ambiguous = appliesByDeployment || isStrictAncestor(nodes, record.targetNodeId, nodeId);
    } else {
      if (!isStrictAncestor(nodes, record.targetNodeId, nodeId)) continue;
      ambiguous = true;
      deploymentId ??= record.targetDeploymentId;
    }
    if (!ambiguous) continue;
    if (!deploymentId) deploymentId = record.targetDeploymentId;
    addRecordToLossEffect(loss, record, catalog);
  }
  if (loss.records.length === 0) return null;
  return {
    ...(deploymentId ? { deploymentId } : {}),
    ...(deploymentName ? { deploymentName } : {}),
    nodeId,
    ...(node.name ? { nodeName: node.name } : {}),
    loss,
  };
}

function formatEquipmentLoss(equipment: Record<string, number>): string {
  const entries = Object.entries(equipment)
    .filter(([, count]) => count > 0)
    .sort(([left], [right]) => left.localeCompare(right));
  if (entries.length === 0) return "无";
  return entries.map(([key, count]) => `${key}×${count}`).join("、");
}

/** 聚合损失未分配且拆分会产生歧义时拒绝拆分，保证不凭空增兵、不静默消除损失。 */
export function assertSplitConservesLoss(
  state: DeploymentStateView,
  doc: DeploymentDocument,
  nodeId: string,
  catalog?: EquipmentCatalog,
): void {
  const conflict = findAmbiguousSplitLoss(state, doc, nodeId, catalog);
  if (!conflict) return;
  const entityLabel = conflict.deploymentId
    ? `${conflict.deploymentId}${conflict.deploymentName ? `（${conflict.deploymentName}）` : ""}`
    : "未归属部署";
  const nodeLabel = `${conflict.nodeId}${conflict.nodeName ? `（${conflict.nodeName}）` : ""}`;
  const equipmentText = formatEquipmentLoss(conflict.loss.equipment);
  const message =
    `部署 ${entityLabel} 存在未分配聚合损失：人员损失 ${conflict.loss.personnel}，` +
    `装备损失 ${equipmentText}；无法安全拆分编制节点 ${nodeLabel}：` +
    "聚合损失尚未分配到具体下属节点，拆分可能导致兵力凭空增加或损失重复扣除";
  throw new DeploymentError("UNRESOLVED_AGGREGATE_LOSS", message, conflict.deploymentId, {
    details: {
      ...(conflict.deploymentId ? { deploymentId: conflict.deploymentId } : {}),
      ...(conflict.deploymentName ? { deploymentName: conflict.deploymentName } : {}),
      nodeId: conflict.nodeId,
      ...(conflict.nodeName ? { nodeName: conflict.nodeName } : {}),
      unallocatedLoss: {
        personnel: conflict.loss.personnel,
        equipment: Object.fromEntries(
          Object.entries(conflict.loss.equipment).filter(([, count]) => count > 0),
        ),
      },
    },
  });
}
