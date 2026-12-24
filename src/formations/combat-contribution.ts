import { canonicalEquipmentKey, type EquipmentCatalog } from "./equipment.js";
import { COMBAT_DIMENSIONS, type CombatVector, type FormationCombatDefinitions } from "./combat-definition.js";
import type { ResolvedFormationTraining } from "./combat-training.js";
import type { FormationNode, Quantity } from "./model.js";

export interface ArmorGroup { equipmentId: string; armor: number; quantity: number }
export interface PenetrationGroup { equipmentId?: string; penetration: number; power: number }
export interface CombatGap {
  nodeId: string;
  code: "UNKNOWN_QUANTITY" | "UNKNOWN_TRAINING" | "MISSING_MODEL" | "MISSING_PERSONNEL_TEMPLATE" | "MISSING_ARMOR" | "UNALLOCATED_LOSS";
  item?: string;
}
export interface EquipmentContribution {
  equipmentId: string;
  inventory: number;
  operable: number;
  operators: number;
  weaponTeam: boolean;
}
export interface DirectCombatContribution {
  nodeId: string;
  personnel?: number;
  crew: number;
  dismounted?: number;
  training?: ResolvedFormationTraining;
  equipment: EquipmentContribution[];
  transportCapacity: number;
  basePower?: CombatVector;
  trainedPower?: CombatVector;
  armorGroups: ArmorGroup[];
  penetrationGroups: PenetrationGroup[];
  gaps: CombatGap[];
}

export function zeroCombatVector(): CombatVector {
  return { antiArmor: 0, infantry: 0, fireSupport: 0, airDefense: 0, breakthrough: 0, defense: 0 };
}
export function addCombatVector(target: CombatVector, vector: CombatVector, scale = 1): void {
  for (const dimension of COMBAT_DIMENSIONS) {
    const value = target[dimension] + scale * vector[dimension];
    if (!Number.isFinite(value)) throw new Error("COMBAT_VECTOR_OVERFLOW");
    target[dimension] = value;
  }
}
export function knownCombatQuantity(quantity: Quantity): number | undefined {
  if ((quantity.status === "known" || quantity.status === "estimated") &&
      typeof quantity.value === "number" && Number.isSafeInteger(quantity.value) && quantity.value >= 0) return quantity.value;
  return undefined;
}

/** 同一节点以内只分配完整操作组，不改变人员或装备余额。 */
export function directCombatContribution(node: FormationNode, definitions: FormationCombatDefinitions, options: {
  training?: ResolvedFormationTraining;
  catalog?: EquipmentCatalog;
  equipmentPriority?: readonly string[];
} = {}): DirectCombatContribution {
  const result: DirectCombatContribution = {
    nodeId: node.id, crew: 0, equipment: [], transportCapacity: 0,
    gaps: [], armorGroups: [], penetrationGroups: [],
  };
  function gap(code: CombatGap["code"], item?: string) {
    result.gaps.push({ nodeId: node.id, code, ...(item ? { item } : {}) });
  }
  const training = options.training;
  if (training) result.training = training;
  const personnel = knownCombatQuantity(node.direct.personnel);
  if (personnel === undefined) gap("UNKNOWN_QUANTITY", "personnel");
  else result.personnel = personnel;
  const inventory = new Map<string, number>();
  for (const [key, quantity] of Object.entries(node.direct.equipment ?? {})) {
    const id = canonicalEquipmentKey(options.catalog, key);
    const n = knownCombatQuantity(quantity);
    if (n === undefined) gap("UNKNOWN_QUANTITY", id);
    else {
      const sum = (inventory.get(id) ?? 0) + n;
      if (!Number.isSafeInteger(sum)) throw new Error("COMBAT_QUANTITY_OVERFLOW");
      inventory.set(id, sum);
    }
  }
  const rank = new Map([...new Set(options.equipmentPriority ?? [])].map((id, index) => [id, index]));
  const order = (id: string) => rank.get(id) ?? rank.size;
  const definitionOrder = (id: string) => definitions.equipment.get(id)?.priority ?? 100;
  const rows = [...inventory].sort(([a], [b]) =>
    order(a) - order(b) || definitionOrder(a) - definitionOrder(b) || a.localeCompare(b));
  const power = zeroCombatVector();
  let assigned = 0;
  const rawPenetrationGroups: PenetrationGroup[] = [];
  for (const [equipmentId, inventory] of rows) {
    const model = definitions.equipment.get(equipmentId);
    if (!model && inventory > 0) gap("MISSING_MODEL", equipmentId);
    const row = { equipmentId, inventory, operable: 0, operators: 0, weaponTeam: model?.role === "weapon-team" };
    result.equipment.push(row);
    if (!model || model.role === "ammunition" || personnel === undefined) continue;
    row.operable = model.crew === 0 ? inventory : Math.min(inventory, Math.floor((personnel - assigned) / model.crew));
    row.operators = row.operable * model.crew;
    assigned += row.operators;
    if (!row.weaponTeam) result.crew += row.operators;
    if (row.operable === 0) continue;
    result.transportCapacity += row.operable * model.capacity;
    addCombatVector(power, model.vector, row.operable);
    if (model.armor !== undefined && model.armor > 0) {
      result.armorGroups.push({ equipmentId, armor: model.armor, quantity: row.operable });
    } else if (model.measure === "vehicle" && model.armor === undefined) gap("MISSING_ARMOR", equipmentId);
    if (model.vector.antiArmor > 0) rawPenetrationGroups.push({ equipmentId, penetration: model.penetration!, power: model.vector.antiArmor * row.operable });
  }
  if (personnel !== undefined) {
    result.dismounted = personnel - result.crew;
    if (result.dismounted > 0) {
      const profile = (node.type ? definitions.personnel.get(node.type) : undefined) ??
        (node.branch ? definitions.personnel.get(node.branch) : undefined);
      if (profile) {
        const scale = result.dismounted / profile.personnelPerUnit;
        addCombatVector(power, profile.vector, scale);
        if (profile.vector.antiArmor > 0) rawPenetrationGroups.push({ penetration: profile.penetration!, power: profile.vector.antiArmor * scale });
      } else gap("MISSING_PERSONNEL_TEMPLATE", "personnel");
    }
  }
  if (!training && personnel !== undefined && personnel > 0) gap("UNKNOWN_TRAINING");
  if (!result.gaps.some(item => !["UNKNOWN_TRAINING", "MISSING_ARMOR"].includes(item.code))) {
    result.basePower = power;
    if (training || personnel === 0) {
      const scale = training?.multiplier ?? 1;
      result.trainedPower = zeroCombatVector();
      addCombatVector(result.trainedPower, power, scale);
      result.penetrationGroups = rawPenetrationGroups.map(group => ({ ...group, power: group.power * scale }));
    }
  }
  return result;
}
