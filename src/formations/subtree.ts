import { FormationError, type FormationNode, type FormationTree } from "./model.js";
import { validateFormationTree } from "./validate.js";

export function buildChildrenMap(tree: FormationTree): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (node.parent_id) {
      const list = children.get(node.parent_id) ?? [];
      list.push(node.id);
      children.set(node.parent_id, list);
    }
  }
  return children;
}

export function collectSubtreeNodes(tree: FormationTree, nodeId: string): FormationNode[] {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  const children = buildChildrenMap(tree);
  const ordered: FormationNode[] = [];
  const stack = [nodeId];
  while (stack.length) {
    const current = stack.pop()!;
    const node = nodes.get(current);
    if (!node) continue;
    ordered.push(node);
    const childIds = children.get(current) ?? [];
    for (let i = childIds.length - 1; i >= 0; i -= 1) {
      const childId = childIds[i];
      if (childId) stack.push(childId);
    }
  }
  return ordered;
}

export interface RemapSubtreeOptions {
  rootParentId: string | null;
  idFactory?: (oldId: string, index: number) => string;
  idPrefix?: string;
  rootName?: string;
  rootOverrides?: Partial<FormationNode>;
  nodeOverrides?: (node: FormationNode) => Partial<FormationNode>;
  existingIds?: ReadonlySet<string>;
}

export interface RemapSubtreeResult {
  nodes: FormationNode[];
  rootId: string;
  idMap: Record<string, string>;
}

/** 复制子树并重建全部节点 ID；原树与模板不被修改。 */
export function remapSubtree(sourceNodes: FormationNode[], options: RemapSubtreeOptions): RemapSubtreeResult {
  if (sourceNodes.length === 0) {
    throw new FormationError("INVALID_OPERATION", "子树为空");
  }
  const root = sourceNodes[0]!;
  const used = new Set(options.existingIds ?? []);
  const idMap: Record<string, string> = {};
  const prefix = options.idPrefix ?? "inst";
  sourceNodes.forEach((node, index) => {
    if (Object.prototype.hasOwnProperty.call(idMap, node.id)) {
      throw new FormationError("DUPLICATE_FORMATION_NODE", `子树节点 ID 重复：${node.id}`, node.id);
    }
    let newId = options.idFactory
      ? options.idFactory(node.id, index)
      : index === 0
        ? options.idPrefix ?? `${prefix}-root`
        : `${prefix}-${index}`;
    if (!newId || used.has(newId)) {
      throw new FormationError("DUPLICATE_FORMATION_NODE", `生成的新节点 ID 冲突：${newId || "(空)"}`, node.id);
    }
    used.add(newId);
    idMap[node.id] = newId;
  });
  const rootId = idMap[root.id]!;
  const nodes = sourceNodes.map((node) => {
    const mappedParent = node === root || node.parent_id === null ? options.rootParentId : idMap[node.parent_id];
    if (mappedParent === undefined) {
      throw new FormationError("UNKNOWN_FORMATION_PARENT", `子树父节点映射缺失：${node.parent_id}`, node.id);
    }
    const copy = structuredClone(node);
    copy.id = idMap[node.id]!;
    copy.parent_id = mappedParent;
    if (node.id === root.id && options.rootName !== undefined) copy.name = options.rootName;
    const overrides = node.id === root.id ? options.rootOverrides : undefined;
    const nodeOverrides = options.nodeOverrides?.(copy);
    Object.assign(copy, nodeOverrides ?? {}, overrides ?? {});
    return copy;
  });
  return { nodes, rootId, idMap };
}

export function extractSubtree(tree: FormationTree, nodeId: string): FormationTree {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  const collected = collectSubtreeNodes(tree, nodeId).map((node) => {
    const copy = structuredClone(node);
    if (copy.id === nodeId) copy.parent_id = null;
    return copy;
  });
  return { root_id: nodeId, nodes: collected };
}
