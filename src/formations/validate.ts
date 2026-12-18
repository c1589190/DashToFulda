import type { Logger } from "../logging/logger.js";
import { echelonInfo } from "./echelon.js";
import { FormationError, type FormationNode, type FormationTree, type Quantity } from "./model.js";
import { isSide } from "../model/types.js";

function validateQuantity(quantity: Quantity, nodeId: string, item: string): void {
  if (!quantity || typeof quantity !== "object") {
    throw new FormationError("INVALID_QUANTITY", `节点 ${nodeId} 的 ${item} 数量缺失`, nodeId);
  }
  if (!["known", "estimated", "unknown", "ambiguous"].includes(quantity.status)) {
    throw new FormationError("INVALID_QUANTITY", `节点 ${nodeId} 的 ${item} 状态无效`, nodeId);
  }
  if (quantity.status === "known" || quantity.status === "estimated") {
    if (
      typeof quantity.value !== "number" ||
      !Number.isFinite(quantity.value) ||
      quantity.value < 0
    ) {
      throw new FormationError(
        "INVALID_QUANTITY",
        `节点 ${nodeId} 的 ${item} 缺失有效非负数量`,
        nodeId,
      );
    }
  } else if (quantity.value !== undefined) {
    if (typeof quantity.value !== "number" || !Number.isFinite(quantity.value) || quantity.value < 0) {
      throw new FormationError("INVALID_QUANTITY", `节点 ${nodeId} 的 ${item} 数值无效`, nodeId);
    }
  }
  if (
    quantity.confidence !== undefined &&
    (typeof quantity.confidence !== "number" ||
      !Number.isFinite(quantity.confidence) ||
      quantity.confidence < 0 ||
      quantity.confidence > 1)
  ) {
    throw new FormationError(
      "INVALID_QUANTITY",
      `节点 ${nodeId} 的 ${item} 置信度必须在 0 到 1 之间`,
      nodeId,
    );
  }
}

/** 校验编制树并返回节点索引；不修改输入。 */
// Limit index reuse to one synchronous read pass. Mutable trees must be revalidated after writes.
const readIndexes = new WeakMap<FormationTree, Map<string, FormationNode>>();
export function withFormationIndex<T>(tree: FormationTree, read: () => T): T {
  if (readIndexes.has(tree)) return read();
  readIndexes.set(tree, validateFormationTree(tree));
  try { return read(); } finally { readIndexes.delete(tree); }
}

export function validateFormationTree(tree: FormationTree, logger?: Logger): Map<string, FormationNode> {
  const index = readIndexes.get(tree);
  if (index && !logger) return index;
  try {
    const nodes = new Map<string, FormationNode>();
    if (!tree || !Array.isArray(tree.nodes) || typeof tree.root_id !== "string") {
      throw new FormationError("INVALID_OPERATION", "编制树缺少 root_id 或 nodes");
    }
    for (const node of tree.nodes) {
      if (!node || typeof node.id !== "string" || !node.id || nodes.has(node.id)) {
        throw new FormationError(
          "DUPLICATE_FORMATION_NODE",
          `编制节点编号重复：${node?.id || "(空)"}`,
          node?.id,
        );
      }
      nodes.set(node.id, node);
    }
    if (!nodes.has(tree.root_id)) {
      throw new FormationError(
        "UNKNOWN_FORMATION_ROOT",
        `编制根节点不存在：${tree.root_id}`,
        tree.root_id,
      );
    }
    for (const node of tree.nodes) {
      if (!node.direct || typeof node.direct !== "object") {
        throw new FormationError("INVALID_QUANTITY", `节点 ${node.id} 缺少直属数量`, node.id);
      }
      validateQuantity(node.direct.personnel, node.id, "personnel");
      for (const [model, quantity] of Object.entries(node.direct.equipment ?? {})) {
        validateQuantity(quantity, node.id, model);
      }
      if (node.side !== undefined && (typeof node.side !== "string" || !isSide(node.side))) {
        throw new FormationError("INVALID_SIDE", `节点 ${node.id} 阵营无效：${String(node.side)}`, node.id);
      }
      if (node.echelon !== undefined && !echelonInfo(node.echelon)) {
        throw new FormationError("INVALID_ECHELON", `节点 ${node.id} 编制层级无效：${String(node.echelon)}`, node.id);
      }
      if (node.symbol !== undefined && (typeof node.symbol !== "object" || node.symbol === null)) {
        throw new FormationError("INVALID_OPERATION", `节点 ${node.id} 军事符号字段无效`, node.id);
      }
      if (node.layout !== undefined && node.layout !== "h" && node.layout !== "v") {
        throw new FormationError("INVALID_OPERATION", `节点 ${node.id} 布局字段无效`, node.id);
      }
      if (node.id === tree.root_id) {
        if (node.parent_id !== null) {
          throw new FormationError("MULTIPLE_ROOTS", `根节点 ${node.id} 不能有上级`, node.id);
        }
        continue;
      }
      if (node.parent_id === null) {
        throw new FormationError("MULTIPLE_ROOTS", `非根节点 ${node.id} 缺少上级`, node.id);
      }
      if (!nodes.has(node.parent_id)) {
        throw new FormationError(
          "UNKNOWN_FORMATION_PARENT",
          `编制节点 ${node.id} 的上级不存在：${node.parent_id}`,
          node.id,
        );
      }
      const parent = nodes.get(node.parent_id);
      if (node.side && parent?.side && node.side !== parent.side) {
        throw new FormationError(
          "CROSS_SIDE_PARENT",
          `节点 ${node.id} 与上级 ${parent.id} 阵营不一致`,
          node.id,
        );
      }
    }

    const state = new Map<string, "visiting" | "done">();
    const visit = (nodeId: string): void => {
      const current = state.get(nodeId);
      if (current === "done") return;
      if (current === "visiting") {
        throw new FormationError("FORMATION_CYCLE", `编制隶属出现循环：${nodeId}`, nodeId);
      }
      state.set(nodeId, "visiting");
      const node = nodes.get(nodeId);
      if (node?.parent_id) visit(node.parent_id);
      state.set(nodeId, "done");
    };
    for (const node of tree.nodes) visit(node.id);
    logger?.debugEvent("formation.validated", {
      operation: "formation",
      result: "ok",
      counts: { nodes: tree.nodes.length },
    });
    return nodes;
  } catch (error) {
    if (error instanceof FormationError) {
      logger?.warn("formation.validation_failed", {
        operation: "formation",
        result: "failed",
        errorCode: error.code,
        counts: { nodes: Array.isArray(tree?.nodes) ? tree.nodes.length : 0, officialStateChanged: false },
      });
      throw error;
    }
    throw error;
  }
}
