import { digestOf } from "../storage/digest.js";
import {
  mergeEquipmentCatalogs,
  normalizeEquipmentCatalog,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import {
  FormationError,
  type FormationDocument,
  type FormationTree,
} from "../formations/model.js";
import {
  normalizeTemplateLibrary,
  type TemplateLibrary,
} from "../formations/templates.js";
import { validateFormationTree } from "../formations/validate.js";
import {
  isPlainObject,
  normalizeImportedCatalog,
  type ParseContext,
} from "./interop-normalize.js";
import type { ParseTreeOptions } from "./interop-import-tree.js";
import type {
  ImportedOrbatDocument,
  InteropReportItem,
  OrbatFormat,
  OrbatImportOptions,
} from "./interop-types.js";

function slug(value: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return cleaned || "orbat";
}

export function detectFormat(payload: unknown): OrbatFormat {
  if (!isPlainObject(payload)) throw new FormationError("INVALID_OPERATION", "导入内容必须是 JSON 对象");
  if (payload.kind === "mil-org") return "mil-org";
  if (payload.kind === "mil-bundle") return "mil-bundle";
  if (payload.format === "orbat-native-v2" && isPlainObject(payload.document)) return "native";
  if (payload.kind === undefined && isPlainObject(payload.document) && Array.isArray((payload.document as Record<string, unknown>).nodes)) return "native";
  if (
    Array.isArray(payload.nodes) &&
    typeof payload.root_id === "string" &&
    payload.nodes.every((node) => isPlainObject(node) && isPlainObject(node.direct))
  ) {
    return payload.schemaVersion === 2 ? "native" : "legacy-v1";
  }
  if (typeof payload.root_id === "string" && Array.isArray(payload.nodes)) return "legacy-v1";
  if (payload.format === "orbat-native-v1" || isPlainObject(payload.root)) return "nested-native";
  if (Array.isArray(payload.children) || typeof payload.name === "string") return "raw-tree";
  if (isPlainObject(payload.data)) return "raw-tree";
  throw new FormationError("INVALID_OPERATION", "无法识别导入格式（支持原生、裸树、mil-org、mil-bundle）");
}

export function collectCatalogs(payload: Record<string, unknown>, extra: unknown[]): EquipmentCatalog | undefined {
  let catalog: EquipmentCatalog | undefined;
  const merge = (raw: unknown) => {
    const incoming = normalizeImportedCatalog(raw);
    if (!incoming) return;
    catalog = catalog ? mergeEquipmentCatalogs(catalog, incoming) : incoming;
  };
  for (const item of extra) merge(item);
  let extensionCatalogProvided = false;
  if (isPlainObject(payload.dashToFulda)) {
    if (payload.dashToFulda.equipmentCatalog !== undefined || payload.dashToFulda.catalog !== undefined) {
      extensionCatalogProvided = true;
    }
    merge(payload.dashToFulda.equipmentCatalog);
    merge(payload.dashToFulda.catalog);
  }
  if (payload.equipmentCatalog !== undefined) merge(payload.equipmentCatalog);
  if (payload.equip !== undefined && !extensionCatalogProvided) merge(payload.equip);
  return catalog;
}

export function collectTemplates(payload: Record<string, unknown>, extra: unknown[]): TemplateLibrary | undefined {
  let library: TemplateLibrary | undefined;
  const merge = (raw: unknown) => {
    if (raw === undefined || raw === null) return;
    const incoming = normalizeTemplateLibrary(raw);
    if (!library) {
      library = incoming;
      return;
    }
    const merged = structuredClone(library);
    for (const [id, template] of Object.entries(incoming.templates)) {
      const existing = merged.templates[id];
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(template)) {
          throw new FormationError("INVALID_TEMPLATE", `模板 ID 冲突：${id}`);
        }
        continue;
      }
      merged.templates[id] = template;
    }
    library = merged;
  };
  for (const item of extra) merge(item);
  if (isPlainObject(payload.dashToFulda)) merge(payload.dashToFulda.templates);
  if (payload.templates !== undefined) merge(payload.templates);
  return library;
}

export function extensionFromWrapper(wrapper: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!wrapper) return undefined;
  const extension = wrapper.dashToFulda;
  return isPlainObject(extension) ? extension : undefined;
}

export function mergeReportItems(items: InteropReportItem[]): InteropReportItem[] {
  const byCode = new Map<string, InteropReportItem>();
  for (const item of items) {
    const existing = byCode.get(item.code);
    if (!existing) {
      byCode.set(item.code, { ...item });
      continue;
    }
    if (item.count !== undefined) {
      existing.count = (existing.count ?? 0) + item.count;
    } else {
      existing.count = (existing.count ?? 1) + 1;
    }
    if (!existing.detail && item.detail) existing.detail = item.detail;
  }
  return [...byCode.values()].sort((left, right) => left.code.localeCompare(right.code));
}

export function finalizeDocument(
  format: OrbatFormat,
  name: string,
  tree: FormationTree,
  options: ParseTreeOptions,
  context: ParseContext,
): ImportedOrbatDocument {
  validateFormationTree(tree);
  const ext = options.extension;
  const report = [...context.report];
  if ((context.generatedIds ?? 0) > 0) {
    report.push({
      code: "id-generated",
      count: context.generatedIds,
      message: "输入缺少稳定节点 ID，已按路径确定性实例化并记录映射",
    });
  }
  if ((context.createdEquipment?.length ?? 0) > 0) {
    report.push({
      code: "equipment-created",
      count: context.createdEquipment!.length,
      message: "目录缺失的装备名称已创建确定性目录项并记录映射",
      detail: context.createdEquipment!.join(", "),
    });
  }
  const catalog = context.catalog;
  const document: FormationDocument = {
    schemaVersion: 2,
    documentId: options.documentId,
    root_id: tree.root_id,
    nodes: tree.nodes,
    metadata: {
      ...(isPlainObject(ext?.metadata) ? structuredClone(ext.metadata) : {}),
      title: name,
      importedFormat: format,
    },
    ...(Object.keys(catalog.equip).length > 0
      ? {
          equipmentCatalogRef: {
            kind: "equipment-catalog",
            id: "imported-equipment-catalog",
            version: catalog.version,
            digest: digestOf(catalog),
            source: "import",
          },
        }
      : {}),
  };
  if (isPlainObject(ext?.ideal)) {
    const ideal = structuredClone(ext.ideal) as unknown as FormationTree;
    if (Array.isArray(ideal.nodes) && typeof ideal.root_id === "string") {
      validateFormationTree(ideal);
      document.ideal = ideal;
    }
  }
  if (isPlainObject(ext?.metadata) && typeof ext.metadata.notice === "string") {
    document.metadata = { ...document.metadata, notice: ext.metadata.notice } as Record<string, unknown>;
  }
  return {
    document,
    name,
    sourceFormat: format,
    idMapping: { ...context.idMapping },
    equipmentMapping: { ...context.equipmentMapping },
    lossReport: mergeReportItems(report),
  };
}

export function baseContext(
  format: OrbatFormat,
  options: OrbatImportOptions,
  catalog: EquipmentCatalog | undefined,
  templates: TemplateLibrary | undefined,
): { context: ParseContext; catalog: EquipmentCatalog; templates?: TemplateLibrary } {
  const baseCatalog = catalog ? normalizeEquipmentCatalog(catalog) : { version: 1, equip: {} };
  const context: ParseContext = {
    catalog: baseCatalog,
    equipmentMapping: {},
    idMapping: {},
    report: [],
    usedEquipmentNames: new Set(),
    idPrefix: options.idPrefix ?? "imp",
    side: options.side ?? "blue",
    ...(options.system ? { system: options.system } : {}),
    ...(options.country ? { country: options.country } : {}),
    ...(options.templates ? {} : {}),
  };
  void format;
  return { context, catalog: baseCatalog, ...(templates ? { templates } : {}) };
}

