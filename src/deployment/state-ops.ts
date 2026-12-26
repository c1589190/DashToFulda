import type { Logger } from "../logging/logger.js";
import { validateFormationTree } from "../formations/validate.js";
import type { FormationTree } from "../formations/model.js";
import type { GeoPoint, Side } from "../model/types.js";
import {
  DeploymentError,
  type DeploymentDocument,
  type DeploymentEntity,
  type DeploymentKind,
  type DeploymentStateView,
  type HeadquartersInfo,
  type LegacyUnitLike,
} from "./types.js";
import {
  effectiveDeploymentForNode,
  ensureDeploymentDocument,
  findDeploymentEntity,
  resolveDeployments,
} from "./deployments.js";
import { validateDeployments } from "./validate.js";
import { syncUnitProjection } from "./projection.js";
import { echelonInfo } from "../formations/echelon.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import { assertSplitConservesLoss } from "./accounting.js";
import { validateOperationalConsistency } from "./consistency.js";
import { actionGateForNode } from "../reforger/guards.js";
import { deploymentStrength } from "./strength.js";
import { readinessSecond, ReadinessError, type CarryingCapacity } from "../readiness/model.js";
import { mergeDeploymentReadiness, requireReadinessCheckpoint, splitDeploymentReadiness } from "../readiness/formation.js";

export interface DeployNodeInput {
  id?: string;
  nodeId: string;
  name?: string;
  location: GeoPoint;
  kind?: DeploymentKind;
  hq?: HeadquartersInfo;
  side?: Side;
  metadata?: Record<string, unknown>;
  carryingCapacity?: CarryingCapacity;
}

export interface DeployNodeOptions {
  logger?: Logger;
  catalog?: EquipmentCatalog;
  validateConsistency?: boolean;
  readinessAtSecond?: number;
  reattachmentBasis?: string;
}

function assertReforgerDeployGate(state: DeploymentStateView & { hour?: number }, nodeId: string): void {
  if (!(state as unknown as { reforger?: unknown }).reforger) return;
  const gate = actionGateForNode(state as never, nodeId, state.hour ?? 0);
  if (gate && !gate.allowed) {
    throw new DeploymentError(
      "REFORGER_NOT_READY",
      `返德者单位尚未就绪，不能调整部署：${nodeId}`,
      nodeId,
      { details: { reason: `reforger-${gate.reason ?? "not-ready"}`, readyHour: gate.readyHour } },
    );
  }
}

function sideOfNodeOrAncestors(tree: FormationTree, nodeId: string): Side | undefined {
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

function inferName(tree: FormationTree, nodeId: string): string {
  const node = tree.nodes.find((item) => item.id === nodeId);
  return node?.name ?? node?.short_name ?? node?.callsign ?? nodeId;
}

function inferHq(tree: FormationTree, nodeId: string, input: HeadquartersInfo | undefined): HeadquartersInfo | undefined {
  if (input) return input;
  const node = tree.nodes.find((item) => item.id === nodeId);
  if (!node) return undefined;
  if (node.type === "headquarters" || node.branch === "headquarters") {
    return {
      echelon: node.echelon ?? "brigade",
      type: "headquarters",
      ...(node.short_name ? { note: node.short_name } : {}),
    };
  }
  return undefined;
}

/** 新增独立部署实体（整师集中部署或任意下级脱离部署）。 */
export function deployFormationNode<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T,
  input: DeployNodeInput,
  options: DeployNodeOptions = {},
): T {
  const logger = options.logger;
  try {
    const nodes = validateFormationTree(state.formations);
    const node = nodes.get(input.nodeId);
    if (!node) {
      throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${input.nodeId}`);
    }
    assertReforgerDeployGate(state, input.nodeId);
    const doc = ensureDeploymentDocument(state);
    if (doc.entities.some((entity) => entity.formationNodeId === input.nodeId)) {
      throw new DeploymentError("DUPLICATE_DEPLOYMENT", `节点 ${input.nodeId} 已存在部署实体`);
    }
    validateDeployments(state.formations, doc, logger);
    assertSplitConservesLoss(state, doc, input.nodeId, options.catalog);
    const side = input.side ?? node.side ?? sideOfNodeOrAncestors(state.formations, input.nodeId);
    if (!side) throw new DeploymentError("INVALID_DEPLOYMENT", `无法确定部署节点 ${input.nodeId} 的阵营`);
    const kind = input.kind ?? "detachment";
    const hq = kind === "headquarters" ? inferHq(state.formations, input.nodeId, input.hq) : input.hq;
    if (kind === "headquarters" && !hq) {
      throw new DeploymentError("INVALID_DEPLOYMENT", `指挥部部署 ${input.nodeId} 缺少 hq 信息`);
    }
    if (hq && !echelonInfo(hq.echelon)) {
      throw new DeploymentError("INVALID_DEPLOYMENT", `指挥部级别无效：${hq.echelon}`);
    }
    let id = input.id ?? `dep-${input.nodeId}`;
    while (doc.entities.some((entity) => entity.id === id)) id = `${id}-${doc.entities.length + 1}`;
    const entity: DeploymentEntity = {
      id,
      name: input.name ?? inferName(state.formations, input.nodeId),
      side,
      kind,
      formationNodeId: input.nodeId,
      location: { ...input.location },
      ...(hq ? { hq } : {}),
      ...(input.metadata ? { metadata: structuredClone(input.metadata) } : {}),
      source: "explicit",
    };
    const parent = effectiveDeploymentForNode(state.formations, doc, node.id)?.deployment;
    if (parent?.readiness) {
      if (!input.carryingCapacity) throw new ReadinessError("NEEDS_RULING", "分遣须明确划拨的携行容量");
      const split = splitDeploymentReadiness(parent.readiness, input.carryingCapacity, options.readinessAtSecond ?? readinessSecond(state.hour ?? 0));
      parent.readiness = split.parent;
      entity.readiness = split.child;
    } else if (input.carryingCapacity) {
      throw new ReadinessError("NEEDS_RULING", "缺少母部署携行库存，不能凭容量创建储备");
    }
    doc.entities.push(entity);
    validateDeployments(state.formations, doc, logger);
    const next = syncUnitProjection(
      { ...state, deployments: doc },
      { logger, ...(options.catalog ? { catalog: options.catalog } : {}) },
    );
    if (options.validateConsistency !== false) {
      validateOperationalConsistency(next, {
        ...(options.catalog ? { catalog: options.catalog } : {}),
      });
    }
    logger?.info("deployment.detached", {
      operation: "deployment",
      result: "ok",
      ...(state.campaignId ? { campaignId: state.campaignId } : {}),
      ...(state.hour !== undefined ? { gameHour: state.hour } : {}),
      counts: {
        entities: doc.entities.length,
        kind: entity.kind,
      },
      debug: { unitId: entity.id },
    });
    return next as T;
  } catch (error) {
    if (error instanceof DeploymentError || error instanceof ReadinessError) {
      logger?.warn("deployment.validation_failed", {
        operation: "deployment",
        result: "failed",
        errorCode: error.code,
        counts: { entities: state.deployments?.entities.length ?? 0, officialStateChanged: false },
      });
    }
    throw error;
  }
}

export function deployHeadquarters<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T,
  input: Omit<DeployNodeInput, "kind"> & { hq: HeadquartersInfo },
  options: DeployNodeOptions = {},
): T {
  return deployFormationNode(state, { ...input, kind: "headquarters" }, options);
}

/** 解除独立部署并归建；更深层嵌套的独立部署实体保持存在。 */
export function reattachFormation<T extends DeploymentStateView & { formations: FormationTree; units?: Record<string, LegacyUnitLike> }>(
  state: T,
  deploymentIdOrNodeId: string,
  options: DeployNodeOptions = {},
): T {
  const logger = options.logger;
  try {
    const doc = ensureDeploymentDocument(state);
    validateDeployments(state.formations, doc, logger);
    const entity = findDeploymentEntity(doc, deploymentIdOrNodeId);
    if (!entity) {
      throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${deploymentIdOrNodeId}`);
    }
    assertReforgerDeployGate(state, entity.formationNodeId);
    const nextDoc: DeploymentDocument = {
      ...doc,
      entities: doc.entities.filter((item) => item.id !== entity.id),
    };
    const parent = effectiveDeploymentForNode(state.formations, nextDoc, entity.formationNodeId)?.deployment;
    if (entity.metadata?.groundGroup) {
      const {r2PendingWithdrawals:pending,r2GroundContacts:contacts}=state as Pick<import('../model/campaign.js').CampaignState,'r2PendingWithdrawals'|'r2GroundContacts'>;
      if(contacts?.some(p=>p.red===entity.id || p.blue===entity.id)) throw new ReadinessError('NEEDS_RULING','GROUND_REATTACHMENT_CONFLICT');
      if (!parent || !options.reattachmentBasis?.trim() || entity.metadata.groundSource!==parent.id ||
          parent.location.lon!==entity.location.lon || parent.location.lat!==entity.location.lat ||
          pending?.some(task=>task.deploymentId===entity.id || task.deploymentId===parent.id)) {
        throw new ReadinessError('NEEDS_RULING','GROUND_REATTACHMENT_CONFLICT');
      }
    }
    if (entity.readiness || parent?.readiness) {
      if (!entity.readiness || !parent?.readiness) throw new ReadinessError("NEEDS_RULING", "归建双方须有明确的部署战备余额");
      const parentPeople = deploymentStrength(state, parent.id, options).personnel;
      const childPeople = deploymentStrength(state, entity.id, options).personnel;
      if (!parentPeople.complete || !childPeople.complete) throw new ReadinessError("NEEDS_RULING", "归建双方人员余额须完整");
      parent.readiness = mergeDeploymentReadiness(parent.readiness, entity.readiness,
        options.readinessAtSecond ?? readinessSecond(state.hour ?? 0), { parent: parentPeople.total, child: childPeople.total });
    }
    const units = { ...(state.units ?? {}) };
    delete units[entity.id];
    const next = syncUnitProjection(
      { ...state, deployments: nextDoc, units },
      { logger, ...(options.catalog ? { catalog: options.catalog } : {}) },
    );
    if (options.validateConsistency !== false) {
      validateOperationalConsistency(next, {
        ...(options.catalog ? { catalog: options.catalog } : {}),
      });
    }
    logger?.info("deployment.reattached", {
      operation: "deployment",
      result: "ok",
      ...(state.campaignId ? { campaignId: state.campaignId } : {}),
      ...(state.hour !== undefined ? { gameHour: state.hour } : {}),
      counts: { entities: nextDoc.entities.length },
      debug: { unitId: entity.id },
    });
    return next as T;
  } catch (error) {
    if (error instanceof DeploymentError || error instanceof ReadinessError) {
      logger?.warn("deployment.validation_failed", {
        operation: "deployment",
        result: "failed",
        errorCode: error.code,
        counts: { entities: state.deployments?.entities.length ?? 0, officialStateChanged: false },
      });
    }
    throw error;
  }
}

export function moveDeployment<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T,
  deploymentIdOrNodeId: string,
  location: GeoPoint,
  options: DeployNodeOptions = {},
): T {
  return moveDeployments(state, [{ id: deploymentIdOrNodeId, location }], options);
}

/** 同一段机动的实到点在独立副本上逐个验权、核时，全部通过后一次刷新投影与守恒账。 */
export function moveDeployments<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T, moves: readonly { id: string; location: GeoPoint; readinessAtSecond?: number }[],
  options: DeployNodeOptions = {},
): T {
  const doc = ensureDeploymentDocument(state);
  validateDeployments(state.formations, doc, options.logger);
  const moved = new Set<string>();
  for (const { id, location, readinessAtSecond } of moves) {
    const entity = findDeploymentEntity(doc, id);
    if (!entity) throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${id}`);
    if (moved.has(entity.id)) throw new DeploymentError("DUPLICATE_DEPLOYMENT", "同批不能重复移动同一部署", entity.id);
    moved.add(entity.id);
    assertReforgerDeployGate(state, entity.formationNodeId);
    if (entity.readiness && (entity.location.lat !== location.lat || entity.location.lon !== location.lon)) {
      requireReadinessCheckpoint(entity.readiness, readinessAtSecond ?? options.readinessAtSecond ?? readinessSecond(state.hour ?? 0));
      delete entity.readiness.route;
    }
    entity.location = { ...location };
  }
  validateDeployments(state.formations, doc, options.logger);
  const next = syncUnitProjection(
    { ...state, deployments: doc },
    { logger: options.logger, ...(options.catalog ? { catalog: options.catalog } : {}) },
  );
  if (options.validateConsistency !== false) {
    validateOperationalConsistency(next, {
      ...(options.catalog ? { catalog: options.catalog } : {}),
    });
  }
  options.logger?.info("deployment.moved", {
    operation: "deployment",
    result: "ok",
    counts: { entities: doc.entities.length },
    ...(moved.size === 1 ? { debug: { unitId: moved.values().next().value! } } : {}),
  });
  return next as T;
}

export function listDeploymentEntities(state: DeploymentStateView, logger?: Logger): DeploymentEntity[] {
  return resolveDeployments(state, logger);
}
