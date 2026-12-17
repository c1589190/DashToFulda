import type { Logger } from "../logging/logger.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import { canonicalEquipmentKey, resolveEquipmentId } from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import type { FormationTree, Quantity } from "../formations/model.js";
import type { GeoPoint, Side } from "../model/types.js";
import {
  DeploymentError,
  type DeploymentDocument,
  type DeploymentStateView,
  type LegacyUnitLike,
  type LossLedger,
  type LossRecord,
  type UnitSymbolLike,
} from "./types.js";
import { ensureDeploymentDocument, findDeploymentEntity, includedNodeIds } from "./deployments.js";
import {
  cumulativeLossesForDeployment,
  deploymentStrength,
  equipmentTotals,
} from "./strength.js";
import { validateDeployments } from "./validate.js";
import { syncUnitProjection } from "./projection.js";

export interface LossRequest {
  id?: string;
  /** 旧版/部署单位 ID；与 deploymentId 等价。 */
  unitId?: string;
  deploymentId?: string;
  /** 明确指定受损编制节点时直接扣减该节点直属数量。 */
  formationNodeId?: string;
  personnel?: number;
  equipment?: Record<string, number>;
  hour?: number;
  source?: string;
  note?: string;
}

export interface ApplyLossOptions {
  catalog?: EquipmentCatalog;
  logger?: Logger;
}

export interface ApplyLossResult<T> {
  state: T;
  record: LossRecord;
}

function findDirectEquipmentKey(
  direct: Record<string, Quantity>,
  requestedKey: string,
  catalog: EquipmentCatalog | undefined,
): string | null {
  if (Object.prototype.hasOwnProperty.call(direct, requestedKey)) return requestedKey;
  const canonical = resolveEquipmentId(catalog, requestedKey) ?? requestedKey;
  if (Object.prototype.hasOwnProperty.call(direct, canonical)) return canonical;
  for (const key of Object.keys(direct)) {
    if ((resolveEquipmentId(catalog, key) ?? key) === canonical) return key;
  }
  return null;
}

function checkNonNegativeLoss(request: LossRequest): { personnel: number; equipment: Record<string, number> } {
  const personnel = request.personnel ?? 0;
  if (!Number.isInteger(personnel) || personnel < 0) {
    throw new DeploymentError("INVALID_LOSS", "人员损失必须是非负整数");
  }
  const equipment: Record<string, number> = {};
  for (const [key, raw] of Object.entries(request.equipment ?? {})) {
    if (!Number.isInteger(raw) || raw < 0) {
      throw new DeploymentError("INVALID_LOSS", `装备 ${key} 损失必须是非负整数`);
    }
    equipment[key] = raw;
  }
  return { personnel, equipment };
}

function nextLossId(records: LossRecord[], requested?: string): string {
  if (requested !== undefined) {
    if (!requested.trim()) throw new DeploymentError("INVALID_LOSS", "损失记录 ID 不能为空");
    if (records.some((record) => record.id === requested)) {
      throw new DeploymentError("DUPLICATE_LOSS", `损失记录 ID 重复：${requested}`);
    }
    return requested;
  }
  let index = records.length + 1;
  while (records.some((record) => record.id === `loss-${index}`)) index += 1;
  return `loss-${index}`;
}

function applyDirectLoss(
  working: DeploymentStateView & { formations: FormationTree },
  nodeId: string,
  request: { personnel: number; equipment: Record<string, number> },
  catalog: EquipmentCatalog | undefined,
): void {
  const nodes = validateFormationTree(working.formations);
  const node = nodes.get(nodeId);
  if (!node) throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${nodeId}`);
  if (request.personnel > 0) {
    const current = node.direct.personnel;
    if (current.status !== "known" && current.status !== "estimated") {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 人数为未知或歧义，不能直接扣损`);
    }
    const value = current.value ?? 0;
    if (request.personnel > value) {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 人员损失超过现有余额`);
    }
    current.value = value - request.personnel;
  }
  for (const [rawKey, count] of Object.entries(request.equipment)) {
    if (count === 0) continue;
    const key = findDirectEquipmentKey(node.direct.equipment ?? {}, rawKey, catalog);
    if (!key) {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 没有装备 ${rawKey} 可供扣减`);
    }
    const quantity = node.direct.equipment![key]!;
    if (quantity.status !== "known" && quantity.status !== "estimated") {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 装备 ${rawKey} 数量未知，不能直接扣损`);
    }
    const value = quantity.value ?? 0;
    if (count > value) {
      throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `节点 ${nodeId} 装备 ${rawKey} 损失超过余额`);
    }
    quantity.value = value - count;
  }
}

function applyAggregateLoss(
  working: DeploymentStateView,
  entityId: string,
  request: { personnel: number; equipment: Record<string, number> },
  catalog: EquipmentCatalog | undefined,
): { targetNodeId: string; targetDeploymentId: string; equipment: Record<string, number> } {
  const doc = ensureDeploymentDocument(working);
  const entity = findDeploymentEntity(doc, entityId);
  if (!entity) throw new DeploymentError("UNKNOWN_DEPLOYMENT", `部署实体不存在：${entityId}`, entityId);
  const summary = deploymentStrength(working, entity.id, { ...(catalog ? { catalog } : {}) });
  if (request.personnel > summary.personnel.total) {
    throw new DeploymentError("LOSS_EXCEEDS_AVAILABLE", `部署 ${entity.id} 人员损失超过当前作战兵力`);
  }
  const normalizedEquipment: Record<string, number> = {};
  for (const [rawKey, count] of Object.entries(request.equipment)) {
    const canonical = canonicalEquipmentKey(catalog, rawKey);
    if (count > 0) {
      const available = summary.equipment[canonical]?.total ?? summary.equipment[rawKey]?.total ?? 0;
      if (count > available) {
        throw new DeploymentError(
          "LOSS_EXCEEDS_AVAILABLE",
          `部署 ${entity.id} 装备 ${rawKey} 损失超过当前余额`,
        );
      }
    }
    normalizedEquipment[canonical] = (normalizedEquipment[canonical] ?? 0) + count;
  }
  return {
    targetNodeId: entity.formationNodeId,
    targetDeploymentId: entity.id,
    equipment: normalizedEquipment,
  };
}

/** 应用一次损失：单节点部署直接扣减直属，多节点部署记录聚合未分配损失。 */
export function applyLoss<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T,
  request: LossRequest,
  options: ApplyLossOptions = {},
): ApplyLossResult<T> {
  const amounts = checkNonNegativeLoss(request);
  const working = structuredClone(state);
  const nodes = validateFormationTree(working.formations);
  const ledger: LossLedger = working.lossLedger
    ? structuredClone(working.lossLedger)
    : { schemaVersion: 1, records: [] };
  const id = nextLossId(ledger.records, request.id);
  let record: LossRecord;

  if (request.formationNodeId) {
    if (!nodes.has(request.formationNodeId)) {
      throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${request.formationNodeId}`);
    }
    applyDirectLoss(working, request.formationNodeId, amounts, options.catalog);
    const doc = ensureDeploymentDocument(working);
    const deployment = doc.entities.find((entity) => entity.formationNodeId === request.formationNodeId) ??
      [...doc.entities].reverse().find((entity) => includedNodeIds(working.formations, doc, entity.id).includes(request.formationNodeId!));
    record = {
      id,
      allocation: "direct",
      targetNodeId: request.formationNodeId,
      ...(deployment ? { targetDeploymentId: deployment.id } : {}),
      personnel: amounts.personnel,
      equipment: Object.fromEntries(
        Object.entries(amounts.equipment).map(([key, count]) => [canonicalEquipmentKey(options.catalog, key), count]),
      ),
      ...(request.hour !== undefined ? { hour: request.hour } : {}),
      ...(request.source ? { source: request.source } : {}),
      ...(request.note ? { note: request.note } : {}),
    };
  } else {
    const targetId = request.deploymentId ?? request.unitId;
    if (!targetId) throw new DeploymentError("UNKNOWN_LOSS_TARGET", "损失请求缺少目标单位或编制节点");
    const doc = ensureDeploymentDocument(working);
    validateDeployments(working.formations, doc, options.logger);
    const entity = findDeploymentEntity(doc, targetId);
    if (!entity) throw new DeploymentError("UNKNOWN_LOSS_TARGET", `损失目标不存在：${targetId}`);
    const included = includedNodeIds(working.formations, doc, entity.id);
    if (included.length === 1) {
      applyDirectLoss(working, included[0]!, amounts, options.catalog);
      record = {
        id,
        allocation: "direct",
        targetNodeId: included[0]!,
        targetDeploymentId: entity.id,
        personnel: amounts.personnel,
        equipment: Object.fromEntries(
          Object.entries(amounts.equipment).map(([key, count]) => [canonicalEquipmentKey(options.catalog, key), count]),
        ),
        ...(request.hour !== undefined ? { hour: request.hour } : {}),
        ...(request.source ? { source: request.source } : {}),
        ...(request.note ? { note: request.note } : {}),
      };
    } else {
      const aggregate = applyAggregateLoss(working, entity.id, amounts, options.catalog);
      record = {
        id,
        allocation: "aggregate",
        targetNodeId: aggregate.targetNodeId,
        targetDeploymentId: aggregate.targetDeploymentId,
        personnel: amounts.personnel,
        equipment: aggregate.equipment,
        ...(request.hour !== undefined ? { hour: request.hour } : {}),
        ...(request.source ? { source: request.source } : {}),
        ...(request.note ? { note: request.note } : {}),
      };
    }
  }

  ledger.records.push(record);
  working.lossLedger = ledger;
  const synced = syncUnitProjection(working, options);
  options.logger?.info("formation.loss_applied", {
    operation: "formation",
    result: "ok",
    ...(working.hour !== undefined ? { gameHour: working.hour } : {}),
    counts: {
      allocation: record.allocation === "aggregate" ? 1 : 0,
      personnel: record.personnel,
      equipment: Object.values(record.equipment).reduce((sum, value) => sum + value, 0),
    },
  });
  return { state: synced as T, record };
}

export function lossLedgerOf(state: DeploymentStateView): LossLedger {
  return structuredClone(state.lossLedger ?? { schemaVersion: 1, records: [] });
}

export function unitsOfState(state: DeploymentStateView): Record<string, LegacyUnitLike> {
  return state.units ?? {};
}

export type { DeploymentDocument, GeoPoint, Side, UnitSymbolLike };
