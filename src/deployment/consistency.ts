import { historicalLossAnchors } from './accounting.js';
import type { EquipmentCatalog } from "../formations/equipment.js";
import { validateFormationTree, withFormationIndex } from "../formations/validate.js";
import type { FormationNode } from "../formations/model.js";
import {
  ensureDeploymentDocument,
  includedNodeIds,
  includedNodeIdsForSubtree,
} from "./deployments.js";
import {
  cumulativeLossesForDeployment,
  deploymentStrength,
  equipmentTotals,
  permanentFormationStrength,
} from "./strength.js";
import { validateDeployments, validateLossLedger } from "./validate.js";
import {
  DeploymentError,
  type DeploymentStateView,
  type OperationalConsistencyIssue,
} from "./types.js";
import {
  compareEquipment,
  computeStrength,
  emptyTotals,
  nonzeroEquipment,
  type StrengthTotals,
} from "./consistency-metrics.js";
import {
  validateAggregateRecordOwnership,
  validateCommandState,
} from "./consistency-checks.js";

export type { StrengthTotals } from "./consistency-metrics.js";

export interface OperationalConsistencyOptions {
  catalog?: EquipmentCatalog;
}

export interface OperationalConsistencyReport {
  ok: boolean;
  issues: OperationalConsistencyIssue[];
  entityIds: string[];
  includedNodeIds: string[];
  unassignedNodeIds: string[];
  deployedStrength: StrengthTotals;
  unassignedStrength: StrengthTotals;
  totalStrength: StrengthTotals;
  permanentStrength: StrengthTotals;
}

function emptyReport(issues: OperationalConsistencyIssue[]): OperationalConsistencyReport {
  return {
    ok: issues.length === 0,
    issues,
    entityIds: [],
    includedNodeIds: [],
    unassignedNodeIds: [],
    deployedStrength: emptyTotals(),
    unassignedStrength: emptyTotals(),
    totalStrength: emptyTotals(),
    permanentStrength: emptyTotals(),
  };
}

export function checkOperationalConsistency(
  state: DeploymentStateView,
  options: OperationalConsistencyOptions = {},
): OperationalConsistencyReport {
  const issues: OperationalConsistencyIssue[] = [];
  let nodes: Map<string, FormationNode>;
  try {
    nodes = validateFormationTree(state.formations);
  } catch (error) {
    issues.push({
      code: error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : "INVALID_FORMATION",
      message: error instanceof Error ? error.message : "编制树无效",
    });
    return emptyReport(issues);
  }
  return withFormationIndex(state.formations, () => checkDeployments(state, options, nodes, issues));
}

function checkDeployments(state: DeploymentStateView, options: OperationalConsistencyOptions,
  nodes: Map<string, FormationNode>, issues: OperationalConsistencyIssue[]): OperationalConsistencyReport {
  const doc = ensureDeploymentDocument(state);
  try {
    validateDeployments(state.formations, doc);
  } catch (error) {
    issues.push({
      code: error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : "INVALID_DEPLOYMENT",
      message: error instanceof Error ? error.message : "部署文档无效",
    });
    return emptyReport(issues);
  }
  let ledgerValid = true;
  try {
    validateLossLedger(state.formations, state.lossLedger);
  } catch (error) {
    ledgerValid = false;
    issues.push({
      code: error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : "INVALID_LOSS",
      message: error instanceof Error ? error.message : "损失账无效",
    });
  }
  validateCommandState(nodes, state, issues);
  const entityIds = doc.entities.map((entity) => entity.id);
  const includedById = new Map<string, Set<string>>();
  const includedAll: string[] = [];
  const owners = new Map<string, string>();
  for (const entity of doc.entities) {
    const ids = includedNodeIds(state.formations, doc, entity.id);
    includedById.set(entity.id, new Set(ids));
    for (const id of ids) {
      includedAll.push(id);
      const existing = owners.get(id);
      if (existing && existing !== entity.id) {
        issues.push({
          code: "NODE_MULTIPLE_DEPLOYMENTS",
          message: `编制节点 ${id} 同时被部署实体 ${existing} 与 ${entity.id} 占有`,
          nodeId: id,
        });
      } else {
        owners.set(id, entity.id);
      }
    }
  }
  if (ledgerValid) {
    validateAggregateRecordOwnership(doc.entities, includedById, state.lossLedger?.records ?? [], issues);
    // 仅检查局部余额，不能将这些子树再次加进全军总量。
    for (const nodeId of historicalLossAnchors(state, doc)) {
      const ids = includedNodeIdsForSubtree(state.formations, doc, nodeId);
      const local: OperationalConsistencyIssue[] = [];
      computeStrength(state.formations, ids, state, undefined, options.catalog, owners.get(nodeId), local);
      for (const issue of local) issues.push({ ...issue, nodeId, message: `编制 ${nodeId} · ${issue.message}` });
    }
  }
  const unassignedIds = state.formations.nodes.map((node) => node.id).filter((id) => !owners.has(id));
  const authoritative = state.deployments !== undefined || state.lossLedger !== undefined;
  const deployed = emptyTotals();
  const deployedEquipment: Record<string, number> = {};
  for (const entity of doc.entities) {
    const ids = includedNodeIds(state.formations, doc, entity.id);
    if (!authoritative) {
      const summary = deploymentStrength(state, entity.id, options);
      deployed.personnel += summary.personnel.total;
      for (const [key, value] of Object.entries(equipmentTotals(summary))) {
        deployedEquipment[key] = (deployedEquipment[key] ?? 0) + value;
      }
      deployed.complete = deployed.complete && summary.complete;
      continue;
    }
    const computed = computeStrength(
      state.formations,
      ids,
      state,
      entity.id,
      options.catalog,
      entity.id,
      issues,
    );
    deployed.personnel += computed.totals.personnel;
    deployed.complete = deployed.complete && computed.totals.complete;
    for (const [key, value] of Object.entries(computed.totals.equipment)) {
      deployedEquipment[key] = (deployedEquipment[key] ?? 0) + value;
    }
    if (ledgerValid) {
      const summary = deploymentStrength(state, entity.id, options);
      if (
        summary.personnel.total !== computed.totals.personnel ||
        summary.personnel.complete !== computed.personnelComplete ||
        summary.complete !== computed.totals.complete
      ) {
        issues.push({
          code: "STRENGTH_MISMATCH",
          message: `部署 ${entity.id} 当前作战兵力与直属数量/聚合损失不一致`,
          entityId: entity.id,
        });
      }
      compareEquipment(computed.allEquipment, equipmentTotals(summary), (item, left, right) => {
        issues.push({
          code: "STRENGTH_MISMATCH",
          message: `部署 ${entity.id} 装备 ${item} 当前余额不一致（应为 ${left}，实际 ${right}）`,
          entityId: entity.id,
          item,
        });
      });
      const unit = state.units?.[entity.id];
      if (state.units && !unit) {
        issues.push({
          code: "MISSING_UNIT_PROJECTION",
          message: `兼容投影 state.units 缺少部署实体 ${entity.id}`,
          entityId: entity.id,
        });
      } else if (unit && state.units) {
        if (unit.personnel !== computed.totals.personnel) {
          issues.push({
            code: "PROJECTION_MISMATCH",
            message: `部署 ${entity.id} 兼容投影人员 ${unit.personnel} 与权威余额 ${computed.totals.personnel} 不一致`,
            entityId: entity.id,
            item: "personnel",
          });
        }
        compareEquipment(computed.totals.equipment, unit.equipment, (item, left, right) => {
          issues.push({
            code: "PROJECTION_MISMATCH",
            message: `部署 ${entity.id} 兼容投影装备 ${item} 不一致（应为 ${left}，实际 ${right}）`,
            entityId: entity.id,
            item,
          });
        });
        const losses = cumulativeLossesForDeployment(state, entity.id, ids);
        if (unit.losses?.personnel !== losses.personnel) {
          issues.push({
            code: "PROJECTION_MISMATCH",
            message: `部署 ${entity.id} 兼容投影累计损失与损失账不一致`,
            entityId: entity.id,
            item: "personnel",
          });
        }
        compareEquipment(losses.equipment, unit.losses?.equipment ?? {}, (item, left, right) => {
          issues.push({
            code: "PROJECTION_MISMATCH",
            message: `部署 ${entity.id} 兼容投影装备损失 ${item} 与损失账不一致（应为 ${left}，实际 ${right}）`,
            entityId: entity.id,
            item,
          });
        });
      }
    }
  }
  deployed.equipment = nonzeroEquipment(deployedEquipment);
  if (authoritative && state.units) {
    for (const id of Object.keys(state.units)) {
      if (!entityIds.includes(id)) {
        issues.push({
          code: "STALE_UNIT_PROJECTION",
          message: `兼容投影 state.units 含未知部署实体：${id}`,
          entityId: id,
        });
      }
    }
  }
  const unassigned = authoritative
    ? computeStrength(
        state.formations,
        unassignedIds,
        state,
        undefined,
        options.catalog,
        undefined,
        issues,
      ).totals
    : emptyTotals();
  const equipment: Record<string, number> = {};
  for (const [key, value] of Object.entries(deployed.equipment)) equipment[key] = value;
  for (const [key, value] of Object.entries(unassigned.equipment)) {
    equipment[key] = (equipment[key] ?? 0) + value;
  }
  const permanent = permanentFormationStrength(state, state.formations.root_id, options);
  const report: OperationalConsistencyReport = {
    ok: issues.length === 0,
    issues,
    entityIds,
    includedNodeIds: includedAll,
    unassignedNodeIds: unassignedIds,
    deployedStrength: deployed,
    unassignedStrength: unassigned,
    totalStrength: {
      personnel: deployed.personnel + unassigned.personnel,
      equipment: nonzeroEquipment(equipment),
      complete: deployed.complete && unassigned.complete,
    },
    permanentStrength: {
      personnel: permanent.personnel.total,
      equipment: equipmentTotals(permanent),
      complete: permanent.complete,
    },
  };
  return report;
}

/** 校验战役兵力状态一致性；发现任何不一致时抛出 INCONSISTENT_OPERATIONAL_STATE。 */
export function validateOperationalConsistency(
  state: DeploymentStateView,
  options: OperationalConsistencyOptions = {},
): OperationalConsistencyReport {
  const report = checkOperationalConsistency(state, options);
  if (!report.ok) {
    const first = report.issues[0]!;
    throw new DeploymentError(
      "INCONSISTENT_OPERATIONAL_STATE",
      `战役兵力状态不一致（${report.issues.length} 项）：[${first.code}] ${first.message}`,
      first.entityId,
      { details: { issues: report.issues }, issues: report.issues },
    );
  }
  return report;
}
