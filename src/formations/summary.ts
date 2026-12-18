import { canonicalEquipmentKey, type EquipmentCatalog } from "./equipment.js";
import {
  FormationError,
  type AggregateQuantity,
  type DocumentSummary,
  type FormationDocument,
  type FormationNode,
  type FormationTree,
  type MissingQuantity,
  type NodeSummary,
  type Quantity,
} from "./model.js";
import { validateFormationTree } from "./validate.js";
import { collectSubtreeNodes } from "./subtree.js";

export interface SummaryOptions {
  catalog?: EquipmentCatalog;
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

function childrenIndex(tree: FormationTree, nodes: Map<string, FormationNode>): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (node.parent_id && nodes.has(node.parent_id)) {
      const list = children.get(node.parent_id) ?? [];
      list.push(node.id);
      children.set(node.parent_id, list);
    }
  }
  return children;
}

export function summarizeNodeIds(
  tree: FormationTree,
  nodeIds: readonly string[],
  options: SummaryOptions = {},
): NodeSummary {
  const nodes = validateFormationTree(tree);
  const unique = [...new Set(nodeIds)];
  for (const id of unique) {
    if (!nodes.has(id)) {
      throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${id}`, id);
    }
  }
  const personnel = emptyAggregate();
  const equipment = new Map<string, AggregateQuantity>();
  const selected = new Set(unique);
  const ordered = tree.nodes.filter((node) => selected.has(node.id));
  for (const node of ordered) {
    addQuantity(personnel, node.direct.personnel, node.id, "personnel");
    for (const [rawKey, quantity] of Object.entries(node.direct.equipment ?? {})) {
      const key = canonicalEquipmentKey(options.catalog, rawKey);
      const aggregate = equipment.get(key) ?? emptyAggregate();
      addQuantity(aggregate, quantity, node.id, key);
      equipment.set(key, aggregate);
    }
  }
  const equipmentSummary: Record<string, AggregateQuantity> = {};
  for (const key of [...equipment.keys()].sort()) {
    const aggregate = equipment.get(key);
    if (aggregate) equipmentSummary[key] = aggregate;
  }
  const directRoot = unique[0] ? nodes.get(unique[0]) : undefined;
  const directEquipment: Record<string, Quantity> = {};
  for (const [rawKey, quantity] of Object.entries(directRoot?.direct.equipment ?? {})) {
    directEquipment[canonicalEquipmentKey(options.catalog, rawKey)] = structuredClone(quantity);
  }
  return {
    nodeId: unique[0] ?? "",
    personnel,
    equipment: equipmentSummary,
    includedNodeIds: ordered.map((node) => node.id),
    ...(directRoot
      ? {
          direct: {
            personnel: structuredClone(directRoot.direct.personnel),
            equipment: directEquipment,
          },
        }
      : {}),
  };
}

export function summarizeNode(tree: FormationTree, nodeId: string, options: SummaryOptions = {}): NodeSummary {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  const included = collectSubtreeNodes(tree, nodeId).map((node) => node.id);
  const summary = summarizeNodeIds(tree, included, options);
  const directNode = nodes.get(nodeId)!;
  const directEquipment: Record<string, Quantity> = {};
  for (const [rawKey, quantity] of Object.entries(directNode.direct.equipment ?? {})) {
    directEquipment[canonicalEquipmentKey(options.catalog, rawKey)] = structuredClone(quantity);
  }
  return {
    ...summary,
    nodeId,
    direct: {
      personnel: structuredClone(directNode.direct.personnel),
      equipment: directEquipment,
    },
  };
}

export function summarizeFormationDocument(doc: FormationDocument, options: SummaryOptions = {}): DocumentSummary {
  const actual = summarizeNode(doc, doc.root_id, options);
  if (!doc.ideal) return { actual };
  return { actual, ideal: summarizeNode(doc.ideal, doc.ideal.root_id, options) };
}

export interface QuantityComparison {
  actual: number;
  standard: number;
  delta: number;
  actualComplete: boolean;
  standardComplete: boolean;
}

export interface NodeComparison {
  nodeId: string;
  name?: string;
  status: "match" | "different" | "missing_standard" | "missing_actual";
  personnel: QuantityComparison;
  equipment: Record<string, QuantityComparison>;
}

function compareAggregate(actual: AggregateQuantity | undefined, standard: AggregateQuantity | undefined): QuantityComparison {
  return {
    actual: actual?.total ?? 0,
    standard: standard?.total ?? 0,
    delta: (actual?.total ?? 0) - (standard?.total ?? 0),
    actualComplete: actual?.complete ?? false,
    standardComplete: standard?.complete ?? false,
  };
}

export function compareNodeToStandard(
  actualTree: FormationTree,
  idealTree: FormationTree,
  nodeId: string,
  options: SummaryOptions = {},
): NodeComparison {
  const actualNodes = validateFormationTree(actualTree);
  const idealNodes = validateFormationTree(idealTree);
  const actualNode = actualNodes.get(nodeId);
  const idealNode = idealNodes.get(nodeId);
  if (!actualNode && !idealNode) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `标准与实际均无节点：${nodeId}`, nodeId);
  }
  const actualSummary = actualNode ? summarizeNode(actualTree, nodeId, options) : undefined;
  const idealSummary = idealNode ? summarizeNode(idealTree, nodeId, options) : undefined;
  const equipmentIds = new Set([
    ...Object.keys(actualSummary?.equipment ?? {}),
    ...Object.keys(idealSummary?.equipment ?? {}),
  ]);
  const equipment: Record<string, QuantityComparison> = {};
  for (const id of [...equipmentIds].sort()) {
    equipment[id] = compareAggregate(actualSummary?.equipment[id], idealSummary?.equipment[id]);
  }
  const personnel = compareAggregate(actualSummary?.personnel, idealSummary?.personnel);
  const hasDifference = personnel.delta !== 0 || Object.values(equipment).some((item) => item.delta !== 0);
  const status: NodeComparison["status"] = !idealNode
    ? "missing_standard"
    : !actualNode
      ? "missing_actual"
      : hasDifference
        ? "different"
        : "match";
  const node = actualNode ?? idealNode;
  return {
    nodeId,
    ...(node?.name ? { name: node.name } : {}),
    status,
    personnel,
    equipment,
  };
}

export function compareDocumentToStandard(doc: FormationDocument, options: SummaryOptions = {}): NodeComparison[] {
  if (!doc.ideal) return [];
  const actualIds = new Set(validateFormationTree(doc).keys());
  const idealIds = new Set(validateFormationTree(doc.ideal).keys());
  const ids = [...new Set([...actualIds, ...idealIds])].sort();
  return ids.map((id) => compareNodeToStandard(doc, doc.ideal!, id, options));
}
