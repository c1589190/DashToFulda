import { z } from "zod";
import type { CombatRuleRef } from "../model/combat-rules.js";
import { loadCombatManifest, readCombatResource } from "../storage/combat-resources.js";
import { canonicalEquipmentKey, type EquipmentCatalog } from "./equipment.js";
import type { FormationDocument, FormationTree } from "./model.js";
import { readStateResource } from "../storage/resources.js";

export const COMBAT_DIMENSIONS = ["antiArmor", "infantry", "fireSupport", "airDefense", "breakthrough", "defense"] as const;
export type CombatDimension = typeof COMBAT_DIMENSIONS[number];
export type CombatVector = Record<CombatDimension, number>;

const rating = z.number().finite().nonnegative();
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positiveCount = count.min(1);
const key = z.string().regex(/^[A-Za-z0-9._-]{1,96}$/)
  .refine(id => !["__proto__", "prototype", "constructor"].includes(id));
const text = z.string().trim().min(1).max(240);
const vector = z.strictObject({
  antiArmor: rating, infantry: rating, fireSupport: rating, airDefense: rating, breakthrough: rating, defense: rating,
});
const measure = z.enum(["vehicle", "team", "round", "item"]);
const role = z.enum(["vehicle", "weapon-team", "transport", "ammunition", "support"]);
const consistentMeasure = {
  vehicle: "vehicle", "weapon-team": "team", transport: "vehicle", ammunition: "round", support: "item",
} as const;
const equipmentTemplate = z.strictObject({ role, vector });
const equipmentModel = z.strictObject({
  template: key,
  measure,
  weight: rating.default(1),
  overrides: vector.partial().default({}),
  crew: count,
  capacity: count.default(0),
  armor: rating.optional(),
  penetration: rating.optional(),
  priority: count.default(100),
  basis: text,
});
const personnelModel = z.strictObject({ personnelPerUnit: positiveCount, vector, penetration: rating.optional() });
export const formationTrainingSchema = z.strictObject({ level: z.number().int().min(1).max(4), progress: count.max(99) });
export type FormationTraining = z.infer<typeof formationTrainingSchema>;
export const equipmentCombatSchema = z.strictObject({
  schemaVersion: z.literal(1),
  basis: text,
  templates: z.record(key, equipmentTemplate),
  models: z.record(key, equipmentModel),
});
export const personnelCombatSchema = z.strictObject({
  schemaVersion: z.literal(1),
  basis: text,
  defaultTraining: formationTrainingSchema.optional(),
  templates: z.record(key, personnelModel),
});

export type ResolvedEquipmentCombat = Omit<z.infer<typeof equipmentModel>, "overrides"> & {
  role: z.infer<typeof role>;
  vector: CombatVector;
};
export interface FormationCombatDefinitions {
  equipment: ReadonlyMap<string, ResolvedEquipmentCombat>;
  personnel: ReadonlyMap<string, z.infer<typeof personnelModel>>;
  defaultTraining?: FormationTraining;
}
export class FormationCombatDefinitionError extends Error {
  readonly code = "INVALID_COMBAT_DEFINITION";
  constructor(message: string) { super(message); }
}

/** 仅解析规则量纲；真实库存仍由直属编制和损失账负责。 */
export function defineFormationCombat(equipmentInput: unknown, personnelInput: unknown): FormationCombatDefinitions {
  const equipment = equipmentCombatSchema.parse(equipmentInput);
  const personnel = personnelCombatSchema.parse(personnelInput);
  const models = new Map<string, ResolvedEquipmentCombat>();
  for (const [id, data] of Object.entries(equipment.models)) {
    const { overrides, ...model } = data;
    const template = Object.hasOwn(equipment.templates, model.template) ? equipment.templates[model.template] : undefined;
    if (!template || model.measure !== consistentMeasure[template.role]) {
      throw new FormationCombatDefinitionError(`装备 ${id} 缺少用途模板或计量不符`);
    }
    const resolved = {} as CombatVector;
    for (const dimension of COMBAT_DIMENSIONS) {
      const value = overrides[dimension] ?? template.vector[dimension] * model.weight;
      if (!Number.isFinite(value)) throw new FormationCombatDefinitionError(`装备 ${id} 的战力值超界`);
      resolved[dimension] = value;
    }
    const passive = template.role === "transport" || template.role === "ammunition" || template.role === "support";
    if ((passive && COMBAT_DIMENSIONS.some(dimension => resolved[dimension] !== 0)) ||
        (template.role === "ammunition" && (model.crew !== 0 || model.capacity !== 0 || model.armor || model.penetration)) ||
        ((template.role === "weapon-team" || model.measure === "vehicle") && model.crew === 0) ||
        (resolved.antiArmor > 0 && model.penetration === undefined)) {
      throw new FormationCombatDefinitionError(`装备 ${id} 的操作、性能或库存分类不符`);
    }
    models.set(id, { ...model, role: template.role, vector: resolved });
  }
  for (const [id, profile] of Object.entries(personnel.templates)) {
    if (profile.vector.antiArmor > 0 && profile.penetration === undefined) {
      throw new FormationCombatDefinitionError(`人员模板 ${id} 缺少反装甲分组依据`);
    }
  }
  return { equipment: models, personnel: new Map(Object.entries(personnel.templates)),
    ...(personnel.defaultTraining ? { defaultTraining: personnel.defaultTraining } : {}) };
}

export function loadFormationCombatDefinitions(saveDir: string, binding: CombatRuleRef): FormationCombatDefinitions {
  const manifest = loadCombatManifest(saveDir, binding);
  function definition(kind: "equipment" | "personnel") {
    const items = manifest.components.filter(component => component.kind === kind);
    if (items.length !== 1) throw new FormationCombatDefinitionError(`规则清单须唯一指定 ${kind} 定义`);
    const payload = readCombatResource(saveDir, items[0]!.path);
    if (!("value" in payload)) throw new FormationCombatDefinitionError(`规则组件 ${kind} 类型不符`);
    return payload.value;
  }
  return defineFormationCombat(definition("equipment"), definition("personnel"));
}

export function readFormationEquipmentCatalog(saveDir: string, tree: FormationDocument): EquipmentCatalog | undefined {
  const reference = tree.equipmentCatalogRef;
  return reference && readStateResource<EquipmentCatalog>(saveDir, "catalog", reference.digest);
}

export function equipmentCombatCoverage(
  tree: FormationTree, definitions: FormationCombatDefinitions, catalog?: EquipmentCatalog,
) {
  const coverage = new Map<string, { equipmentId: string; measure?: ResolvedEquipmentCombat["measure"];
    nodeIds: Set<string>; unknownNodeIds: Set<string>; needsDefinition: boolean }>();
  for (const node of tree.nodes) {
    for (const [rawId, quantity] of Object.entries(node.direct.equipment ?? {})) {
      const id = canonicalEquipmentKey(catalog, rawId);
      const model = definitions.equipment.get(id);
      const entry = coverage.get(id) ?? { equipmentId: id, nodeIds: new Set<string>(), unknownNodeIds: new Set<string>(),
        ...(model ? { measure: model.measure } : {}), needsDefinition: false };
      entry.nodeIds.add(node.id);
      const known = quantity.status === "known" || quantity.status === "estimated";
      if (!known || quantity.value === undefined) entry.unknownNodeIds.add(node.id);
      if (!model && (!known || quantity.value !== 0)) entry.needsDefinition = true;
      coverage.set(id, entry);
    }
  }
  return [...coverage.values()].sort((a, b) => a.equipmentId.localeCompare(b.equipmentId)).map(entry => ({ ...entry,
    nodeIds: [...entry.nodeIds].sort(), unknownNodeIds: [...entry.unknownNodeIds].sort(),
  }));
}
