import { createHash } from "node:crypto";
import { FormationError, type QuantitySource } from "./model.js";

export interface EquipmentItem {
  id: string;
  name: string;
  aliases?: string[];
  category?: string;
  /** 使用国家或军事体系，例如 ["USA", "us-army"]。 */
  systems?: string[];
  source?: QuantitySource | string;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EquipmentCatalog {
  version: number;
  equip: Record<string, EquipmentItem>;
  source?: string;
}

export class EquipmentCatalogError extends FormationError {
  constructor(code: "INVALID_CATALOG" | "DUPLICATE_EQUIPMENT", message: string) {
    super(code, message);
  }
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_\-/]+/g, " ").replace(/\s+/g, " ");
}

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

export function normalizeEquipmentLabel(value: string): string {
  return normalizeLabel(value);
}

function validateEquipmentItem(id: string, raw: unknown): EquipmentItem {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new EquipmentCatalogError("INVALID_CATALOG", `装备条目 ${id} 必须是对象`);
  }
  const input = raw as Record<string, unknown>;
  const itemId = input.id === undefined ? id : input.id;
  if (typeof itemId !== "string" || itemId.trim() === "" || itemId !== id) {
    throw new EquipmentCatalogError("INVALID_CATALOG", `装备条目键与 id 不一致：${id}`);
  }
  if (typeof input.name !== "string" || input.name.trim() === "") {
    throw new EquipmentCatalogError("INVALID_CATALOG", `装备 ${id} 缺少名称`);
  }
  if (input.aliases !== undefined) {
    if (!Array.isArray(input.aliases) || input.aliases.some((alias) => typeof alias !== "string" || alias.trim() === "")) {
      throw new EquipmentCatalogError("INVALID_CATALOG", `装备 ${id} 的别名必须是非空字符串数组`);
    }
  }
  if (input.systems !== undefined) {
    if (!Array.isArray(input.systems) || input.systems.some((system) => typeof system !== "string" || system.trim() === "")) {
      throw new EquipmentCatalogError("INVALID_CATALOG", `装备 ${id} 的 systems 必须是字符串数组`);
    }
  }
  const item: EquipmentItem = {
    ...structuredClone(input),
    id,
    name: input.name,
  };
  if (Array.isArray(input.aliases)) item.aliases = [...new Set(input.aliases as string[])];
  return item;
}

function labelsOf(item: EquipmentItem): string[] {
  return [item.id, item.name, ...(item.aliases ?? [])].map(normalizeLabel).filter(Boolean);
}

/** 校验装备目录并建立标签索引；重名或别名冲突直接拒绝。 */
export function normalizeEquipmentCatalog(raw: unknown): EquipmentCatalog {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new EquipmentCatalogError("INVALID_CATALOG", "装备目录必须是对象");
  }
  const input = raw as Record<string, unknown>;
  const rawEquip = input.equip ?? input.items;
  if (!rawEquip || typeof rawEquip !== "object" || Array.isArray(rawEquip)) {
    throw new EquipmentCatalogError("INVALID_CATALOG", "装备目录缺少 equip/items 映射");
  }
  const equip: Record<string, EquipmentItem> = {};
  const seenLabels = new Map<string, string>();
  for (const key of Object.keys(rawEquip).sort()) {
    const item = validateEquipmentItem(key, (rawEquip as Record<string, unknown>)[key]);
    for (const label of labelsOf(item)) {
      const existing = seenLabels.get(label);
      if (existing && existing !== item.id) {
        throw new EquipmentCatalogError(
          "DUPLICATE_EQUIPMENT",
          `装备名称或别名冲突：${label} 同时指向 ${existing} 与 ${item.id}`,
        );
      }
      seenLabels.set(label, item.id);
    }
    Object.defineProperty(equip, item.id, {
      value: item,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  const catalog: EquipmentCatalog = {
    version: typeof input.version === "number" ? input.version : 1,
    equip,
  };
  if (typeof input.source === "string") catalog.source = input.source;
  return catalog;
}

function buildLabelIndex(catalog: EquipmentCatalog): Map<string, string> {
  const index = new Map<string, string>();
  for (const item of Object.values(catalog.equip)) {
    for (const label of labelsOf(item)) {
      if (!index.has(label)) index.set(label, item.id);
    }
  }
  return index;
}

/** 按稳定 ID、名称或别名解析装备稳定 ID；无法解析返回 null。 */
export function resolveEquipmentId(catalog: EquipmentCatalog | undefined | null, key: string): string | null {
  if (!catalog || typeof key !== "string" || key.trim() === "") return null;
  const direct = own(catalog.equip, key);
  if (direct) return direct.id;
  const index = buildLabelIndex(catalog);
  return index.get(normalizeLabel(key)) ?? null;
}

export function canonicalEquipmentKey(catalog: EquipmentCatalog | undefined | null, key: string): string {
  return resolveEquipmentId(catalog, key) ?? key;
}

/** 为未知装备名建立确定性目录项，不重复造条目。 */
export function ensureCatalogItem(
  catalog: EquipmentCatalog | undefined,
  rawName: string,
  options: { id?: string; category?: string; systems?: string[]; source?: QuantitySource | string } = {},
): { catalog: EquipmentCatalog; id: string; created: boolean } {
  const name = rawName.trim();
  if (!name) throw new EquipmentCatalogError("INVALID_CATALOG", "装备名称不能为空");
  const base = catalog ? normalizeEquipmentCatalog(catalog) : { version: 1, equip: {} };
  const existing = resolveEquipmentId(base, options.id ?? name);
  if (existing) return { catalog: base, id: existing, created: false };
  if (options.id && resolveEquipmentId(base, options.id)) {
    throw new EquipmentCatalogError("DUPLICATE_EQUIPMENT", `装备 ID 冲突：${options.id}`);
  }
  const digest = createHash("sha256").update(normalizeLabel(name), "utf8").digest("hex").slice(0, 12);
  let id = options.id ?? `eq-${digest}`;
  while (own(base.equip, id)) id = `${id}-x`;
  const item: EquipmentItem = {
    id,
    name,
    category: options.category ?? "uncategorized",
    systems: options.systems ? [...options.systems] : [],
    ...(options.source !== undefined ? { source: options.source } : {}),
  };
  const next: EquipmentCatalog = {
    ...base,
    equip: { ...base.equip, [id]: item },
  };
  return { catalog: normalizeEquipmentCatalog(next), id, created: true };
}

/** 合并目录：ID 或名称/别名冲突时整笔拒绝，不覆盖既有条目。 */
export function mergeEquipmentCatalogs(
  current: EquipmentCatalog,
  incoming: EquipmentCatalog,
): EquipmentCatalog {
  const base = normalizeEquipmentCatalog(current);
  const add = normalizeEquipmentCatalog(incoming);
  const labels = new Map<string, string>();
  for (const item of Object.values(base.equip)) {
    for (const label of labelsOf(item)) labels.set(label, item.id);
  }
  const merged: Record<string, EquipmentItem> = { ...base.equip };
  for (const item of Object.values(add.equip)) {
    const existingItem = own(merged, item.id);
    if (existingItem) {
      const same = JSON.stringify(existingItem) === JSON.stringify(item);
      if (same) continue;
      throw new EquipmentCatalogError("DUPLICATE_EQUIPMENT", `装备 ID 已存在：${item.id}`);
    }
    for (const label of labelsOf(item)) {
      const existing = labels.get(label);
      if (existing) {
        throw new EquipmentCatalogError(
          "DUPLICATE_EQUIPMENT",
          `装备名称或别名冲突：${label} 已指向 ${existing}`,
        );
      }
    }
    for (const label of labelsOf(item)) labels.set(label, item.id);
    Object.defineProperty(merged, item.id, {
      value: item,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return normalizeEquipmentCatalog({ ...base, equip: merged });
}

export function equipmentName(catalog: EquipmentCatalog | undefined | null, key: string): string {
  if (!catalog) return key;
  const id = resolveEquipmentId(catalog, key) ?? key;
  return own(catalog.equip, id)?.name ?? key;
}
