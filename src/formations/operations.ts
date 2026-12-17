import { randomUUID } from "node:crypto";
import type { Logger } from "../logging/logger.js";
import {
  FormationError,
  type FormationDocument,
  type FormationNode,
  type FormationTree,
} from "./model.js";
import { collectSubtreeNodes, remapSubtree } from "./subtree.js";
import { validateFormationTree } from "./validate.js";
import { normalizeEchelon } from "./echelon.js";

function cloneDocument(tree: FormationTree): FormationTree {
  return structuredClone(tree);
}

function logValidationFailure(logger: Logger | undefined, error: unknown, operation: string, nodes: number): void {
  if (!logger) return;
  if (error instanceof FormationError) {
    logger.warn("formation.validation_failed", {
      operation: "formation",
      result: "failed",
      errorCode: error.code,
      counts: { operation: operation === "validate" ? 0 : 1, nodes, officialStateChanged: false },
    });
  }
}

function nextId(tree: FormationTree, prefix = "n"): string {
  const ids = new Set(tree.nodes.map((node) => node.id));
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const id = `${prefix}-${randomUUID().slice(0, 8)}`;
    if (!ids.has(id)) return id;
  }
  throw new FormationError("INVALID_OPERATION", "无法生成唯一节点 ID");
}

export function findFormationNode(tree: FormationTree, nodeId: string): FormationNode | undefined {
  return tree.nodes.find((node) => node.id === nodeId);
}

export interface CreateNodeInput extends Omit<FormationNode, "id" | "parent_id"> {
  id?: string;
  parent_id: string;
}

export function createNode<T extends FormationTree>(tree: T, input: CreateNodeInput, logger?: Logger): T {
  try {
    const nodes = validateFormationTree(tree);
    if (!nodes.has(input.parent_id)) {
      throw new FormationError("UNKNOWN_FORMATION_PARENT", `上级节点不存在：${input.parent_id}`);
    }
    const id = input.id ?? nextId(tree);
    if (nodes.has(id)) {
      throw new FormationError("DUPLICATE_FORMATION_NODE", `编制节点编号重复：${id}`, id);
    }
    const node: FormationNode = {
      ...structuredClone(input),
      id,
      parent_id: input.parent_id,
    };
    if (node.echelon) node.echelon = normalizeEchelon(node.echelon);
    const next = cloneDocument(tree) as T;
    next.nodes.push(node);
    validateFormationTree(next);
    logger?.info("formation.node_created", {
      operation: "formation",
      result: "ok",
      counts: { nodes: next.nodes.length },
    });
    return next;
  } catch (error) {
    logValidationFailure(logger, error, "create", tree.nodes.length);
    throw error;
  }
}

export function updateNode<T extends FormationTree>(
  tree: T,
  nodeId: string,
  patch: Partial<Omit<FormationNode, "id" | "parent_id">>,
  logger?: Logger,
): T {
  try {
    const nodes = validateFormationTree(tree);
    if (!nodes.has(nodeId)) {
      throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
    }
    const next = cloneDocument(tree) as T;
    const target = next.nodes.find((node) => node.id === nodeId)!;
    const update = structuredClone(patch);
    if (update.echelon) update.echelon = normalizeEchelon(update.echelon);
    Object.assign(target, update);
    validateFormationTree(next);
    logger?.info("formation.node_updated", {
      operation: "formation",
      result: "ok",
      counts: { nodes: next.nodes.length },
    });
    return next;
  } catch (error) {
    logValidationFailure(logger, error, "update", tree.nodes.length);
    throw error;
  }
}

export function deleteNode<T extends FormationTree>(
  tree: T,
  nodeId: string,
  options: { cascade?: boolean } = {},
  logger?: Logger,
): T {
  try {
    const nodes = validateFormationTree(tree);
    if (!nodes.has(nodeId)) {
      throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
    }
    if (nodeId === tree.root_id) {
      throw new FormationError("ROOT_NODE_PROTECTED", "不能删除编制根节点", nodeId);
    }
    const children = tree.nodes.filter((node) => node.parent_id === nodeId);
    if (children.length > 0 && !options.cascade) {
      throw new FormationError("HAS_CHILDREN", `节点 ${nodeId} 仍有下属，需显式级联删除`, nodeId);
    }
    const removeIds = new Set(
      options.cascade ? collectSubtreeNodes(tree, nodeId).map((node) => node.id) : [nodeId],
    );
    const next = cloneDocument(tree) as T;
    next.nodes = next.nodes.filter((node) => !removeIds.has(node.id));
    validateFormationTree(next);
    logger?.info("formation.node_deleted", {
      operation: "formation",
      result: "ok",
      counts: { removed: removeIds.size, nodes: next.nodes.length },
    });
    return next;
  } catch (error) {
    logValidationFailure(logger, error, "delete", tree.nodes.length);
    throw error;
  }
}

export function moveNode<T extends FormationTree>(
  tree: T,
  nodeId: string,
  newParentId: string,
  logger?: Logger,
): T {
  try {
    const nodes = validateFormationTree(tree);
    const node = nodes.get(nodeId);
    if (!node) throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
    if (nodeId === tree.root_id) throw new FormationError("ROOT_NODE_PROTECTED", "不能移动编制根节点", nodeId);
    const newParent = nodes.get(newParentId);
    if (!newParent) throw new FormationError("UNKNOWN_FORMATION_PARENT", `目标上级不存在：${newParentId}`, nodeId);
    if (newParentId === nodeId) throw new FormationError("CYCLE_MOVE", "不能移动到自身之下", nodeId);
    const descendants = new Set(collectSubtreeNodes(tree, nodeId).map((item) => item.id));
    if (descendants.has(newParentId)) {
      throw new FormationError("CYCLE_MOVE", "不能移动到自身后代之下", nodeId);
    }
    if (node.side && newParent.side && node.side !== newParent.side) {
      throw new FormationError("CROSS_SIDE_PARENT", "不能跨阵营调整永久隶属", nodeId);
    }
    const next = cloneDocument(tree) as T;
    next.nodes.find((item) => item.id === nodeId)!.parent_id = newParentId;
    validateFormationTree(next);
    logger?.info("formation.node_moved", {
      operation: "formation",
      result: "ok",
      counts: { nodes: next.nodes.length },
    });
    return next;
  } catch (error) {
    logValidationFailure(logger, error, "move", tree.nodes.length);
    throw error;
  }
}

export function attachSubtree<T extends FormationTree>(
  tree: T,
  subtree: FormationTree,
  parentId: string,
  logger?: Logger,
): T {
  try {
    const nodes = validateFormationTree(tree);
    validateFormationTree(subtree);
    if (!nodes.has(parentId)) {
      throw new FormationError("UNKNOWN_FORMATION_PARENT", `目标上级不存在：${parentId}`);
    }
    if (subtree.nodes[0] && subtree.nodes.some((node) => nodes.has(node.id))) {
      throw new FormationError("DUPLICATE_FORMATION_NODE", "挂接子树存在重复节点 ID");
    }
    const parent = nodes.get(parentId)!;
    const subRoot = subtree.nodes.find((node) => node.id === subtree.root_id)!;
    if (parent.side && subRoot.side && parent.side !== subRoot.side) {
      throw new FormationError("CROSS_SIDE_PARENT", "挂接子树阵营与上级不一致");
    }
    if (subtree.nodes.find((node) => node.id === subtree.root_id)?.parent_id !== null) {
      throw new FormationError("MULTIPLE_ROOTS", "挂接子树根节点必须无上级");
    }
    const cloned = structuredClone(subtree);
    cloned.nodes.find((node) => node.id === subtree.root_id)!.parent_id = parentId;
    const next = cloneDocument(tree) as T;
    next.nodes.push(...cloned.nodes);
    validateFormationTree(next);
    logger?.info("formation.subtree_attached", {
      operation: "formation",
      result: "ok",
      counts: { added: cloned.nodes.length, nodes: next.nodes.length },
    });
    return next;
  } catch (error) {
    logValidationFailure(logger, error, "attach", tree.nodes.length);
    throw error;
  }
}

export interface CloneSubtreeOptions {
  newParentId: string;
  idPrefix?: string;
  idFactory?: (oldId: string, index: number) => string;
  name?: string;
  source?: FormationNode["source"];
}

export function cloneSubtree<T extends FormationTree>(
  tree: T,
  sourceNodeId: string,
  options: CloneSubtreeOptions,
  logger?: Logger,
): { tree: T; rootId: string; idMap: Record<string, string> } {
  try {
    const nodes = validateFormationTree(tree);
    const source = nodes.get(sourceNodeId);
    if (!source) throw new FormationError("UNKNOWN_FORMATION_NODE", `被克隆节点不存在：${sourceNodeId}`, sourceNodeId);
    const parent = nodes.get(options.newParentId);
    if (!parent) {
      throw new FormationError("UNKNOWN_FORMATION_PARENT", `目标上级不存在：${options.newParentId}`);
    }
    if (source.side && parent.side && source.side !== parent.side) {
      throw new FormationError("CROSS_SIDE_PARENT", "克隆子树与目标上级阵营不一致");
    }
    const sourceNodes = collectSubtreeNodes(tree, sourceNodeId);
    const remapped = remapSubtree(sourceNodes, {
      rootParentId: options.newParentId,
      ...(options.idFactory ? { idFactory: options.idFactory } : {}),
      ...(options.idPrefix ? { idPrefix: options.idPrefix } : {}),
      ...(options.name ? { rootName: options.name } : {}),
      existingIds: new Set(tree.nodes.map((node) => node.id)),
      nodeOverrides: (node) =>
        options.source !== undefined ? { source: structuredClone(options.source) } : {},
    });
    const next = cloneDocument(tree) as T;
    next.nodes.push(...remapped.nodes);
    validateFormationTree(next);
    logger?.info("formation.subtree_cloned", {
      operation: "formation",
      result: "ok",
      counts: { cloned: remapped.nodes.length, nodes: next.nodes.length },
    });
    return { tree: next, rootId: remapped.rootId, idMap: remapped.idMap };
  } catch (error) {
    logValidationFailure(logger, error, "clone", tree.nodes.length);
    throw error;
  }
}

export type FormationDocumentOperationResult = {
  document: FormationDocument;
  rootId: string;
  idMap: Record<string, string>;
};
