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
  const armMap: Record<string, string> = {
    armor: "armor",
    mechanized: "mechanized",
    mechanizedInfantry: "mechanized",
    cavalry: "cavalry",
    armoredRecon: "cavalry",
    infantry: "infantry",
    headquarters: "headquarters",
  };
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
  const arm = armMap[node.branch ?? node.type ?? ""] ?? undefined;
  if (!arm) return undefined;
  return {
    arm: arm as UnitSymbolLike["arm"] as string,
    echelon: echelonMap[node.echelon]! as UnitSymbolLike["echelon"] as string,
    label: node.short_name ?? node.callsign ?? node.name ?? node.id,
  };
}

/** 将部署实体按当前编制与损失账同步到旧版 units 投影。 */
export function syncUnitProjection<T extends DeploymentStateView>(
  state: T,
  options: ProjectionOptions = {},
): T {
  const doc = ensureDeploymentDocument(state);
  validateDeployments(state.formations, doc, options.logger);
  const units: Record<string, LegacyUnitLike> = { ...(state.units ?? {}) };
  for (const entity of doc.entities) {
    const summary = deploymentStrength(state, entity.id, options);
    const nodeIds = includedNodeIds(state.formations, doc, entity.id);
    const losses = cumulativeLossesForDeployment(state, entity.id, nodeIds);
    const existing = units[entity.id];
    const node = state.formations.nodes.find((item) => item.id === entity.formationNodeId);
    const derivedSymbol = existing?.symbol ?? unitSymbolForNode(state.formations, entity.formationNodeId);
    const unit: LegacyUnitLike = {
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
    void node;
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
