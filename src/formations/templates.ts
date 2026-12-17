import type { Logger } from "../logging/logger.js";
import { FormationError, type FormationNode, type FormationSource, type FormationTree } from "./model.js";
import { remapSubtree, collectSubtreeNodes } from "./subtree.js";
import { validateFormationTree } from "./validate.js";
import type { Side } from "../model/types.js";

export interface FormationTemplate {
  id: string;
  name: string;
  version: number;
  source?: FormationSource;
  tree: FormationTree;
  metadata?: Record<string, unknown>;
}

export interface TemplateLibrary {
  version: number;
  templates: Record<string, FormationTemplate>;
}

export function normalizeTemplateLibrary(raw: unknown): TemplateLibrary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new FormationError("INVALID_TEMPLATE", "模板库必须是对象");
  }
  const input = raw as Record<string, unknown>;
  const rawTemplates = input.templates ?? input.items;
  if (!rawTemplates || typeof rawTemplates !== "object" || Array.isArray(rawTemplates)) {
    throw new FormationError("INVALID_TEMPLATE", "模板库缺少 templates/items 映射");
  }
  const templates: Record<string, FormationTemplate> = {};
  for (const key of Object.keys(rawTemplates).sort()) {
    const rawItem = (rawTemplates as Record<string, unknown>)[key];
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      throw new FormationError("INVALID_TEMPLATE", `模板 ${key} 必须是对象`);
    }
    const item = rawItem as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : key;
    if (id !== key) throw new FormationError("INVALID_TEMPLATE", `模板键与 id 不一致：${key}`);
    const name = typeof item.name === "string" && item.name.trim() ? item.name : key;
    const tree = (item.tree ?? item.root) as FormationTree | undefined;
    if (!tree || !Array.isArray(tree.nodes)) {
      throw new FormationError("INVALID_TEMPLATE", `模板 ${key} 缺少 tree`);
    }
    try {
      validateFormationTree(tree);
    } catch (error) {
      throw new FormationError(
        "INVALID_TEMPLATE",
        `模板 ${key} 结构无效：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    templates[id] = {
      id,
      name,
      version: typeof item.version === "number" ? item.version : 1,
      ...(item.source ? { source: structuredClone(item.source) as FormationSource } : {}),
      tree: structuredClone(tree),
      ...(item.metadata && typeof item.metadata === "object"
        ? { metadata: structuredClone(item.metadata as Record<string, unknown>) }
        : {}),
    };
  }
  return {
    version: typeof input.version === "number" ? input.version : 1,
    templates,
  };
}

export interface InstantiateTemplateOptions {
  side?: Side;
  system?: string;
  country?: string;
  rootParentId?: string | null;
  rootName?: string;
  idPrefix?: string;
  idFactory?: (oldId: string, index: number) => string;
  source?: FormationSource;
  templateId?: string;
  existingIds?: ReadonlySet<string>;
}

export interface InstantiatedTemplate {
  tree: FormationTree;
  rootId: string;
  idMap: Record<string, string>;
}

export function instantiateTemplate(
  template: FormationTemplate,
  options: InstantiateTemplateOptions = {},
  logger?: Logger,
): InstantiatedTemplate {
  validateFormationTree(template.tree);
  const sourceNodes = collectSubtreeNodes(template.tree, template.tree.root_id);
  const remapped = remapSubtree(sourceNodes, {
    rootParentId: null,
    ...(options.idFactory ? { idFactory: options.idFactory } : {}),
    ...(options.idPrefix ? { idPrefix: options.idPrefix } : {}),
    ...(options.rootName ? { rootName: options.rootName } : {}),
    existingIds: options.existingIds ?? new Set<string>(),
    nodeOverrides: (node) => {
      const patch: Partial<FormationNode> = {};
      if (options.side !== undefined) patch.side = options.side;
      if (options.system !== undefined) patch.system = options.system;
      if (options.country !== undefined) patch.country = options.country;
      patch.template_id = options.templateId ?? template.id;
      if (options.source !== undefined) patch.source = structuredClone(options.source);
      else if (template.source) patch.source = structuredClone(template.source);
      if (node.template_id) patch.template_id = node.template_id;
      return patch;
    },
  });
  const reverseMap = new Map(Object.entries(remapped.idMap).map(([oldId, newId]) => [newId, oldId]));
  for (const node of remapped.nodes) {
    const templateNodeId = reverseMap.get(node.id);
    if (templateNodeId) {
      node.metadata = { ...(node.metadata ?? {}), templateNodeId };
    }
  }
  const tree: FormationTree = { root_id: remapped.rootId, nodes: remapped.nodes };
  validateFormationTree(tree);
  if (options.rootParentId !== undefined && options.rootParentId !== null) {
    tree.nodes.find((node) => node.id === remapped.rootId)!.parent_id = options.rootParentId;
  }
  logger?.info("formation.instantiated", {
    operation: "formation",
    result: "ok",
    counts: { nodes: tree.nodes.length, templates: 1 },
  });
  return { tree, rootId: remapped.rootId, idMap: remapped.idMap };
}

export function findTemplate(library: TemplateLibrary, templateId: string): FormationTemplate {
  const template = Object.prototype.hasOwnProperty.call(library.templates, templateId)
    ? library.templates[templateId]
    : undefined;
  if (!template) throw new FormationError("INVALID_TEMPLATE", `模板不存在：${templateId}`);
  return template;
}
