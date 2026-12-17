export type QuantityStatus = "known" | "estimated" | "unknown" | "ambiguous";

export interface Quantity {
  status: QuantityStatus;
  /** status 为 known/estimated 时为非负有限数；unknown/ambiguous 不自动补零。 */
  value?: number;
  /** 估算或旧资料依据说明。 */
  basis?: string;
  /** 估算置信度 0..1。 */
  confidence?: number;
  /** 缺报或歧义备注。 */
  note?: string;
}

export interface DirectQuantities {
  personnel: Quantity;
  equipment?: Record<string, Quantity>;
}

export interface FormationNode {
  id: string;
  parent_id: string | null;
  name?: string;
  direct: DirectQuantities;
}

export interface FormationTree {
  root_id: string;
  nodes: FormationNode[];
}

export interface FormationDocument extends FormationTree {
  ideal?: FormationTree;
}

export type FormationErrorCode =
  | "DUPLICATE_FORMATION_NODE"
  | "FORMATION_CYCLE"
  | "UNKNOWN_FORMATION_PARENT"
  | "UNKNOWN_FORMATION_ROOT"
  | "INVALID_QUANTITY"
  | "MULTIPLE_ROOTS";

export class FormationError extends Error {
  readonly code: FormationErrorCode;
  readonly nodeId?: string;

  constructor(code: FormationErrorCode, message: string, nodeId?: string) {
    super(message);
    this.name = "FormationError";
    this.code = code;
    this.nodeId = nodeId;
  }
}

export interface MissingQuantity {
  nodeId: string;
  item: string;
  status: "unknown" | "ambiguous";
  note?: string;
}

export interface AggregateQuantity {
  /** 已知与估算数量之和；未知/歧义不补零。 */
  total: number;
  /** 所有来源均为已知或估算时为 true。 */
  complete: boolean;
  knownValue: number;
  estimatedValue: number;
  hasUnknown: boolean;
  hasAmbiguous: boolean;
  missing: MissingQuantity[];
}

export interface NodeSummary {
  nodeId: string;
  personnel: AggregateQuantity;
  equipment: Record<string, AggregateQuantity>;
  includedNodeIds: string[];
}

export interface DocumentSummary {
  actual: NodeSummary;
  ideal?: NodeSummary;
}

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
  }
  if (
    quantity.confidence !== undefined &&
    (typeof quantity.confidence !== "number" ||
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

export function validateFormationTree(tree: FormationTree): Map<string, FormationNode> {
  const nodes = new Map<string, FormationNode>();
  for (const node of tree.nodes) {
    if (!node.id || nodes.has(node.id)) {
      throw new FormationError(
        "DUPLICATE_FORMATION_NODE",
        `编制节点编号重复：${node.id || "(空)"}`,
        node.id,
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
    validateQuantity(node.direct.personnel, node.id, "personnel");
    for (const [model, quantity] of Object.entries(node.direct.equipment ?? {})) {
      validateQuantity(quantity, node.id, model);
    }
    if (node.id === tree.root_id) {
      if (node.parent_id !== null) {
        throw new FormationError(
          "MULTIPLE_ROOTS",
          `根节点 ${node.id} 不能有上级`,
          node.id,
        );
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
  }

  const state = new Map<string, "visiting" | "done">();
  const visit = (nodeId: string): void => {
    const current = state.get(nodeId);
    if (current === "done") {
      return;
    }
    if (current === "visiting") {
      throw new FormationError("FORMATION_CYCLE", `编制隶属出现循环：${nodeId}`, nodeId);
    }
    state.set(nodeId, "visiting");
    const node = nodes.get(nodeId);
    if (node?.parent_id) {
      visit(node.parent_id);
    }
    state.set(nodeId, "done");
  };
  for (const node of tree.nodes) {
    visit(node.id);
  }
  return nodes;
}

function emptyAggregate(): AggregateQuantity {
  return {
    total: 0,
    complete: true,
    knownValue: 0,
    estimatedValue: 0,
    hasUnknown: false,
    hasAmbiguous: false,
    missing: [],
  };
}

function addQuantity(
  aggregate: AggregateQuantity,
  quantity: Quantity,
  nodeId: string,
  item: string,
): void {
  if (quantity.status === "known") {
    aggregate.knownValue += quantity.value ?? 0;
    aggregate.total += quantity.value ?? 0;
    return;
  }
  if (quantity.status === "estimated") {
    aggregate.estimatedValue += quantity.value ?? 0;
    aggregate.total += quantity.value ?? 0;
    return;
  }
  aggregate.complete = false;
  if (quantity.status === "unknown") {
    aggregate.hasUnknown = true;
  } else {
    aggregate.hasAmbiguous = true;
  }
  const missing: MissingQuantity = {
    nodeId,
    item,
    status: quantity.status,
    ...(quantity.note ? { note: quantity.note } : {}),
  };
  aggregate.missing.push(missing);
}

export function summarizeNode(tree: FormationTree, nodeId: string): NodeSummary {
  const nodes = validateFormationTree(tree);
  const target = nodes.get(nodeId);
  if (!target) {
    throw new FormationError("UNKNOWN_FORMATION_ROOT", `编制节点不存在：${nodeId}`, nodeId);
  }
  const children = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (node.parent_id) {
      const list = children.get(node.parent_id) ?? [];
      list.push(node.id);
      children.set(node.parent_id, list);
    }
  }

  const personnel = emptyAggregate();
  const equipment = new Map<string, AggregateQuantity>();
  const included: string[] = [];

  const walk = (currentId: string): void => {
    const node = nodes.get(currentId);
    if (!node) return;
    included.push(node.id);
    addQuantity(personnel, node.direct.personnel, node.id, "personnel");
    for (const [model, quantity] of Object.entries(node.direct.equipment ?? {})) {
      const aggregate = equipment.get(model) ?? emptyAggregate();
      addQuantity(aggregate, quantity, node.id, model);
      equipment.set(model, aggregate);
    }
    for (const childId of children.get(currentId) ?? []) {
      walk(childId);
    }
  };
  walk(nodeId);

  const equipmentSummary: Record<string, AggregateQuantity> = {};
  for (const model of [...equipment.keys()].sort()) {
    const aggregate = equipment.get(model);
    if (aggregate) equipmentSummary[model] = aggregate;
  }
  return {
    nodeId,
    personnel,
    equipment: equipmentSummary,
    includedNodeIds: included,
  };
}

export function summarizeFormationDocument(doc: FormationDocument): DocumentSummary {
  const actual = summarizeNode(doc, doc.root_id);
  if (!doc.ideal) {
    return { actual };
  }
  return { actual, ideal: summarizeNode(doc.ideal, doc.ideal.root_id) };
}
