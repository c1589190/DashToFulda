import { withFormationIndex } from '../formations/validate.js';
import type { FormationTree } from "../formations/model.js";
import {
  ensureDeploymentDocument,
  includedNodeIds,
} from "./deployments.js";
import {
  cumulativeLossesForDeployment,
  deploymentStrength,
  equipmentTotals,
} from "./strength.js";
import { validateDeployments } from "./validate.js";
import type {
  DeploymentStateView,
  LegacyUnitLike,
  UnitSymbolLike,
} from "./types.js";
import type { Logger } from "../logging/logger.js";

export interface ProjectionOptions {
  catalog?: import("../formations/equipment.js").EquipmentCatalog;
  logger?: Logger;
}

function unitSymbolForNode(tree: FormationTree, nodeId: string): UnitSymbolLike | undefined {
  const node = tree.nodes.find((item) => item.id === nodeId);
  if (!node) return undefined;
  // NATO APP-6 / Cold-War generic branch pictograms. Keep the branch code on the
  // projection (rather than collapsing every supporting arm to an empty box).
  const supportedArms = new Set([
    'armor','mechanized','mechanizedInfantry','cavalry','armoredRecon','infantry',
    'headquarters','artillery','engineer','airDefense','air','airborne','airAssault',
    'recon','reconnaissance','missile','support','signal','communications','transport',
    'transportation','logistics','supply','medical','maintenance','chemical','antiTank',
    'borderGuard','naval','mountain','lightInfantry','lightArmor','motorized',
  ]);
  const echelonMap: Record<string, string> = {
    armyGroup: "armyGroup",
    army: "army",
    corps: "corps",
    division: "division",
    brigade: "brigade",
    regiment: "regiment",
    battalion: "battalion",
  };
  if (!node.echelon || !echelonMap[node.echelon]) return undefined;
  const raw = (node.branch ?? node.type ?? "").trim();
  const canonical: Record<string,string> = {
    mechanizedInfantry: 'mechanized', armoredRecon: 'cavalry', reconnaissance: 'recon',
    communications: 'signal', transportation: 'transport', supply: 'logistics',
    motorized:'infantry', lightInfantry:'infantry', lightArmor:'armor',
  };
  const arm = supportedArms.has(raw) ? (canonical[raw] ?? raw) : undefined;
  if (!arm) return undefined;
  return {
    arm: arm as UnitSymbolLike["arm"] as string,
    echelon: echelonMap[node.echelon]! as UnitSymbolLike["echelon"] as string,
    label: node.short_name ?? node.callsign ?? node.name ?? node.id,
  };
}

/**
 * 将部署实体按当前编制与损失账同步到旧版 units 投影。
 * 重算字段：id/name/side/formationNodeId/location/personnel/equipment/losses/symbol（缺失时推导）。
 * 持久元数据字段（如 combatRadiusKm 及其他扩展字段）从既有单位对象原样保留。
 */
export function syncUnitProjection<T extends DeploymentStateView>(
  state: T,
  options: ProjectionOptions = {},
): T {
  return withFormationIndex(state.formations, () => project(state, options));
}

function project<T extends DeploymentStateView>(state: T, options: ProjectionOptions): T {
  const explicitDocument = state.deployments !== undefined;
  const doc = ensureDeploymentDocument(state);
  validateDeployments(state.formations, doc, options.logger);
  const units: Record<string, LegacyUnitLike> = explicitDocument ? {} : { ...(state.units ?? {}) };
  for (const entity of doc.entities) {
    const summary = deploymentStrength(state, entity.id, options);
    const nodeIds = includedNodeIds(state.formations, doc, entity.id);
    const losses = cumulativeLossesForDeployment(state, entity.id, nodeIds);
    const existing = state.units?.[entity.id];
    const preserved = existing ? structuredClone(existing) : undefined;
    const derivedSymbol = existing?.symbol ?? unitSymbolForNode(state.formations, entity.formationNodeId);
    const unit: LegacyUnitLike = {
      ...(preserved ?? {}),
      id: entity.id,
      name: entity.name,
      side: entity.side,
      formationNodeId: entity.formationNodeId,
      location: { ...entity.location },
      personnel: summary.personnel.total,
      equipment: equipmentTotals(summary),
      losses: { personnel: losses.personnel, equipment: losses.equipment },
      ...(derivedSymbol ? { symbol: derivedSymbol } : {}),
    };
    units[entity.id] = unit;
  }
  return {
    ...state,
    deployments: doc,
    lossLedger: state.lossLedger ?? { schemaVersion: 1, records: [] },
    units,
  };
}


export { unitSymbolForNode };
