import type { EquipmentCatalog } from "../formations/equipment.js";
import { extractSubtree } from "../formations/subtree.js";
import type { FormationNode, FormationTree } from "../formations/model.js";
import { effectiveSeat } from "../formations/assignment.js";
import {
  ensureDeploymentDocument,
  effectiveDeploymentForNode,
  deploymentToMapEntity,
  findDeploymentEntity,
  headquartersSeat,
  includedNodeIds,
  resolveIndependentDeployments,
} from "./deployments.js";
import {
  currentOperationalStrength,
  deploymentStrength,
  directStrength,
  effectiveLocationForNode,
  permanentFormationStrength,
} from "./strength.js";
import {
  findEffectiveHeadquarters,
  headquartersProfile,
  type CommandedUnit,
  type HeadquartersProfile,
} from "./headquarters.js";
import {
  DeploymentError,
  type DeploymentEntity,
  type DeploymentStateView,
  type HeadquartersInfo,
  type MapEntity,
  type StrengthSummary,
} from "./types.js";
import type { GeoPoint } from "../model/types.js";

export interface OrbatQueryOptions {
  catalog?: EquipmentCatalog;
}

function asState(input: DeploymentStateView | FormationTree): DeploymentStateView {
  if ("formations" in input && input.formations) return input;
  return { formations: input as FormationTree };
}

export function getFormationSubtree(
  state: DeploymentStateView | FormationTree,
  nodeId: string,
): FormationTree {
  return extractSubtree(asState(state).formations, nodeId);
}

export function getFormationNodesInSubtree(
  state: DeploymentStateView | FormationTree,
  nodeId: string,
): FormationNode[] {
  return getFormationSubtree(state, nodeId).nodes;
}

/** 指定编制节点的本级直属人员装备。 */
export function getDirectStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: OrbatQueryOptions = {},
): StrengthSummary {
  return directStrength(state, nodeId, options);
}

/** 永久建制汇总：包含全部永久下级，不按部署去重。 */
export function getPermanentFormationStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: OrbatQueryOptions = {},
): StrengthSummary {
  return permanentFormationStrength(state, nodeId, options);
}

/** 当前作战兵力：若节点锚定独立部署则按部署去重，否则按永久子树，均扣除聚合损失。 */
export function getCurrentOperationalStrength(
  state: DeploymentStateView,
  nodeId: string,
  options: OrbatQueryOptions = {},
): StrengthSummary {
  return currentOperationalStrength(state, nodeId, options);
}

export function getDeploymentStrength(
  state: DeploymentStateView,
  deploymentIdOrNodeId: string,
  options: OrbatQueryOptions = {},
): StrengthSummary {
  const { deploymentId: _ignored, ...summary } = deploymentStrength(state, deploymentIdOrNodeId, options);
  return summary;
}

export interface EffectiveHeadquarters {
  deploymentId: string;
  formationNodeId: string;
  name: string;
  hq: HeadquartersInfo;
  location: GeoPoint;
  seatId?: string;
  inherited: boolean;
}

/** 指定编制节点当前有效（最近祖先）指挥部。 */
export function getEffectiveHeadquarters(
  state: DeploymentStateView,
  nodeId: string,
): EffectiveHeadquarters | null {
  const found = findEffectiveHeadquarters(state, nodeId);
  if (!found || !found.entity.hq) return null;
  const seatId = headquartersSeat(state.formations, state.commandAssignments, found.entity);
  return {
    deploymentId: found.entity.id,
    formationNodeId: found.entity.formationNodeId,
    name: found.entity.name,
    hq: structuredClone(found.entity.hq),
    location: { ...found.entity.location },
    ...(seatId ? { seatId } : {}),
    inherited: found.inherited,
  };
}

export interface EffectiveDeploymentLocation {
  deploymentId: string;
  location: GeoPoint;
  inherited: boolean;
}

/** 指定编制节点当前有效部署位置（未独立部署时继承最近祖先部署）。 */
export function getEffectiveDeploymentLocation(
  state: DeploymentStateView,
  nodeId: string,
): EffectiveDeploymentLocation | null {
  return effectiveLocationForNode(state, nodeId);
}

export function getHeadquartersProfile(
  state: DeploymentStateView,
  deploymentIdOrNodeId: string,
  options: OrbatQueryOptions = {},
): HeadquartersProfile {
  return headquartersProfile(state, deploymentIdOrNodeId, options);
}

export function getHeadquartersCommandedUnits(
  state: DeploymentStateView,
  deploymentIdOrNodeId: string,
  options: OrbatQueryOptions = {},
): CommandedUnit[] {
  return headquartersProfile(state, deploymentIdOrNodeId, options).commandedUnits;
}

/** 查询全部独立部署实体。 */
export function listIndependentDeployments(state: DeploymentStateView): DeploymentEntity[] {
  return resolveIndependentDeployments(state);
}

/** 查询指定编制节点或部署实体对应的地图实体。 */
export function getMapEntityForUnit(
  state: DeploymentStateView,
  unitIdOrNodeId: string,
): MapEntity | null {
  const doc = ensureDeploymentDocument(state);
  const rawId = unitIdOrNodeId.startsWith("map:") ? unitIdOrNodeId.slice(4) : unitIdOrNodeId;
  const exact = findDeploymentEntity(doc, rawId);
  if (exact) return deploymentToMapEntity(exact);
  if (!state.formations.nodes.some((node) => node.id === rawId)) return null;
  const found = effectiveDeploymentForNode(state.formations, doc, rawId);
  return found ? deploymentToMapEntity(found.deployment) : null;
}

/** 查询指定地图实体包含的编制节点（已排除更下层独立部署子树）。 */
export function getFormationNodesInMapEntity(
  state: DeploymentStateView,
  mapEntityId: string,
): FormationNode[] {
  const doc = ensureDeploymentDocument(state);
  const deploymentId = mapEntityId.startsWith("map:") ? mapEntityId.slice(4) : mapEntityId;
  const entity = findDeploymentEntity(doc, deploymentId);
  if (!entity) throw new DeploymentError("UNKNOWN_DEPLOYMENT", `地图实体不存在：${mapEntityId}`);
  const ids = new Set(includedNodeIds(state.formations, doc, entity.id));
  return state.formations.nodes.filter((node) => ids.has(node.id));
}

export function listMapEntities(state: DeploymentStateView): MapEntity[] {
  return resolveIndependentDeployments(state).map(deploymentToMapEntity);
}

export function getEffectiveCommandInfo(
  state: DeploymentStateView,
  nodeId: string,
): { seat: string | null; deploymentId: string | null } {
  const doc = ensureDeploymentDocument(state);
  const found = effectiveDeploymentForNode(state.formations, doc, nodeId);
  return {
    seat: state.commandAssignments ? effectiveSeat(state.formations, state.commandAssignments, nodeId) : null,
    deploymentId: found?.deployment.id ?? null,
  };
}

export type { CommandedUnit, HeadquartersProfile, MapEntity, StrengthSummary };
