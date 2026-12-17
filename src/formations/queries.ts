import {
  FormationError,
  type FormationNode,
  type FormationTree,
} from "./model.js";
import { normalizeEchelon } from "./echelon.js";
import { buildChildrenMap, collectSubtreeNodes, extractSubtree } from "./subtree.js";
import { validateFormationTree } from "./validate.js";

export function getFormationNode(tree: FormationTree, nodeId: string): FormationNode {
  const nodes = validateFormationTree(tree);
  const node = nodes.get(nodeId);
  if (!node) throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  return node;
}

/** 返回从根到直接上级的祖先路径（不含自身）。 */
export function getAncestors(tree: FormationTree, nodeId: string): FormationNode[] {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  const path: FormationNode[] = [];
  let cursor = nodes.get(nodeId)?.parent_id ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = nodes.get(cursor);
    if (!parent) break;
    path.unshift(parent);
    cursor = parent.parent_id;
  }
  return path;
}

export function getDirectChildren(tree: FormationTree, nodeId: string): FormationNode[] {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  return tree.nodes.filter((node) => node.parent_id === nodeId);
}

/** 返回全部后代（不含自身），按先序排列。 */
export function getDescendants(tree: FormationTree, nodeId: string): FormationNode[] {
  return collectSubtreeNodes(tree, nodeId).slice(1);
}

/** 返回包含自身的完整子树节点。 */
export function getSubtreeNodes(tree: FormationTree, nodeId: string): FormationNode[] {
  return collectSubtreeNodes(tree, nodeId);
}

export function getSubtree(tree: FormationTree, nodeId: string): FormationTree {
  return extractSubtree(tree, nodeId);
}

export function queryByEchelon(tree: FormationTree, echelon: string, rootId?: string): FormationNode[] {
  const normalized = normalizeEchelon(echelon);
  const scope = rootId ? new Set(collectSubtreeNodes(tree, rootId).map((node) => node.id)) : null;
  validateFormationTree(tree);
  return tree.nodes
    .filter((node) => node.echelon === normalized && (!scope || scope.has(node.id)))
    .map((node) => node);
}

export const queryByLevel = queryByEchelon;

export function getChildrenMap(tree: FormationTree): Map<string, string[]> {
  validateFormationTree(tree);
  return buildChildrenMap(tree);
}
