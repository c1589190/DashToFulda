import type { FormationNode } from "../formations/model.js";
import { isSeatId, seatSide, type Side } from "../model/types.js";
import type {
  DeploymentEntity,
  DeploymentStateView,
  LossRecord,
  OperationalConsistencyIssue,
} from "./types.js";

function nodeSide(nodes: Map<string, FormationNode>, nodeId: string): Side | undefined {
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

export function validateCommandState(
  nodes: Map<string, FormationNode>,
  state: DeploymentStateView,
  issues: OperationalConsistencyIssue[],
): void {
  for (const [nodeId, seat] of Object.entries(state.commandAssignments ?? {})) {
    if (!nodes.has(nodeId)) {
      issues.push({ code: "UNKNOWN_ASSIGNMENT_NODE", message: `临时配属引用未知节点：${nodeId}`, nodeId });
      continue;
    }
    if (!isSeatId(seat)) {
      issues.push({ code: "INVALID_SEAT", message: `节点 ${nodeId} 配属席位无效`, nodeId });
      continue;
    }
    const side = nodeSide(nodes, nodeId);
    if (side && seatSide(seat) !== side) {
      issues.push({ code: "ILLEGAL_CROSS_SIDE_ASSIGNMENT", message: `节点 ${nodeId} 跨阵营配属到 ${seat}`, nodeId });
    }
  }
  const relations = state.commandRelations ?? {};
  for (const [key, link] of Object.entries(relations)) {
    if (link.nodeId !== key || !nodes.has(link.nodeId) || !nodes.has(link.superiorNodeId)) {
      issues.push({ code: "INVALID_COMMAND_LINK", message: `临时指挥链接无效：${key}`, nodeId: key });
      continue;
    }
    let cursor: string | null = link.superiorNodeId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === link.nodeId) {
        issues.push({ code: "COMMAND_CYCLE", message: `临时指挥关系形成循环：${key}`, nodeId: key });
        break;
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = relations[cursor]?.superiorNodeId ?? nodes.get(cursor)?.parent_id ?? null;
    }
  }
}

export function validateAggregateRecordOwnership(
  entities: readonly DeploymentEntity[],
  includedById: Map<string, Set<string>>,
  records: readonly LossRecord[],
  issues: OperationalConsistencyIssue[],
): void {
  for (const record of records) {
    if (record.allocation !== "aggregate") continue;
    const owners = entities.filter(
      (entity) =>
        includedById.get(entity.id)?.has(record.targetNodeId) ||
        record.targetDeploymentId === entity.id,
    );
    if (owners.length > 1) {
      issues.push({
        code: "DUPLICATE_LOSS_ACCOUNTING",
        message: `聚合损失记录 ${record.id} 同时作用于多个部署实体：${owners.map((item) => item.id).sort().join(", ")}`,
        nodeId: record.targetNodeId,
      });
    }
    if (record.targetDeploymentId) {
      const declared = entities.find((entity) => entity.id === record.targetDeploymentId);
      if (declared && !includedById.get(declared.id)?.has(record.targetNodeId)) {
        issues.push({
          code: "LOSS_DEPLOYMENT_MISMATCH",
          message: `聚合损失记录 ${record.id} 的目标节点 ${record.targetNodeId} 不属于声明的部署 ${declared.id}`,
          entityId: declared.id,
          nodeId: record.targetNodeId,
        });
      }
    }
  }
}
