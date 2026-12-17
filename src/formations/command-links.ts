import type { Logger } from "../logging/logger.js";
import { type Side } from "../model/types.js";
import { FormationError, type FormationTree } from "./model.js";
import { validateFormationTree } from "./validate.js";
import { collectSubtreeNodes } from "./subtree.js";

export interface TemporaryCommandLink {
  nodeId: string;
  superiorNodeId: string;
  kind: "temporary";
  note?: string;
}

export type CommandRelations = Record<string, TemporaryCommandLink>;

export type CommandLinkErrorCode =
  | "UNKNOWN_COMMAND_NODE"
  | "DUPLICATE_COMMAND_LINK"
  | "COMMAND_CYCLE"
  | "CROSS_SIDE_COMMAND_LINK"
  | "INVALID_COMMAND_LINK";

export class CommandLinkError extends Error {
  readonly code: CommandLinkErrorCode;
  constructor(code: CommandLinkErrorCode, message: string) {
    super(message);
    this.name = "CommandLinkError";
    this.code = code;
  }
}

function sideOf(tree: FormationTree, nodeId: string): Side | undefined {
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

function chainReaches(relations: CommandRelations, start: string, target: string): boolean {
  let cursor: string | undefined = start;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === target) return true;
    seen.add(cursor);
    cursor = relations[cursor]?.superiorNodeId;
  }
  return false;
}

/** 临时改变单元间作战指挥关系；保留永久 parent_id，拒绝重复、循环与跨阵营。 */
export function assignTemporaryCommand(
  tree: FormationTree,
  relations: CommandRelations,
  nodeId: string,
  superiorNodeId: string,
  note?: string,
  logger?: Logger,
): CommandRelations {
  try {
    const nodes = validateFormationTree(tree);
    if (!nodes.has(nodeId) || !nodes.has(superiorNodeId)) {
      throw new CommandLinkError("UNKNOWN_COMMAND_NODE", "临时指挥链接引用了未知节点");
    }
    if (nodeId === superiorNodeId) {
      throw new CommandLinkError("COMMAND_CYCLE", "不能将节点临时配属给自身");
    }
    const descendants = new Set(collectSubtreeNodes(tree, nodeId).map((node) => node.id));
    if (descendants.has(superiorNodeId) || chainReaches(relations, superiorNodeId, nodeId)) {
      throw new CommandLinkError("COMMAND_CYCLE", "临时指挥关系形成循环");
    }
    const nodeSide = sideOf(tree, nodeId);
    const superiorSide = sideOf(tree, superiorNodeId);
    if (nodeSide && superiorSide && nodeSide !== superiorSide) {
      throw new CommandLinkError("CROSS_SIDE_COMMAND_LINK", "不能跨阵营建立临时指挥关系");
    }
    if (relations[nodeId]?.superiorNodeId === superiorNodeId) {
      throw new CommandLinkError("DUPLICATE_COMMAND_LINK", "该临时指挥关系已存在");
    }
    const next = {
      ...relations,
      [nodeId]: {
        nodeId,
        superiorNodeId,
        kind: "temporary" as const,
        ...(note ? { note } : {}),
      },
    };
    logger?.info("deployment.command_link_assigned", {
      operation: "deployment",
      result: "ok",
      counts: { links: Object.keys(next).length },
    });
    return next;
  } catch (error) {
    if (error instanceof CommandLinkError) {
      logger?.warn("deployment.validation_failed", {
        operation: "deployment",
        result: "failed",
        errorCode: error.code,
        counts: { links: Object.keys(relations).length, officialStateChanged: false },
      });
    }
    throw error;
  }
}

export function releaseTemporaryCommand(
  relations: CommandRelations,
  nodeId: string,
): CommandRelations {
  if (!Object.prototype.hasOwnProperty.call(relations, nodeId)) return { ...relations };
  const next = { ...relations };
  delete next[nodeId];
  return next;
}

export interface EffectiveCommandRelation {
  nodeId: string;
  effectiveSuperiorId: string | null;
  source: "temporary" | "permanent" | "none";
  chain: string[];
}

/** 当前有效上级：优先临时指挥链接，否则永久 parent_id；链有环时显式抛出。 */
export function effectiveCommandRelation(
  tree: FormationTree,
  relations: CommandRelations,
  nodeId: string,
): EffectiveCommandRelation {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new FormationError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`, nodeId);
  }
  const chain: string[] = [];
  const seen = new Set<string>();
  let cursor: string | null = nodeId;
  while (cursor) {
    if (seen.has(cursor)) throw new CommandLinkError("COMMAND_CYCLE", "有效指挥链存在循环");
    seen.add(cursor);
    chain.push(cursor);
    const link: TemporaryCommandLink | undefined = relations[cursor];
    if (link) {
      cursor = link.superiorNodeId;
      continue;
    }
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  const directLink = relations[nodeId];
  const permanent = nodes.get(nodeId)?.parent_id ?? null;
  return {
    nodeId,
    effectiveSuperiorId: directLink ? directLink.superiorNodeId : permanent,
    source: directLink ? "temporary" : permanent ? "permanent" : "none",
    chain,
  };
}

export function effectiveSuperiorId(
  tree: FormationTree,
  relations: CommandRelations,
  nodeId: string,
): string | null {
  return effectiveCommandRelation(tree, relations, nodeId).effectiveSuperiorId;
}
