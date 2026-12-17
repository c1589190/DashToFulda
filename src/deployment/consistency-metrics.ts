import type { EquipmentCatalog } from "../formations/equipment.js";
import { summarizeNodeIds } from "../formations/summary.js";
import type { AggregateQuantity, FormationTree } from "../formations/model.js";
import { collectAggregateLoss } from "./accounting.js";
import type { DeploymentStateView, OperationalConsistencyIssue } from "./types.js";

export interface StrengthTotals {
  personnel: number;
  equipment: Record<string, number>;
  complete: boolean;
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

export function emptyTotals(): StrengthTotals {
  return { personnel: 0, equipment: {}, complete: true };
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

export function compareEquipment(
  expected: Record<string, number>,
  actual: Record<string, number>,
  issue: (item: string, expectedValue: number, actualValue: number) => void,
): void {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of [...keys].sort()) {
    const left = expected[key] ?? 0;
    const right = actual[key] ?? 0;
    if (left !== right) issue(key, left, right);
  }
}

export function nonzeroEquipment(equipment: Record<string, number>): Record<string, number> {
  const output: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) {
    if ((equipment[key] ?? 0) !== 0) output[key] = equipment[key]!;
  }
  return output;
}

export function computeStrength(
  tree: FormationTree,
  nodeIds: readonly string[],
  state: DeploymentStateView,
  deploymentId: string | undefined,
  catalog: EquipmentCatalog | undefined,
  entityId: string | undefined,
  issues: OperationalConsistencyIssue[],
): { totals: StrengthTotals; allEquipment: Record<string, number>; personnelComplete: boolean } {
  const raw = summarizeNodeIds(tree, nodeIds, catalog ? { catalog } : {});
  const agg = collectAggregateLoss(state, nodeIds, deploymentId, catalog);
  let personnel = raw.personnel.total;
  let personnelComplete = raw.personnel.complete;
  let complete = raw.personnel.complete;
  if (agg.personnel > 0) {
    if (!raw.personnel.complete) {
      issues.push({
        code: "UNALLOCATED_LOSS_UNVERIFIED",
        message: `部署/范围 ${deploymentId ?? "(未部署)"} 人员数量不完整，无法验证未分配聚合损失 ${agg.personnel}`,
        ...(entityId ? { entityId } : {}),
        item: "personnel",
      });
      complete = false;
      personnelComplete = false;
    }
    if (agg.personnel > raw.personnel.total) {
      issues.push({
        code: "NEGATIVE_BALANCE",
        message: `部署/范围 ${deploymentId ?? "(未部署)"} 未分配人员损失 ${agg.personnel} 超过直属库存 ${raw.personnel.total}`,
        ...(entityId ? { entityId } : {}),
        item: "personnel",
      });
    }
    personnel = Math.max(0, raw.personnel.total - agg.personnel);
  }
  const allEquipment: Record<string, number> = {};
  const keys = new Set([...Object.keys(raw.equipment), ...Object.keys(agg.equipment)]);
  for (const key of [...keys].sort()) {
    const quantity: AggregateQuantity | undefined = raw.equipment[key];
    const loss = agg.equipment[key] ?? 0;
    const baseTotal = quantity?.total ?? 0;
    if (loss > 0) {
      if (!quantity || !quantity.complete) {
        issues.push({
          code: "UNALLOCATED_LOSS_UNVERIFIED",
          message: `部署/范围 ${deploymentId ?? "(未部署)"} 装备 ${key} 数量不完整，无法验证未分配聚合损失 ${loss}`,
          ...(entityId ? { entityId } : {}),
          item: key,
        });
        complete = false;
      }
      if (loss > baseTotal) {
        issues.push({
          code: "NEGATIVE_BALANCE",
          message: `部署/范围 ${deploymentId ?? "(未部署)"} 装备 ${key} 未分配损失 ${loss} 超过直属库存 ${baseTotal}`,
          ...(entityId ? { entityId } : {}),
          item: key,
        });
      }
    }
    if (quantity && !quantity.complete) complete = false;
    allEquipment[key] = Math.max(0, baseTotal - loss);
  }
  return {
    totals: { personnel, equipment: nonzeroEquipment(allEquipment), complete },
    allEquipment,
    personnelComplete,
  };
}
