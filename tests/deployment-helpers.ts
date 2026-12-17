import assert from "node:assert/strict";
import {
  DeploymentError,
  getDeploymentStrength,
  getPermanentFormationStrength,
  listIndependentDeployments,
  type DeploymentStateView,
} from "../src/deployment/index.js";
import type { EquipmentCatalog } from "../src/formations/equipment.js";
import type { FormationTree } from "../src/formations/model.js";

export interface Totals {
  personnel: number;
  equipment: Record<string, number>;
}

function addEquipment(target: Record<string, number>, source: Record<string, number>): void {
  for (const [key, value] of Object.entries(source)) {
    if (value === 0) continue;
    target[key] = (target[key] ?? 0) + value;
  }
}

function sortedEquipment(equipment: Record<string, number>): Record<string, number> {
  const output: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) {
    if (equipment[key] !== 0) output[key] = equipment[key]!;
  }
  return output;
}

export function deployedTotals(
  state: DeploymentStateView,
  options: { catalog?: EquipmentCatalog } = {},
): Totals {
  const totals: Totals = { personnel: 0, equipment: {} };
  for (const entity of listIndependentDeployments(state)) {
    const summary = getDeploymentStrength(state, entity.id, options);
    totals.personnel += summary.personnel.total;
    for (const [key, quantity] of Object.entries(summary.equipment)) {
      if (quantity.total !== 0) {
        totals.equipment[key] = (totals.equipment[key] ?? 0) + quantity.total;
      }
    }
  }
  return { personnel: totals.personnel, equipment: sortedEquipment(totals.equipment) };
}

export function permanentTotals(
  state: DeploymentStateView & { formations: FormationTree },
  nodeId: string,
  options: { catalog?: EquipmentCatalog } = {},
): Totals {
  const summary = getPermanentFormationStrength(state, nodeId, options);
  const equipment: Record<string, number> = {};
  for (const [key, quantity] of Object.entries(summary.equipment)) {
    if (quantity.total !== 0) equipment[key] = quantity.total;
  }
  return { personnel: summary.personnel.total, equipment: sortedEquipment(equipment) };
}

export function ledgerTotals(state: DeploymentStateView): Totals {
  const totals: Totals = { personnel: 0, equipment: {} };
  for (const record of state.lossLedger?.records ?? []) {
    totals.personnel += record.personnel;
    addEquipment(totals.equipment, record.equipment ?? {});
  }
  return { personnel: totals.personnel, equipment: sortedEquipment(totals.equipment) };
}

export function unitsTotals(state: DeploymentStateView): Totals {
  const totals: Totals = { personnel: 0, equipment: {} };
  for (const unit of Object.values(state.units ?? {})) {
    totals.personnel += unit.personnel;
    addEquipment(totals.equipment, unit.equipment);
  }
  return { personnel: totals.personnel, equipment: sortedEquipment(totals.equipment) };
}

export function expectDeploymentError(
  operation: () => unknown,
  code: DeploymentError["code"],
): DeploymentError {
  try {
    operation();
  } catch (error) {
    assert.ok(error instanceof DeploymentError, `应抛出 DeploymentError，实际为 ${String(error)}`);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`预期抛出 DeploymentError(${code})`);
}

export function snapshot(state: unknown): string {
  return JSON.stringify(state);
}
