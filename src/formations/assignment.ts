import { isSeatId, seatSide, type SeatId } from "../model/types.js";
import type { FormationTree } from "./model.js";
import { validateFormationTree, withFormationIndex } from "./validate.js";

export type CommandAssignments = Record<string, SeatId>;

export type AssignmentErrorCode =
  | "UNKNOWN_ASSIGNMENT_NODE"
  | "INVALID_SEAT"
  | "DUPLICATE_ASSIGNMENT"
  | "ILLEGAL_CROSS_SIDE_ASSIGNMENT"
  | "INVALID_ASSIGNMENT";

export class AssignmentError extends Error {
  readonly code: AssignmentErrorCode;
  constructor(code: AssignmentErrorCode, message: string) {
    super(message);
    this.name = "AssignmentError";
    this.code = code;
  }
}

function nodeSide(tree: FormationTree, nodeId: string): "red" | "blue" | undefined {
  const nodes = validateFormationTree(tree);
  let cursor: string | null | undefined = nodeId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node = nodes.get(cursor);
    if (node?.side) return node.side;
    cursor = node?.parent_id ?? null;
  }
  return undefined;
}

/** 临时指挥配属独立于 parent_id 永久隶属；同一节点重复配给同一席位被拒绝。 */
export function applyTemporaryAssignment(
  tree: FormationTree,
  assignments: CommandAssignments,
  nodeId: string,
  seat: SeatId,
): CommandAssignments {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new AssignmentError("UNKNOWN_ASSIGNMENT_NODE", `指挥配属节点不存在：${nodeId}`);
  }
  if (!isSeatId(seat)) {
    throw new AssignmentError("INVALID_SEAT", `指挥席无效：${seat}`);
  }
  const side = nodeSide(tree, nodeId);
  if (side && seatSide(seat) !== side) {
    throw new AssignmentError(
      "ILLEGAL_CROSS_SIDE_ASSIGNMENT",
      `不能将 ${side} 方节点配属给 ${seat} 席位`,
    );
  }
  if (assignments[nodeId] === seat) {
    throw new AssignmentError("DUPLICATE_ASSIGNMENT", `节点 ${nodeId} 已配属给 ${seat}`);
  }
  return { ...assignments, [nodeId]: seat };
}

export function releaseTemporaryAssignment(
  assignments: CommandAssignments,
  nodeId: string,
): CommandAssignments {
  if (!Object.prototype.hasOwnProperty.call(assignments, nodeId)) {
    return { ...assignments };
  }
  const next = { ...assignments };
  delete next[nodeId];
  return next;
}

export function effectiveAssignmentNode(
  tree: FormationTree,
  assignments: CommandAssignments,
  nodeId: string,
): { assignmentNodeId: string; seat: SeatId } | null {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) return null;
  let cursor: string | null | undefined = nodeId;
  const seen = new Set<string>();
  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const assigned = assignments[cursor];
    if (assigned) return { assignmentNodeId: cursor, seat: assigned };
    const node = nodes.get(cursor);
    if (!node) return null;
    cursor = node.parent_id;
  }
  return null;
}

export function effectiveSeat(
  tree: FormationTree,
  assignments: CommandAssignments,
  nodeId: string,
): SeatId | null {
  return effectiveAssignmentNode(tree, assignments, nodeId)?.seat ?? null;
}

export function canCommand(
  tree: FormationTree,
  assignments: CommandAssignments,
  seat: SeatId,
  nodeId: string,
): boolean {
  return effectiveSeat(tree, assignments, nodeId) === seat;
}

export function commandableNodes(
  tree: FormationTree,
  assignments: CommandAssignments,
  seat: SeatId,
): string[] {
  return withFormationIndex(tree, () => tree.nodes
    .filter((node) => effectiveSeat(tree, assignments, node.id) === seat)
    .map((node) => node.id)
    .sort());
}

/** 列出当前显式临时配属（不包含从上级继承的配属）。 */
export function listTemporaryAssignments(
  assignments: CommandAssignments,
): Array<{ nodeId: string; seat: SeatId }> {
  return Object.entries(assignments)
    .map(([nodeId, seat]) => ({ nodeId, seat }))
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId));
}
