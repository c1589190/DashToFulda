import type { EquipmentCatalog } from "../formations/equipment.js";
import { canonicalEquipmentKey } from "../formations/equipment.js";
import {
  summarizeNode,
  summarizeNodeIds,
} from "../formations/summary.js";
import type { AggregateQuantity, NodeSummary } from "../formations/model.js";
import {
  DeploymentError,
  type DeploymentStateView,
  type LossEffect,
  type LossRecord,
  type StrengthSummary,
} from "./types.js";
import {
  effectiveDeploymentForNode,
  ensureDeploymentDocument,
  findDeploymentEntity,
  includedNodeIds,
} from "./deployments.js";
import { validateDeployments } from "./validate.js";

export interface StrengthOptions {
  catalog?: EquipmentCatalog;
}

function emptyLossEffect(): LossEffect {
  return { personnel: 0, equipment: {}, records: [] };
}

function aggregateLossForNodes(
  state: DeploymentStateView,
  nodeIds: readonly string[],
  deploymentId?: string,
): LossEffect {
  const included = new Set(nodeIds);
  const effect = emptyLossEffect();
  for (const record of state.lossLedger?.records ?? []) {
    if (record.allocation !== "aggregate") continue;
    const matchesNode = included.has(record.targetNodeId);
    const matchesDeployment = deploymentId !== undefined && record.targetDeploymentId === deploymentId;
    if (!matchesNode && !matchesDeployment) continue;
    effect.personnel += record.personnel;
    for (const [key, count] of Object.entries(record.equipment ?? {})) {
      effect.equipment[key] = (effect.equipment[key] ?? 0) + count;
    }
    effect.records.push(structuredClone(record));
  }
  return effect;
}

function applyLossToAggregate(aggregate: AggregateQuantity, loss: number): void {
  if (loss <= 0) return;
  const nextTotal = Math.max(0, aggregate.total - loss);
  if (aggregate.knownValue >= loss) {
    aggregate.knownValue -= loss;
  } else {
    const remaining = loss - aggregate.knownValue;
    aggregate.knownValue = 0;
    aggregate.estimatedValue = Math.max(0, aggregate.estimatedValue - remaining);
  }
  aggregate.total = nextTotal;
}

/** 对一个节点集合按直属数量汇总，并扣除作用在集合内的部署级聚合损失。 */
export function summarizeNodeSet(
  state: DeploymentStateView,
  nodeIds: readonly string[],
  options: StrengthOptions & { deploymentId?: string; subtractAggregate?: boolean } = {},
): StrengthSummary {
  const summary: NodeSummary = summarizeNodeIds(state.formations, nodeIds, options);
  const unallocatedLoss =
    options.subtractAggregate === false ? emptyLossEffect() : aggregateLossForNodes(state, nodeIds, options.deploymentId);
  if (unallocatedLoss.personnel > 0) {
    applyLossToAggregate(summary.personnel, unallocatedLoss.personnel);
  }
  const summaryEquipment: StrengthSummary["equipment"] = {};
  for (const [key, aggregate] of Object.entries(summary.equipment)) {
    const cloned = structuredClone(aggregate);
    const rawLoss = unallocatedLoss.equipment[key] ?? 0;
    if (rawLoss > 0) applyLossToAggregate(cloned, rawLoss);
    summaryEquipment[key] = cloned;
  }
  for (const [key, loss] of Object.entries(unallocatedLoss.equipment)) {
    if (summaryEquipment[key]) continue;
    const canonical = canonicalEquipmentKey(options.catalog, key);
    const fallback: AggregateQuantity = {
      total: 0,
      complete: true,
      knownValue: 0,
      estimatedValue: 0,
      hasUnknown: false,
      hasAmbiguous: false,
      missing: [],
    };
    applyLossToAggregate(fallback, loss);
    summaryEquipment[canonical] = fallback;
  }
  const complete =
    summary.personnel.complete && Object.values(summaryEquipment).every((item) => item.complete);
  return {
    personnel: summary.personnel,
    equipment: summaryEquipment,
    complete,
    includedNodeIds: summary.includedNodeIds,
    unallocatedLoss,
    ...(summary.direct ? { direct: summary.direct } : {}),
  };
}

function legacyStrengthOverride(
  state: DeploymentStateView,
  entityId: string,
  nodeId: string,
  fallback: StrengthSummary,
): StrengthSummary {
  if (state.deployments || state.lossLedger) return fallback;
  const unit = state.units?.[entityId];
  if (!unit) return fallback;
  const personnel: AggregateQuantity = {
    ...fallback.personnel,
    total: unit.personnel,
    knownValue: unit.personnel,
    estimatedValue: 0,
    hasUnknown: false,
    hasAmbiguous: false,
    complete: true,
    missing: [],
  };
  const equipment: StrengthSummary["equipment"] = {};
  const keys = new Set([...Object.keys(fallback.equipment), ...Object.keys(unit.equipment)]);
  for (const key of [...keys].sort()) {
    const existing = fallback.equipment[key];
    equipment[key] = {
      total: unit.equipment[key] ?? 0,
      knownValue: unit.equipment[key] ?? 0,
      estimatedValue: 0,
      hasUnknown: false,
      hasAmbiguous: false,
      complete: existing?.complete ?? true,
      missing: existing?.missing ?? [],
    };
  }
  void nodeId;
  return { ...fallback, personnel, equipment, complete: true };
}

/** 部署实体当前作战兵力：包含节点集合减去聚合损失，排除更下层独立部署。 */
export function deploymentStrength(
  state: DeploymentStateView,
  deploymentIdOrNodeId: string,
  options: StrengthOptions & { logger?: import("../logging/logger.js").Logger } = {},
): StrengthSummary & { deploymentId: string } {
  const doc = ensureDeploymentDocument(state);
  validateDeployments(state.formations, doc, options.logger);
  const entity = findDeploymentEntity(doc, deploymentIdOrNodeId);
  if (!entity) {
    throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${deploymentIdOrNodeId}`, deploymentIdOrNodeId);
  }
  const nodeIds = includedNodeIds(state.formations, doc, entity.id);
  const summary = summarizeNodeSet(state, nodeIds, {
    ...(options.catalog ? { catalog: options.catalog } : {}),
    deploymentId: entity.id,
  });
  return {
    ...legacyStrengthOverride(state, entity.id, entity.formationNodeId, summary),
    deploymentId: entity.id,
  };
}

export function directStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: StrengthOptions = {},
): StrengthSummary {
  if (!state.formations.nodes.some((node) => node.id === nodeId)) {
    throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  }
  return summarizeNodeSet(state, [nodeId], { ...options, subtractAggregate: false });
}

/** 永久建制汇总：包含全部永久下级，不扣部署级聚合损失（直接损失已反映在直属数量）。 */
export function permanentFormationStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: StrengthOptions = {},
): StrengthSummary {
  const summary = summarizeNode(state.formations, nodeId, options);
  return {
    personnel: summary.personnel,
    equipment: summary.equipment,
    complete:
      summary.personnel.complete && Object.values(summary.equipment).every((item) => item.complete),
    includedNodeIds: summary.includedNodeIds,
    unallocatedLoss: emptyLossEffect(),
    ...(summary.direct ? { direct: summary.direct } : {}),
  };
}

/** 当前作战兵力：优先按锚定部署实体去重，否则按永久子树，扣除聚合损失。 */
export function currentOperationalStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: StrengthOptions = {},
): StrengthSummary {
  const doc = ensureDeploymentDocument(state);
  const anchor = doc.entities.find((entity) => entity.formationNodeId === nodeId);
  if (anchor) {
    const { deploymentId: _ignored, ...summary } = deploymentStrength(state, anchor.id, options);
    return summary;
  }
  const summary = summarizeNode(state.formations, nodeId, options);
  const unallocatedLoss = aggregateLossForNodes(state, summary.includedNodeIds);
  if (unallocatedLoss.personnel > 0) applyLossToAggregate(summary.personnel, unallocatedLoss.personnel);
  for (const [key, loss] of Object.entries(unallocatedLoss.equipment)) {
    const aggregate = summary.equipment[key];
    if (aggregate) applyLossToAggregate(aggregate, loss);
  }
  return {
    personnel: summary.personnel,
    equipment: summary.equipment,
    complete: summary.personnel.complete && Object.values(summary.equipment).every((item) => item.complete),
    includedNodeIds: summary.includedNodeIds,
    unallocatedLoss,
    ...(summary.direct ? { direct: summary.direct } : {}),
  };
}

export function equipmentTotals(summary: { equipment: Record<string, AggregateQuantity> }): Record<string, number> {
  const output: Record<string, number> = {};
  for (const key of Object.keys(summary.equipment).sort()) {
    const value = summary.equipment[key]?.total ?? 0;
    if (value !== 0) output[key] = value;
  }
  return output;
}

export function cumulativeLossesForDeployment(
  state: DeploymentStateView,
  deploymentId: string,
  nodeIds?: readonly string[],
): { personnel: number; equipment: Record<string, number> } {
  const included = new Set(nodeIds ?? []);
  const personnel: number = 0;
  const equipment: Record<string, number> = {};
  let totalPersonnel = personnel;
  for (const record of state.lossLedger?.records ?? []) {
    const allocationMatch =
      record.allocation === "aggregate"
        ? included.has(record.targetNodeId) || record.targetDeploymentId === deploymentId
        : included.has(record.targetNodeId);
    if (!allocationMatch) continue;
    totalPersonnel += record.personnel;
    for (const [key, count] of Object.entries(record.equipment ?? {})) {
      equipment[key] = (equipment[key] ?? 0) + count;
    }
  }
  return { personnel: totalPersonnel, equipment };
}

export function effectiveLocationForNode(
  state: DeploymentStateView,
  nodeId: string,
): { deploymentId: string; location: import("../model/types.js").GeoPoint; inherited: boolean } | null {
  const doc = ensureDeploymentDocument(state);
  const found = effectiveDeploymentForNode(state.formations, doc, nodeId);
  if (!found) return null;
  return {
    deploymentId: found.deployment.id,
    location: { ...found.deployment.location },
    inherited: found.inherited,
  };
}

export type { LossRecord };
