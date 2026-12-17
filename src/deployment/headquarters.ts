import type { FormationTree } from "../formations/model.js";
import { collectSubtreeNodes } from "../formations/subtree.js";
import { effectiveCommandRelation, type EffectiveCommandRelation } from "../formations/command-links.js";
import { resolveDeployments, ensureDeploymentDocument, findDeploymentEntity, headquartersSeat, includedNodeIds } from "./deployments.js";
import { deploymentStrength, summarizeNodeSet } from "./strength.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import {
  DeploymentError,
  type DeploymentEntity,
  type DeploymentStateView,
  type LossEffect,
  type StrengthSummary,
} from "./types.js";
import { validateFormationTree } from "../formations/validate.js";

export interface CommandedUnit {
  deployment: DeploymentEntity;
  strength: StrengthSummary;
}

export interface HeadquartersProfile {
  headquarters: DeploymentEntity;
  organicStrength: StrengthSummary;
  commandedUnits: CommandedUnit[];
  commandedStrength: StrengthSummary;
  seatId?: string;
  commandScope?: string[];
  commandedNodeIds: string[];
}

export interface HeadquartersOptions {
  catalog?: EquipmentCatalog;
}

function isHeadquarters(entity: DeploymentEntity): boolean {
  return entity.kind === "headquarters" || entity.hq !== undefined;
}

export function findEffectiveHeadquarters(
  state: DeploymentStateView,
  nodeId: string,
): { entity: DeploymentEntity; inherited: boolean } | null {
  const nodes = validateFormationTree(state.formations);
  if (!nodes.has(nodeId)) {
    throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  }
  const doc = ensureDeploymentDocument(state);
  const anchors = new Map(doc.entities.map((entity) => [entity.formationNodeId, entity]));
  let cursor: string | null | undefined = nodeId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const entity = anchors.get(cursor);
    if (entity && isHeadquarters(entity)) return { entity, inherited: cursor !== nodeId };
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  return null;
}

function commandScopeNodeIds(
  state: DeploymentStateView,
  tree: FormationTree,
  hqNodeId: string,
  entity: DeploymentEntity,
): Set<string> {
  const nodes = new Set<string>();
  const scope = entity.hq?.commandScope;
  if (scope && scope.length > 0) {
    const doc = ensureDeploymentDocument(state);
    for (const item of scope) {
      if (nodes.has(item)) continue;
      if (tree.nodes.some((node) => node.id === item)) {
        for (const node of collectSubtreeNodes(tree, item)) nodes.add(node.id);
      } else {
        const deployment = findDeploymentEntity(doc, item);
        if (deployment) {
          for (const id of includedNodeIds(tree, doc, deployment.id)) nodes.add(id);
        }
      }
    }
    nodes.add(hqNodeId);
    return nodes;
  }
  for (const node of collectSubtreeNodes(tree, hqNodeId)) nodes.add(node.id);
  const relations = state.commandRelations ?? {};
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of Object.values(relations)) {
      if (nodes.has(link.nodeId)) continue;
      if (!nodes.has(link.superiorNodeId)) continue;
      for (const node of collectSubtreeNodes(tree, link.nodeId)) {
        if (!nodes.has(node.id)) {
          nodes.add(node.id);
          changed = true;
        }
      }
    }
  }
  return nodes;
}

/** 指挥部一级直属与所辖部队/兵力区分。 */
export function headquartersProfile(
  state: DeploymentStateView,
  deploymentIdOrNodeId: string,
  options: HeadquartersOptions = {},
): HeadquartersProfile {
  const doc = ensureDeploymentDocument(state);
  const entity = findDeploymentEntity(doc, deploymentIdOrNodeId);
  if (!entity) throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${deploymentIdOrNodeId}`);
  if (!isHeadquarters(entity)) {
    throw new DeploymentError("INVALID_DEPLOYMENT", `部署实体 ${entity.id} 不是指挥部`, entity.id);
  }
  validateFormationTree(state.formations);
  const organicNode = entity.formationNodeId;
  const organic = summarizeNodeSet(state, [organicNode], {
    ...(options.catalog ? { catalog: options.catalog } : {}),
    deploymentId: entity.id,
  });
  const nodeIds = commandScopeNodeIds(state, state.formations, organicNode, entity);
  const commandedStrength = summarizeNodeSet(state, [...nodeIds], {
    ...(options.catalog ? { catalog: options.catalog } : {}),
  });
  const commandedUnits: CommandedUnit[] = [];
  for (const other of resolveDeployments(state)) {
    if (other.id === entity.id) continue;
    if (!nodeIds.has(other.formationNodeId)) continue;
    commandedUnits.push({
      deployment: structuredClone(other),
      strength: deploymentStrength(state, other.id, options),
    });
  }
  commandedUnits.sort((left, right) => left.deployment.id.localeCompare(right.deployment.id));
  const seatId = headquartersSeat(state.formations, state.commandAssignments, entity);
  return {
    headquarters: structuredClone(entity),
    organicStrength: organic,
    commandedUnits,
    commandedStrength,
    ...(seatId ? { seatId } : {}),
    ...(entity.hq?.commandScope ? { commandScope: [...entity.hq.commandScope] } : {}),
    commandedNodeIds: [...nodeIds].sort(),
  };
}

/** 查询节点是否在某指挥部的有效指挥链内（永久或临时链接）。 */
export function nodeUnderHeadquarters(
  state: DeploymentStateView,
  hqNodeId: string,
  nodeId: string,
): boolean {
  let cursor: string | null = nodeId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === hqNodeId) return true;
    seen.add(cursor);
    const relation: EffectiveCommandRelation | null = state.commandRelations
      ? effectiveCommandRelation(state.formations, state.commandRelations, cursor)
      : null;
    cursor = relation
      ? relation.effectiveSuperiorId
      : validateFormationTree(state.formations).get(cursor)?.parent_id ?? null;
  }
  return false;
}

export function unallocatedLossForProfile(state: DeploymentStateView): LossEffect | null {
  const records = state.lossLedger?.records.filter((record) => record.allocation === "aggregate") ?? [];
  if (records.length === 0) return null;
  return { personnel: records.reduce((sum, record) => sum + record.personnel, 0), equipment: {}, records: structuredClone(records) };
}
