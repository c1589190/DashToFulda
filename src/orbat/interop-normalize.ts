// 参考与许可：编制字段、证据状态及横纵子树布局适配自 dsh-orbat-workbench（MIT，Copyright (c) 2026 M.Hikari 与 ORBAT Workbench contributors）；其兵牌样式参考 Army_Editor 1.8.0（BiliBili@勘茶Kchs_ 与 DeepSeek，上游未声明标准许可证）。
import {
  ensureCatalogItem,
  normalizeEquipmentCatalog,
  resolveEquipmentId,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import { echelonInfo } from "../formations/echelon.js";
import {
  FormationError,
  type FormationNode,
  type FormationSource,
  type Quantity,
  type QuantityStatus,
  type QuantitySource,
} from "../formations/model.js";
import { isSide, type Side } from "../model/types.js";
import type { InteropReportItem } from "./interop-types.js";
import {
  mergeQuantities,
  parseEvidence,
  quantityFromRaw,
} from "./interop-quantity.js";

export {
  mapEvidenceStatus,
  parseEvidence,
  quantityFromRaw,
  mergeQuantities,
} from "./interop-quantity.js";

export const DASHTOFULDA_NS = "dashtofulda";

export interface ParseContext {
  catalog: EquipmentCatalog;
  equipmentMapping: Record<string, string>;
  idMapping: Record<string, string>;
  report: InteropReportItem[];
  usedEquipmentNames: Set<string>;
  idPrefix: string;
  side: Side;
  system?: string;
  country?: string;
  templateId?: string;
  generatedIds?: number;
  createdEquipment?: string[];
}

export function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new FormationError("INVALID_OPERATION", "导入内容不是合法 JSON");
  }
}

export function extractNodeEvidence(node: Record<string, unknown>): {
  personnel?: unknown;
  equipmentList?: unknown;
  custom?: Record<string, unknown>;
  extension?: Record<string, unknown>;
} {
  const custom = own(node, "custom");
  if (!isPlainObject(custom)) return {};
  const orbat = own(custom, "orbat");
  const extension = own(custom, DASHTOFULDA_NS);
  const output: {
    personnel?: unknown;
    equipmentList?: unknown;
    custom?: Record<string, unknown>;
    extension?: Record<string, unknown>;
  } = {};
  if (isPlainObject(orbat) && orbat.version === 1) {
    if (own(orbat, "personnel") !== undefined) output.personnel = own(orbat, "personnel");
    if (own(orbat, "equipmentList") !== undefined) output.equipmentList = own(orbat, "equipmentList");
  }
  const cleanedCustom: Record<string, unknown> = {};
  for (const key of Object.keys(custom)) {
    if (key === "orbat" || key === DASHTOFULDA_NS) continue;
    cleanedCustom[key] = structuredClone(custom[key]);
  }
  if (Object.keys(cleanedCustom).length > 0) output.custom = cleanedCustom;
  if (isPlainObject(extension)) output.extension = structuredClone(extension);
  return output;
}

export interface ConvertedEquipment {
  quantities: Record<string, Quantity>;
  equipmentMax?: Record<string, number>;
}

function resolveImportedEquipment(
  rawKey: string,
  explicitId: string | undefined,
  context: ParseContext,
): string {
  const tried = context.catalog;
  if (explicitId) {
    const byId = own(tried.equip, explicitId);
    if (byId) {
      if (!context.usedEquipmentNames.has(explicitId)) context.equipmentMapping[rawKey] = explicitId;
      return explicitId;
    }
  }
  const resolved = resolveEquipmentId(tried, explicitId ?? rawKey) ?? resolveEquipmentId(tried, rawKey);
  if (resolved) {
    if (context.equipmentMapping[rawKey] === undefined) context.equipmentMapping[rawKey] = resolved;
    return resolved;
  }
  const ensured = ensureCatalogItem(tried, rawKey, { ...(explicitId ? { id: explicitId } : {}) });
  context.catalog = ensured.catalog;
  context.equipmentMapping[rawKey] = ensured.id;
  if (ensured.created) {
    context.createdEquipment = context.createdEquipment ?? [];
    if (!context.createdEquipment.includes(rawKey)) context.createdEquipment.push(rawKey);
  }
  return ensured.id;
}

export function convertEquipment(
  rawEquipment: unknown,
  context: ParseContext,
): ConvertedEquipment {
  const quantities: Record<string, Quantity> = {};
  const equipmentMax: Record<string, number> = {};
  const add = (key: string, quantity: Quantity, countMax?: number) => {
    if (quantities[key]) quantities[key] = mergeQuantities(quantities[key]!, quantity, key);
    else quantities[key] = quantity;
    if (countMax !== undefined) equipmentMax[key] = countMax;
  };
  if (rawEquipment === undefined || rawEquipment === null) return { quantities };
  if (Array.isArray(rawEquipment)) {
    for (const entry of rawEquipment) {
      if (!isPlainObject(entry)) throw new FormationError("INVALID_OPERATION", "装备清单条目必须是对象");
      const name = typeof entry.name === "string" ? entry.name : undefined;
      const explicitId = typeof entry.id === "string" ? entry.id : undefined;
      if (!name && !explicitId) throw new FormationError("INVALID_OPERATION", "装备条目缺少名称");
      const key = name ?? explicitId!;
      const id = resolveImportedEquipment(key, explicitId, context);
      const itemEvidence = own(entry, "orbat");
      const quantity = quantityFromRaw(entry.count, itemEvidence, context, `equipment:${key}`);
      add(id, quantity, typeof entry.countMax === "number" ? entry.countMax : undefined);
    }
    return { quantities, ...(Object.keys(equipmentMax).length ? { equipmentMax } : {}) };
  }
  if (isPlainObject(rawEquipment)) {
    if (Array.isArray(rawEquipment.items)) {
      // WorldSimulator 风格：{ coverage, items: [{ itemId, name?, quantity }] }
      for (const rawItem of rawEquipment.items) {
        if (!isPlainObject(rawItem)) continue;
        const rawId = typeof rawItem.itemId === "string" ? rawItem.itemId : undefined;
        const rawName = typeof rawItem.name === "string" ? rawItem.name : rawId;
        if (!rawName && !rawId) continue;
        const id = resolveImportedEquipment(rawId ?? rawName!, rawId, context);
        const quantity = quantityFromRaw(rawItem.quantity, null, context, `equipment:${rawName}`);
        add(id, quantity);
      }
      return { quantities, ...(Object.keys(equipmentMax).length ? { equipmentMax } : {}) };
    }
    for (const [rawKey, rawValue] of Object.entries(rawEquipment)) {
      const id = resolveImportedEquipment(rawKey, undefined, context);
      add(id, quantityFromRaw(rawValue, undefined, context, `equipment:${rawKey}`));
    }
    return { quantities, ...(Object.keys(equipmentMax).length ? { equipmentMax } : {}) };
  }
  throw new FormationError("INVALID_OPERATION", "无法识别的装备清单格式");
}

export function resolveNodeEchelon(raw: unknown, extension: Record<string, unknown> | undefined): FormationNode["echelon"] {
  const candidate = typeof raw === "string" && raw.trim() ? raw : extension?.echelon;
  if (typeof candidate !== "string" || candidate.trim() === "") return undefined;
  const info = echelonInfo(candidate);
  if (!info) throw new FormationError("INVALID_ECHELON", `导入节点层级无效：${candidate}`);
  return info.id;
}

const BRANCH_ALIASES: Record<string, string> = {
  mech: "mechanizedInfantry",
  mech_infantry: "mechanizedInfantry",
  mechanized: "mechanizedInfantry",
  mechanizedinfantry: "mechanizedInfantry",
  light_infantry: "infantry",
  light_armor: "armor",
  heavy_armor: "armor",
  recon_mech: "armoredRecon",
  wheeled_inf: "infantry",
  airborne: "infantry",
  air_assault: "infantry",
  mountain: "infantry",
  mlrs: "artillery",
  mortar: "artillery",
  towed_w: "artillery",
  towed_t: "artillery",
  aaa: "airDefense",
  anti_tank: "antiTank",
  supply: "logistics",
  transport: "logistics",
  rotary: "aviation",
  fixedwing: "aviation",
  attack_heli: "aviation",
  uav_unit: "recon",
  hq: "headquarters",
  armoredcavalry: "armoredRecon",
  cavalry: "armoredRecon",
};

export function normalizeBranch(rawType: string | undefined, rawBranch: string | undefined): {
  branch?: string;
  type?: string;
} {
  const type = rawType?.trim() || rawBranch?.trim();
  if (!type) return {};
  const lower = type.toLowerCase().replace(/[\s\-]+/g, "_");
  const mapped = BRANCH_ALIASES[lower] ?? BRANCH_ALIASES[lower.replace(/_/g, "")];
  return { ...(mapped ? { branch: mapped } : { branch: type }), type };
}

export type ExtractNodeEvidence = ReturnType<typeof extractNodeEvidence>;

export function sourceFromEvidence(
  evidence: ExtractNodeEvidence,
  extension: Record<string, unknown> | undefined,
): FormationSource | undefined {
  const extSource = extension?.source;
  if (isPlainObject(extSource) && typeof extSource.kind === "string") {
    return structuredClone(extSource) as FormationSource;
  }
  if (typeof extSource === "string") return { kind: extSource };
  const statuses = [
    parseEvidence(evidence.personnel)?.status,
    parseEvidence(evidence.equipmentList)?.status,
  ].filter(Boolean);
  if (statuses.includes("unknown")) return { kind: "unknown", note: "导入编制含未知数量证据" };
  if (statuses.includes("estimated")) return { kind: "estimate", note: "导入编制含估算数量证据" };
  if (statuses.includes("ambiguous")) return { kind: "legacy", note: "导入编制含旧资料歧义证据" };
  if (statuses.length > 0) return { kind: "actual", note: "导入编制含明确数量证据" };
  return undefined;
}

export function asSide(raw: unknown, fallback: Side): Side {
  if (typeof raw === "string" && isSide(raw)) return raw;
  return fallback;
}

export function normalizeImportedCatalog(raw: unknown): EquipmentCatalog | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw) && raw.length === 0) return undefined;
  if (!isPlainObject(raw)) return undefined;
  if (Object.keys(raw).length === 0) return undefined;
  try {
    if (isPlainObject(raw.equip) || isPlainObject(raw.items)) {
      return normalizeEquipmentCatalog(raw);
    }
    return normalizeEquipmentCatalog({ version: 1, equip: raw });
  } catch (error) {
    throw new FormationError(
      "INVALID_CATALOG",
      `导入装备目录无效：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function normalizeExtensionMetadata(value: unknown): Record<string, unknown> | undefined {
  return isPlainObject(value) ? structuredClone(value) : undefined;
}
