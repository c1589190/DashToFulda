import type { Logger } from "../logging/logger.js";
import { validateFormationTree } from "../formations/validate.js";
import { echelonInfo } from "../formations/echelon.js";
import type { FormationTree } from "../formations/model.js";
import type { CommandAssignments } from "../formations/assignment.js";
import { effectiveSeat } from "../formations/assignment.js";
import { buildChildrenMap, collectSubtreeNodes } from "../formations/subtree.js";
import {
  DeploymentError,
  type DeploymentDocument,
  type DeploymentEntity,
  type DeploymentStateView,
  type LegacyUnitLike,
} from "./types.js";
import { validateDeployments } from "./validate.js";

function legacyHqInfo(unit: LegacyUnitLike): DeploymentEntity["hq"] {
  if (unit.symbol?.arm !== "headquarters") return undefined;
  return {
    echelon: echelonInfo(unit.symbol.echelon)?.id ?? unit.symbol.echelon,
    type: "headquarters",
    note: unit.symbol.label,
  };
}

/** 旧版战役状态无 deployments 时从 units 推导只读部署视图。 */
export function deriveLegacyDeployments(units: Record<string, LegacyUnitLike> | undefined): DeploymentDocument {
  const entities: DeploymentEntity[] = [];
  for (const id of Object.keys(units ?? {}).sort()) {
    const unit = units![id]!;
    const hq = legacyHqInfo(unit);
    entities.push({
      id: unit.id,
      name: unit.name,
      side: unit.side,
      kind: hq ? "headquarters" : "formation",
      formationNodeId: unit.formationNodeId,
      location: { ...unit.location },
      ...(hq ? { hq } : {}),
      source: "legacy-derived",
    });
  }
  return { schemaVersion: 1, entities };
}

/** 返回显式部署文档或推导文档的克隆，不修改输入。 */
export function ensureDeploymentDocument(state: DeploymentStateView): DeploymentDocument {
  if (state.deployments) {
    return structuredClone(state.deployments);
  }
  return deriveLegacyDeployments(state.units);
}

export function resolveDeployments(state: DeploymentStateView, logger?: Logger): DeploymentEntity[] {
  const doc = ensureDeploymentDocument(state);
  validateDeployments(state.formations, doc, logger);
  return doc.entities;
}

// 只复用 withFormationIndex 同一次只读遍历的树结构；部署锚点在每次分遣后都须重取。
const subtreeIndexes = new WeakMap<ReturnType<typeof validateFormationTree>, {
  children: Map<string, string[]>; order: Map<string, number>;
}>();

function collectSubtreeExcludingAnchors(
  tree: FormationTree,
  entities: DeploymentEntity[],
  rootNodeId: string,
  skipRootAnchor: boolean,
): string[] {
  const nodes = validateFormationTree(tree);
  let index = subtreeIndexes.get(nodes);
  if (!index) {
    index = { children: buildChildrenMap(tree), order: new Map(tree.nodes.map((node, i) => [node.id, i])) };
    subtreeIndexes.set(nodes, index);
  }
  const { children, order } = index;
  const anchors = new Set(entities.map(item => item.formationNodeId));
  const result: string[] = [];
  const stack = [rootNodeId];
  while (stack.length) {
    const current = stack.pop()!;
    if (current !== rootNodeId || skipRootAnchor) {
      if (anchors.has(current)) continue;
    }
    result.push(current);
    for (const childId of children.get(current) ?? []) stack.push(childId);
  }
  // 保持编制树顺序，便于稳定汇总与测试。
  return result.sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));
}

/** 一个部署实体包含的永久编制节点：根子树减去更下层独立部署实体锚定的子树。 */
export function includedNodeIds(
  tree: FormationTree,
  doc: DeploymentDocument | undefined,
  deploymentId: string,
): string[] {
  const entities = doc?.entities ?? [];
  const entity = entities.find((item) => item.id === deploymentId);
  if (!entity) throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${deploymentId}`, deploymentId);
  return collectSubtreeExcludingAnchors(tree, entities, entity.formationNodeId, false);
}

/** 任意编制节点当前可计入作战兵力的节点：其子树排除所有下层独立部署实体锚定子树。 */
export function includedNodeIdsForSubtree(
  tree: FormationTree,
  doc: DeploymentDocument | undefined,
  nodeId: string,
): string[] {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  }
  const entities = doc?.entities ?? [];
  const own = entities.find((item) => item.formationNodeId === nodeId);
  if (own) return collectSubtreeExcludingAnchors(tree, entities, nodeId, false);
  return collectSubtreeExcludingAnchors(tree, entities, nodeId, true);
}

/** 节点当前继承或自属的最近部署实体。 */
export function effectiveDeploymentForNode(
  tree: FormationTree,
  doc: DeploymentDocument | undefined,
  nodeId: string,
): { deployment: DeploymentEntity; inherited: boolean } | null {
  const nodes = validateFormationTree(tree);
  if (!nodes.has(nodeId)) {
    throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  }
  const anchors = new Map((doc?.entities ?? []).map((entity) => [entity.formationNodeId, entity]));
  let cursor: string | null | undefined = nodeId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const deployment = anchors.get(cursor);
    if (deployment) return { deployment, inherited: cursor !== nodeId };
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  return null;
}

export function findDeploymentEntity(
  doc: DeploymentDocument | undefined,
  idOrNodeId: string,
): DeploymentEntity | undefined {
  const entities = doc?.entities ?? [];
  return (
    entities.find((entity) => entity.id === idOrNodeId) ??
    entities.find((entity) => entity.formationNodeId === idOrNodeId)
  );
}

export function deploymentToMapEntity(entity: DeploymentEntity): import("./types.js").MapEntity {
  return {
    id: `map:${entity.id}`,
    deploymentId: entity.id,
    formationNodeId: entity.formationNodeId,
    name: entity.name,
    side: entity.side,
    kind: entity.kind,
    location: { ...entity.location },
    isHeadquarters: entity.kind === "headquarters" || entity.hq !== undefined,
    ...(entity.hq ? { hq: structuredClone(entity.hq) } : {}),
  };
}

export interface DeploymentNodeInfo {
  nodeId: string;
  deployment: DeploymentEntity;
  inherited: boolean;
}

export function describeNodeDeployment(state: DeploymentStateView, nodeId: string): DeploymentNodeInfo | null {
  const doc = ensureDeploymentDocument(state);
  const found = effectiveDeploymentForNode(state.formations, doc, nodeId);
  if (!found) return null;
  return { nodeId, deployment: found.deployment, inherited: found.inherited };
}

export function resolveIndependentDeployments(state: DeploymentStateView, logger?: Logger): DeploymentEntity[] {
  return resolveDeployments(state, logger)
    .map((entity) => structuredClone(entity))
    .sort((left, right) => left.id.localeCompare(right.id));
}

/** 判断 nodeId 是否位于另一部署实体根之下（用于地图/层级查询）。 */
export function subtreeNodeIds(tree: FormationTree, nodeId: string): string[] {
  return collectSubtreeNodes(tree, nodeId).map((node) => node.id);
}

export function headquartersSeat(
  tree: FormationTree,
  assignments: CommandAssignments | undefined,
  entity: DeploymentEntity,
): string | undefined {
  if (entity.hq?.seatId) return entity.hq.seatId;
  if (!assignments) return undefined;
  return effectiveSeat(tree, assignments, entity.formationNodeId) ?? undefined;
}
