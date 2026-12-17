import {
  FormationError,
  type FormationDocument,
  type FormationTree,
} from "../formations/model.js";
import { validateFormationTree } from "../formations/validate.js";
import {
  normalizeEquipmentCatalog,
} from "../formations/equipment.js";
import {
  normalizeExtensionMetadata,
  isPlainObject,
  parseJsonIfString,
  type ParseContext,
} from "./interop-normalize.js";
import type {
  ImportedOrbatDocument,
  InteropReportItem,
  OrbatFormat,
  OrbatImportOptions,
  OrbatImportResult,
} from "./interop-types.js";
import {
  baseContext,
  collectCatalogs,
  collectTemplates,
  detectFormat,
  extensionFromWrapper,
  finalizeDocument,
  mergeReportItems,
} from "./interop-import-support.js";
import { parseNestedTree } from "./interop-import-tree.js";

function slug(value: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return cleaned || "orbat";
}

function importNative(payload: Record<string, unknown>, options: OrbatImportOptions): OrbatImportResult {
  const isWrapped = payload.format === "orbat-native-v2";
  const rawDocument = (isWrapped ? payload.document : payload) as unknown as FormationDocument;
  const document = structuredClone(rawDocument);
  validateFormationTree(document);
  if (document.schemaVersion === undefined) document.schemaVersion = 2;
  if (document.ideal) validateFormationTree(document.ideal);
  const catalog = collectCatalogs(payload, [options.catalog]);
  const templates = collectTemplates(payload, [options.templates]);
  const name = options.name ?? (typeof document.metadata?.title === "string" ? document.metadata.title : document.documentId ?? "原生编制");
  const idMapping: Record<string, string> = {};
  for (const node of document.nodes) idMapping[node.id] = node.id;
  return {
    format: "native",
    documents: [
      {
        document,
        name,
        sourceFormat: "native",
        idMapping,
        equipmentMapping: {},
        lossReport: [],
      },
    ],
    ...(catalog ? { catalog } : {}),
    ...(templates ? { templates } : {}),
    idMapping,
    equipmentMapping: {},
    lossReport: [],
  };
}

function importMilOrg(payload: Record<string, unknown>, options: OrbatImportOptions): OrbatImportResult {
  if (!isPlainObject(payload.data)) {
    throw new FormationError("INVALID_OPERATION", "mil-org.data 必须是编制树");
  }
  const wrapperExt = extensionFromWrapper(payload);
  const catalog = collectCatalogs(payload, [options.catalog]);
  const templates = collectTemplates(payload, [options.templates]);
  const name = options.name ?? (typeof payload.name === "string" && payload.name ? payload.name : "导入编制");
  const { context, catalog: baseCatalog } = baseContext("mil-org", options, catalog, templates);
  if (wrapperExt && isPlainObject(wrapperExt.evidence)) void wrapperExt.evidence;
  const documentId =
    options.documentId ??
    (typeof wrapperExt?.documentId === "string" ? wrapperExt.documentId : `import-${slug(name)}`);
  const parsed = parseNestedTree(payload.data, null, "root", {
    context,
    documentId,
    name,
    ...(wrapperExt ? { extension: wrapperExt } : {}),
    options,
  });
  if (!parsed.rootId) throw new FormationError("INVALID_OPERATION", "mil-org 编制树为空");
  const result = finalizeDocument(
    "mil-org",
    name,
    { root_id: parsed.rootId, nodes: parsed.nodes },
    { context, documentId, name, ...(wrapperExt ? { extension: wrapperExt } : {}), options },
    context,
  );
  const finalCatalog = context.catalog;
  return {
    format: "mil-org",
    documents: [result],
    ...(Object.keys(finalCatalog.equip).length ? { catalog: finalCatalog } : {}),
    ...(templates ? { templates } : {}),
    idMapping: result.idMapping,
    equipmentMapping: result.equipmentMapping,
    lossReport: result.lossReport,
  };
}

function importMilBundle(payload: Record<string, unknown>, options: OrbatImportOptions): OrbatImportResult {
  if (!isPlainObject(payload.saves) || Object.keys(payload.saves).length === 0) {
    throw new FormationError("INVALID_OPERATION", "mil-bundle.saves 必须是非空对象");
  }
  const catalog = collectCatalogs(payload, [options.catalog]);
  const templates = collectTemplates(payload, [options.templates]);
  const topExtension = extensionFromWrapper(payload);
  if (topExtension && isPlainObject(topExtension.templates)) void topExtension.templates;
  const documents: ImportedOrbatDocument[] = [];
  let workingCatalog = catalog;
  let workingTemplates = templates;
  for (const saveName of Object.keys(payload.saves)) {
    const save = payload.saves[saveName];
    let treeInput: unknown = save;
    let saveExtension: Record<string, unknown> | undefined;
    if (isPlainObject(save)) {
      if (isPlainObject(save.data)) treeInput = save.data;
      if (isPlainObject(save.dashToFulda)) saveExtension = save.dashToFulda;
    }
    if (!isPlainObject(treeInput)) {
      throw new FormationError("INVALID_OPERATION", `mil-bundle.saves.${saveName} 必须是编制树`);
    }
    workingCatalog = collectCatalogs(payload, [workingCatalog, isPlainObject(save) ? save.equip : undefined]);
    const { context } = baseContext("mil-bundle", options, workingCatalog, workingTemplates);
    if (!context) continue;
    const documentId =
      options.documentId ??
      (typeof saveExtension?.documentId === "string" ? saveExtension.documentId : `import-${slug(saveName)}`);
    const name = options.name ?? saveName;
    const parsed = parseNestedTree(treeInput, null, "root", {
      context,
      documentId,
      name,
      ...(saveExtension ? { extension: saveExtension } : {}),
      options,
    });
    if (!parsed.rootId) throw new FormationError("INVALID_OPERATION", `saves.${saveName} 编制树为空`);
    const result = finalizeDocument(
      "mil-bundle",
      name,
      { root_id: parsed.rootId, nodes: parsed.nodes },
      { context, documentId, name, ...(saveExtension ? { extension: saveExtension } : {}), options },
      context,
    );
    documents.push(result);
    workingCatalog = context.catalog;
  }
  const mergedIds: Record<string, string> = {};
  const mergedEquipment: Record<string, string> = {};
  const report: InteropReportItem[] = [];
  for (const doc of documents) {
    for (const [key, value] of Object.entries(doc.idMapping)) {
      mergedIds[`${doc.name}:${key}`] = value;
    }
    Object.assign(mergedEquipment, doc.equipmentMapping);
    report.push(...doc.lossReport);
  }
  return {
    format: "mil-bundle",
    documents,
    ...(workingCatalog && Object.keys(workingCatalog.equip).length ? { catalog: workingCatalog } : {}),
    ...(workingTemplates ? { templates: workingTemplates } : {}),
    idMapping: mergedIds,
    equipmentMapping: mergedEquipment,
    lossReport: mergeReportItems(report),
  };
}

function importRawDocument(
  payload: Record<string, unknown>,
  format: "raw-tree" | "nested-native",
  options: OrbatImportOptions,
): OrbatImportResult {
  const catalog = collectCatalogs(payload, [options.catalog]);
  const templates = collectTemplates(payload, [options.templates]);
  const { context } = baseContext(format, options, catalog, templates);
  const wrapperExt = payload.format === "orbat-native-v1" ? extensionFromWrapper(payload) : undefined;
  const name = options.name ?? (typeof payload.name === "string" && format === "nested-native" ? payload.name : "导入编制");
  const documentId =
    options.documentId ??
    (typeof payload.documentId === "string" ? payload.documentId : undefined) ??
    (typeof wrapperExt?.documentId === "string" ? wrapperExt.documentId : `import-${slug(name)}`);
  const treeInput = payload.format === "orbat-native-v1" && isPlainObject(payload.root)
    ? payload.root
    : isPlainObject(payload.root)
      ? payload.root
      : isPlainObject(payload.data)
        ? payload.data
        : payload;
  if (format === "nested-native" && isPlainObject(treeInput) && treeInput.name === undefined && typeof treeInput.nodeId !== "string" && !Array.isArray(treeInput.children)) {
    throw new FormationError("INVALID_OPERATION", "嵌套编制缺少根节点");
  }
  const parsed = parseNestedTree(treeInput, null, "root", {
    context,
    documentId,
    name,
    ...(wrapperExt ? { extension: wrapperExt } : {}),
    options,
  });
  if (!parsed.rootId) throw new FormationError("INVALID_OPERATION", "编制树为空");
  const result = finalizeDocument(
    format,
    name,
    { root_id: parsed.rootId, nodes: parsed.nodes },
    { context, documentId, name, ...(wrapperExt ? { extension: wrapperExt } : {}), options },
    context,
  );
  const finalCatalog = context.catalog;
  return {
    format,
    documents: [result],
    ...(Object.keys(finalCatalog.equip).length ? { catalog: finalCatalog } : {}),
    ...(templates ? { templates } : {}),
    idMapping: result.idMapping,
    equipmentMapping: result.equipmentMapping,
    lossReport: result.lossReport,
  };
}

export function importOrbatPayload(rawInput: unknown, options: OrbatImportOptions = {}): OrbatImportResult {
  const payload = parseJsonIfString(rawInput);
  if (!isPlainObject(payload)) throw new FormationError("INVALID_OPERATION", "导入内容必须是 JSON 对象");
  const format = detectFormat(payload);
  const result =
    format === "native" || format === "legacy-v1"
      ? importNative(payload, options)
      : format === "mil-org"
        ? importMilOrg(payload, options)
        : format === "mil-bundle"
          ? importMilBundle(payload, options)
          : importRawDocument(payload, format, options);
  const report = format === "legacy-v1"
    ? mergeReportItems([
        ...result.lossReport,
        { code: "legacy-v1-migrated", message: "旧版 FormationDocument 已按新模型读取并保留原有数量状态" },
      ])
    : result.lossReport;
  const logged = { ...result, lossReport: report };
  options.logger?.info("formation.imported", {
    operation: "formation",
    result: "ok",
    counts: {
      documents: logged.documents.length,
      nodes: logged.documents.reduce((sum, item) => sum + item.document.nodes.length, 0),
      reportItems: report.length,
    },
  });
  options.logger?.info("formation.validated", {
    operation: "formation",
    result: "ok",
    counts: {
      documents: logged.documents.length,
      nodes: logged.documents.reduce((sum, item) => sum + item.document.nodes.length, 0),
    },
  });
  return logged;
}
