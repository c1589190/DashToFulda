import {
  mergeEquipmentCatalogs,
  normalizeEquipmentCatalog,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import { summarizeNode } from "../formations/summary.js";
import { validateFormationTree } from "../formations/validate.js";
import type { FormationDocument } from "../formations/model.js";
import {
  normalizeTemplateLibrary,
  type TemplateLibrary,
} from "../formations/templates.js";
import type {
  InteropReportItem,
  OrbatExportOptions,
  OrbatExportResult,
} from "./interop-types.js";
import {
  buildTreeExport,
  catalogToUpstream,
} from "./interop-export-node.js";

export function compatLossReport(
  documents: FormationDocument[],
  catalog: EquipmentCatalog | undefined,
  templates: TemplateLibrary | undefined,
  format: "mil-org" | "mil-bundle",
): InteropReportItem[] {
  const losses: InteropReportItem[] = [];
  let nodeCount = 0;
  let extensionFields = 0;
  let evidenceFields = 0;
  let idealNodes = 0;
  for (const document of documents) {
    for (const node of document.nodes) {
      nodeCount += 1;
      if (node.metadata || node.source || node.short_name || node.callsign || node.template_id) extensionFields += 1;
      if (node.direct.personnel.status !== "known" || Object.values(node.direct.equipment ?? {}).some((item) => item.status !== "known")) {
        evidenceFields += 1;
      }
    }
    if (document.ideal) idealNodes += document.ideal.nodes.length;
  }
  losses.push({
    code: "internal-node-ids",
    count: nodeCount,
    message: "Army_Editor 不原生保存内部节点 ID；本次通过 custom.dashtofulda 扩展保留，上游编辑器不保证保留未知扩展字段",
  });
  if (extensionFields > 0) {
    losses.push({
      code: "extension-metadata",
      count: extensionFields,
      message: "来源、简称代号、模板引用与扩展元数据写入 custom 扩展，上游不保证往返保留",
    });
  }
  if (evidenceFields > 0) {
    losses.push({
      code: "evidence-metadata",
      count: evidenceFields,
      message: "未知、估算、歧义与来源证据写入 custom.orbat/装备项 orbat，上游不保证保留",
    });
  }
  if (idealNodes > 0 || templates) {
    losses.push({
      code: "templates",
      count: idealNodes || Object.keys(templates?.templates ?? {}).length,
      message: "标准编制/模板非 Army_Editor 原生字段，仅保存在 dashToFulda 扩展中",
    });
  }
  const catalogItems = Object.keys(catalog?.equip ?? {}).length;
  if (catalogItems > 0) {
    losses.push({
      code: "equipment-catalog",
      count: catalogItems,
      message: format === "mil-org"
        ? "mil-org 不原生包含装备目录，仅通过 dashToFulda 扩展保留"
        : "装备目录写入标准 equip 字段与 dashToFulda 扩展，别名仅扩展保留",
    });
    const aliasCount = Object.values(catalog?.equip ?? {}).reduce((sum, item) => sum + (item.aliases?.length ?? 0), 0);
    if (aliasCount > 0) {
      losses.push({
        code: "equipment-aliases",
        count: aliasCount,
        message: "上游装备库没有别名概念，别名仅在 dashToFulda 扩展中保留",
      });
    }
  }
  losses.push({
    code: "history",
    message: "兼容文件不包含修订历史、事务序列或运行诊断",
  });
  return losses.sort((left, right) => left.code.localeCompare(right.code));
}

export function extensionPayload(
  document: FormationDocument,
  catalog: EquipmentCatalog | undefined,
  templates: TemplateLibrary | undefined,
): Record<string, unknown> {
  return {
    version: 1,
    documentId: document.documentId ?? document.root_id,
    schemaVersion: 2,
    ...(document.ideal ? { ideal: structuredClone(document.ideal) } : {}),
    ...(document.metadata ? { metadata: structuredClone(document.metadata) } : {}),
    ...(document.equipmentCatalogRef ? { equipmentCatalogRef: document.equipmentCatalogRef } : {}),
    ...(document.templatesRef ? { templatesRef: document.templatesRef } : {}),
    ...(catalog && Object.keys(catalog.equip).length ? { equipmentCatalog: structuredClone(catalog) } : {}),
    ...(templates ? { templates: structuredClone(templates) } : {}),
  };
}

export function exportOrbatNative(
  document: FormationDocument,
  options: OrbatExportOptions = {},
): OrbatExportResult {
  validateFormationTree(document);
  if (document.ideal) validateFormationTree(document.ideal);
  const payload = {
    format: "orbat-native-v2",
    schemaVersion: 2,
    document: structuredClone(document),
    ...(options.catalog ? { equipmentCatalog: structuredClone(options.catalog) } : {}),
    ...(options.templates ? { templates: structuredClone(options.templates) } : {}),
  };
  return { format: "native", payload, lossReport: [] };
}

export function exportOrbatMilOrg(
  document: FormationDocument,
  options: OrbatExportOptions = {},
): OrbatExportResult {
  validateFormationTree(document);
  if (document.ideal) validateFormationTree(document.ideal);
  const catalog = options.catalog ? normalizeEquipmentCatalog(options.catalog) : undefined;
  const templates = options.templates ? normalizeTemplateLibrary(options.templates) : undefined;
  const summary = summarizeNode(document, document.root_id, catalog ? { catalog } : {});
  const name = options.name ?? (typeof document.metadata?.title === "string" ? document.metadata.title : document.documentId ?? "编制");
  const extension = extensionPayload(document, catalog, templates);
  const payload = {
    kind: "mil-org",
    version: 1,
    app: "DashToFulda",
    time: options.now ?? Date.now(),
    name,
    personnel: summary.personnel.total,
    equipTotal: Object.values(summary.equipment).reduce((sum, item) => sum + item.total, 0),
    data: buildTreeExport(document, document.root_id, catalog),
    dashToFulda: extension,
  };
  return { format: "mil-org", payload, lossReport: compatLossReport([document], catalog, templates, "mil-org") };
}

export function exportOrbatMilBundle(
  documents: FormationDocument[],
  options: OrbatExportOptions = {},
): OrbatExportResult {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error("mil-bundle 至少需要一份编制");
  }
  const catalog = options.catalog ? normalizeEquipmentCatalog(options.catalog) : undefined;
  const templates = options.templates ? normalizeTemplateLibrary(options.templates) : undefined;
  const time = options.now ?? Date.now();
  const saves: Record<string, unknown> = {};
  for (const document of documents) {
    validateFormationTree(document);
    if (document.ideal) validateFormationTree(document.ideal);
    const summary = summarizeNode(document, document.root_id, catalog ? { catalog } : {});
    const baseName =
      options.name ??
      (typeof document.metadata?.title === "string" ? document.metadata.title : undefined) ??
      document.documentId ??
      "编制";
    let saveName = baseName;
    let index = 2;
    while (Object.prototype.hasOwnProperty.call(saves, saveName)) saveName = `${baseName} (${index++})`;
    saves[saveName] = {
      data: buildTreeExport(document, document.root_id, catalog),
      time,
      personnel: summary.personnel.total,
      equipTotal: Object.values(summary.equipment).reduce((sum, item) => sum + item.total, 0),
      dashToFulda: extensionPayload(document, undefined, undefined),
    };
  }
  const payload = {
    kind: "mil-bundle",
    version: 1,
    app: "DashToFulda",
    time,
    saves,
    equip: catalogToUpstream(catalog),
    ...(catalog || templates
      ? {
          dashToFulda: {
            version: 1,
            ...(catalog ? { equipmentCatalog: structuredClone(catalog) } : {}),
            ...(templates ? { templates: structuredClone(templates) } : {}),
          },
        }
      : {}),
  };
  return { format: "mil-bundle", payload, lossReport: compatLossReport(documents, catalog, templates, "mil-bundle") };
}

export function exportOrbat(
  documents: FormationDocument | FormationDocument[],
  format: "native" | "mil-org" | "mil-bundle",
  options: OrbatExportOptions = {},
): OrbatExportResult {
  const list = Array.isArray(documents) ? documents : [documents];
  if (format === "native") {
    if (list.length !== 1) throw new Error("原生导出一次仅支持单份编制");
    return exportOrbatNative(list[0]!, options);
  }
  if (format === "mil-org") {
    if (list.length !== 1) throw new Error("mil-org 一次仅支持单份编制");
    return exportOrbatMilOrg(list[0]!, options);
  }
  return exportOrbatMilBundle(list, options);
}

export { mergeEquipmentCatalogs };
