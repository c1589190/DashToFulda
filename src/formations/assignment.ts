import { isSeatId, type SeatId } from "../model/types.js";
import type { FormationTree } from "./tree.js";
import { validateFormationTree } from "./tree.js";

export type CommandAssignments = Record<string, SeatId>;

export class AssignmentError extends Error {
  readonly code: "UNKNOWN_ASSIGNMENT_NODE" | "INVALID_SEAT";
  constructor(code: "UNKNOWN_ASSIGNMENT_NODE" | "INVALID_SEAT", message: string) {
    super(message);
    this.name = "AssignmentError";
    this.code = code;
  }
}

/** 边界变更：临时指挥配属独立于 parent_id 永久隶属。 */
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
  return { ...assignments, [nodeId]: seat };
}

export function effectiveSeat(
  tree: FormationTree,
  assignments: CommandAssignments,
  nodeId: string,
): SeatId | null {
  const nodes = validateFormationTree(tree);
  let cursor: string | null | undefined = nodeId;
  const seen = new Set<string>();
  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const assigned = assignments[cursor];
    if (assigned) return assigned;
    const node = nodes.get(cursor);
    if (!node) return null;
    cursor = node.parent_id;
  }
  return null;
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
  validateFormationTree(tree);
  return tree.nodes
    .filter((node) => effectiveSeat(tree, assignments, node.id) === seat)
    .map((node) => node.id)
    .sort();
}
