import {
  FormationError,
  type FormationNode,
} from "../formations/model.js";
import type { Side } from "../model/types.js";
import {
  asSide,
  convertEquipment,
  extractNodeEvidence,
  isPlainObject,
  normalizeBranch,
  normalizeExtensionMetadata,
  own,
  quantityFromRaw,
  resolveNodeEchelon,
  sourceFromEvidence,
  type ParseContext,
} from "./interop-normalize.js";
import type { OrbatImportOptions } from "./interop-types.js";

function slug(value: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return cleaned || "orbat";
}

export interface ParseTreeOptions {
  context: ParseContext;
  documentId: string;
  name: string;
  extension?: Record<string, unknown>;
  options: OrbatImportOptions;
}

export function parseNestedTree(input: unknown, parentId: string | null, path: string, options: ParseTreeOptions): {
  rootId: string | null;
  nodes: FormationNode[];
} {
  const { context, options: importOptions } = options;
  if (!isPlainObject(input)) throw new FormationError("INVALID_OPERATION", `编制节点必须是对象：${path}`);
  const evidence = extractNodeEvidence(input);
  const extension = evidence.extension;
  const externalId =
    (typeof input.id === "string" && input.id.trim() ? input.id : undefined) ??
    (typeof input.nodeId === "string" && input.nodeId.trim() ? input.nodeId : undefined) ??
    (typeof extension?.id === "string" && extension.id.trim() ? extension.id : undefined);
  let id: string;
  if (externalId) {
    if (Object.values(context.idMapping).includes(externalId)) {
      throw new FormationError("DUPLICATE_FORMATION_NODE", `导入节点 ID 重复：${externalId}`, externalId);
    }
    id = externalId;
    context.idMapping[externalId] = id;
  } else {
    let candidate = `${context.idPrefix}-${slug(path).replace(/-/g, "-")}`;
    let index = 1;
    const used = new Set(Object.values(context.idMapping));
    while (used.has(candidate)) candidate = `${context.idPrefix}-${slug(path)}-${index++}`;
    id = candidate;
    context.idMapping[path] = id;
    context.generatedIds = (context.generatedIds ?? 0) + 1;
  }
  if (context.idMapping[path] === undefined) {
    context.idMapping[path] = id;
  }
  const echelon = resolveNodeEchelon(input.echelon, extension);
  const rawType = typeof input.type === "string" ? input.type : undefined;
  const rawBranch = typeof input.branch === "string" ? input.branch : undefined;
  const branchInfo = extension
    ? {
        ...(typeof extension.branch === "string" ? { branch: extension.branch } : {}),
        ...(typeof extension.type === "string" ? { type: extension.type } : {}),
      }
    : normalizeBranch(rawType, rawBranch);
  const personnelRaw = own(input, "personnel") ?? (isPlainObject(input.direct) ? input.direct.personnel : undefined);
  const personnel = quantityFromRaw(personnelRaw, evidence.personnel, context, `${path}/personnel`);
  const directNode = isPlainObject(input.direct) ? input.direct : undefined;
  const rawEquipment = directNode && directNode.equipment !== undefined
    ? directNode.equipment
    : own(input, "equipment");
  const converted = convertEquipment(rawEquipment, context);
  const metadata: Record<string, unknown> = normalizeExtensionMetadata(extension?.metadata) ?? {};
  if (evidence.custom && metadata.custom === undefined) metadata.custom = evidence.custom;
  if (isPlainObject(input.custom) && metadata.custom === undefined && evidence.custom === undefined) {
    const cleaned: Record<string, unknown> = {};
    for (const key of Object.keys(input.custom)) {
      if (key === "orbat" || key === "dashtofulda") continue;
      cleaned[key] = structuredClone(input.custom[key]);
    }
    if (Object.keys(cleaned).length > 0) metadata.custom = cleaned;
  }
  if (typeof input.personnelMax === "number") metadata.personnelMax = input.personnelMax;
  if (converted.equipmentMax && Object.keys(converted.equipmentMax).length > 0) {
    metadata.equipmentMax = converted.equipmentMax;
  }
  const source = sourceFromEvidence(evidence, extension);
  const side: Side = asSide(extension?.side ?? input.side, context.side);
  const node: FormationNode = {
    id,
    parent_id: parentId,
    name: typeof input.name === "string" && input.name.trim() ? input.name : id,
    ...(typeof extension?.shortName === "string" ? { short_name: extension.shortName } : {}),
    ...(typeof extension?.callsign === "string" ? { callsign: extension.callsign } : {}),
    side,
    ...(typeof extension?.system === "string" ? { system: extension.system } : context.system ? { system: context.system } : {}),
    ...(typeof extension?.country === "string" ? { country: extension.country } : context.country ? { country: context.country } : {}),
    ...(echelon ? { echelon } : {}),
    ...branchInfo,
    ...(input.symbol !== undefined && isPlainObject(input.symbol) ? { symbol: structuredClone(input.symbol) as FormationNode["symbol"] } : {}),
    direct: { personnel, equipment: converted.quantities },
    ...(typeof extension?.templateId === "string"
      ? { template_id: extension.templateId }
      : typeof input.template_id === "string" ? { template_id: input.template_id } : {}),
    ...(source ? { source } : {}),
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    ...(input.layout === "h" || input.layout === "v" ? { layout: input.layout } : {}),
  };
  void importOptions;
  const nodes: FormationNode[] = [node];
  const rawChildren = own(input, "children");
  if (rawChildren !== undefined && !Array.isArray(rawChildren)) {
    throw new FormationError("INVALID_OPERATION", `节点 ${path} 的 children 必须是数组`);
  }
  const children = (rawChildren as unknown[] | undefined) ?? [];
  for (let index = 0; index < children.length; index += 1) {
    const childResult = parseNestedTree(children[index], id, `${path}.${index}`, options);
    nodes.push(...childResult.nodes);
  }
  return { rootId: id, nodes };
}

