// 参考与许可：编制字段、证据状态及横纵子树布局适配自 dsh-orbat-workbench（MIT，Copyright (c) 2026 M.Hikari 与 ORBAT Workbench contributors）；其兵牌样式参考 Army_Editor 1.8.0（BiliBili@勘茶Kchs_ 与 DeepSeek，上游未声明标准许可证）。
import {
  equipmentName,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import type {
  FormationNode,
  FormationTree,
  Quantity,
} from "../formations/model.js";
import {
  DASHTOFULDA_NS,
  isPlainObject,
} from "./interop-normalize.js";

const ARMY_TYPES: Record<string, string> = {
  armor: "armor",
  infantry: "infantry",
  mechanizedInfantry: "mech",
  mech: "mech",
  mechanized: "mech",
  armoredRecon: "recon_mech",
  cavalry: "recon_mech",
  recon: "recon",
  artillery: "artillery",
  mortar: "mortar",
  mlrs: "mlrs",
  airDefense: "aaa",
  antiTank: "anti_tank",
  engineer: "engineer",
  signal: "signal",
  logistics: "supply",
  supply: "supply",
  transport: "supply",
  maintenance: "supply",
  medical: "medical",
  headquarters: "infantry",
  hq: "infantry",
  chemical: "engineer",
  aviation: "rotary",
};

const ARMY_ECHELONS = new Set([
  "army",
  "corps",
  "division",
  "brigade",
  "regiment",
  "battalion",
  "company",
  "platoon",
  "section",
  "squad",
  "team",
  "individual",
]);

export function armyTypeOf(node: FormationNode): string {
  for (const raw of [node.type, node.branch]) {
    if (!raw) continue;
    if (Object.prototype.hasOwnProperty.call(ARMY_TYPES, raw)) return ARMY_TYPES[raw]!;
    const lower = raw.toLowerCase().replace(/[\s\-]+/g, "_");
    if (Object.prototype.hasOwnProperty.call(ARMY_TYPES, lower)) return ARMY_TYPES[lower]!;
  }
  return "infantry";
}

export function evidenceStatusOf(quantity: Quantity, sourceKind?: string): string {
  if (quantity.status === "known") return sourceKind === "standard" ? "standard" : "actual";
  if (quantity.status === "estimated") return "estimate";
  if (quantity.status === "unknown") return "unknown";
  return "legacy-ambiguous";
}

export function evidenceSource(source: Quantity["source"]): Record<string, string> | undefined {
  if (typeof source === "string") return { title: source };
  if (!isPlainObject(source)) return undefined;
  const output: Record<string, string> = {};
  for (const key of ["title", "url", "page", "date", "method", "note"]) {
    const value = source[key];
    if (typeof value === "string") output[key] = value;
  }
  return Object.keys(output).length ? output : undefined;
}

export function evidenceOfQuantity(quantity: Quantity, sourceKind?: string): Record<string, unknown> {
  const evidence: Record<string, unknown> = { status: evidenceStatusOf(quantity, sourceKind) };
  const source = evidenceSource(quantity.source) ?? (quantity.basis ? { note: quantity.basis } : undefined);
  if (source) evidence.source = source;
  return evidence;
}

export function numericQuantity(quantity: Quantity): number {
  return quantity.status === "known" || quantity.status === "estimated" ? quantity.value ?? 0 : 0;
}

export function exportNode(
  node: FormationNode,
  children: Map<string, string[]>,
  treeById: Map<string, FormationNode>,
  catalog: EquipmentCatalog | undefined,
): Record<string, unknown> {
  const extensionMetadata = node.metadata
    ? Object.fromEntries(Object.entries(node.metadata).filter(([key]) => key !== "custom"))
    : undefined;
  const custom: Record<string, unknown> = isPlainObject(node.metadata?.custom)
    ? structuredClone(node.metadata.custom as Record<string, unknown>)
    : {};
  const personnelEvidence = evidenceOfQuantity(node.direct.personnel, node.source?.kind);
  const equipment = Object.entries(node.direct.equipment ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, quantity]) => {
      const countMax = isPlainObject(node.metadata?.equipmentMax)
        ? (node.metadata.equipmentMax as Record<string, unknown>)[id]
        : undefined;
      return {
        name: equipmentName(catalog, id),
        count: numericQuantity(quantity),
        ...(typeof countMax === "number" ? { countMax } : {}),
        id,
        orbat: evidenceOfQuantity(quantity, node.source?.kind),
      };
    });
  const orbat: Record<string, unknown> = { version: 1, personnel: personnelEvidence };
  if (equipment.length > 0) orbat.equipmentList = { status: "actual" };
  custom.orbat = orbat;
  custom[DASHTOFULDA_NS] = {
    version: 1,
    id: node.id,
    ...(node.side ? { side: node.side } : {}),
    ...(node.short_name ? { shortName: node.short_name } : {}),
    ...(node.callsign ? { callsign: node.callsign } : {}),
    ...(node.country ? { country: node.country } : {}),
    ...(node.system ? { system: node.system } : {}),
    ...(node.echelon ? { echelon: node.echelon } : {}),
    ...(node.branch ? { branch: node.branch } : {}),
    ...(node.type ? { type: node.type } : {}),
    ...(node.source ? { source: node.source } : {}),
    ...(node.template_id ? { templateId: node.template_id } : {}),
    ...(extensionMetadata && Object.keys(extensionMetadata).length ? { metadata: extensionMetadata } : {}),
  };
  const armyEchelon =
    node.echelon && ARMY_ECHELONS.has(node.echelon) ? node.echelon : node.echelon ? "army" : "individual";
  const output: Record<string, unknown> = {
    name: node.name ?? node.id,
    type: armyTypeOf(node),
    echelon: armyEchelon,
    personnel: numericQuantity(node.direct.personnel),
    ...(typeof node.metadata?.personnelMax === "number" && node.metadata.personnelMax > 0
      ? { personnelMax: node.metadata.personnelMax }
      : {}),
    equipment,
    children: (children.get(node.id) ?? []).map((childId) => {
      const child = treeById.get(childId);
      return child ? exportNode(child, children, treeById, catalog) : null;
    }).filter(Boolean),
    customName: typeof node.metadata?.customName === "boolean" ? node.metadata.customName : false,
    layout: node.layout ?? "h",
    collapsed: node.metadata?.collapsed === true,
    stack: node.metadata?.stack === true,
    remark: typeof node.metadata?.remark === "string" ? node.metadata.remark : "",
    mod: typeof node.metadata?.mod === "string" ? node.metadata.mod : "",
    custom,
  };
  return output;
}

export function buildTreeExport(
  tree: FormationTree,
  rootId: string,
  catalog: EquipmentCatalog | undefined,
): Record<string, unknown> {
  validateFormationTree(tree);
  const byId = new Map(tree.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (!node.parent_id) continue;
    const list = children.get(node.parent_id) ?? [];
    list.push(node.id);
    children.set(node.parent_id, list);
  }
  const root = byId.get(rootId);
  if (!root) throw new Error(`导出根节点不存在：${rootId}`);
  return exportNode(root, children, byId, catalog);
}

export function catalogToUpstream(catalog: EquipmentCatalog | undefined): Record<string, Record<string, unknown>> {
  const equip: Record<string, Record<string, unknown>> = {};
  for (const item of Object.values(catalog?.equip ?? {}).sort((left, right) => left.id.localeCompare(right.id))) {
    const value: Record<string, unknown> = { id: item.id, name: item.name };
    if (item.category !== undefined) value.category = item.category;
    if (item.source !== undefined) value.source = structuredClone(item.source);
    equip[item.id] = value;
  }
  return equip;
}

