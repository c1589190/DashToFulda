import type { Logger } from "../logging/logger.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import { validateFormationTree, withFormationIndex } from "../formations/validate.js";
import type { FormationTree } from "../formations/model.js";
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
import {
  effectiveDeploymentForNode,
  ensureDeploymentDocument,
  findDeploymentEntity,
  includedNodeIds,
} from "./deployments.js";
import { validateDeployments } from "./validate.js";
import { syncUnitProjection } from "./projection.js";
import {
  applyDirectLossPlan,
  normalizeLossAmounts,
  validateAggregateLoss,
  validateDirectLoss,
} from "./loss-validation.js";
import { validateOperationalConsistency } from "./consistency.js";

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
  /** 关键状态变更默认执行全局一致性校验；测试可显式关闭以测量原始路径。 */
  validateConsistency?: boolean;
}

export interface ApplyLossResult<T> {
  state: T;
  record: LossRecord;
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

function recordMeta(request: LossRequest): Pick<LossRecord, "hour" | "source" | "note"> {
  return {
    ...(request.hour !== undefined ? { hour: request.hour } : {}),
    ...(request.source ? { source: request.source } : {}),
    ...(request.note ? { note: request.note } : {}),
  };
}

/** 应用一次损失：单节点/明确节点直接扣减直属，多节点部署记录聚合未分配损失；全字段校验后一次提交。 */
export function applyLoss<T extends DeploymentStateView & { formations: FormationTree }>(
  state: T,
  request: LossRequest,
  options: ApplyLossOptions = {},
): ApplyLossResult<T> {
  const working = structuredClone(state);
  const record = applyToCopy(working, request, options);
  const synced = syncUnitProjection(working, options);
  if (options.validateConsistency !== false) validateOperationalConsistency(synced, { catalog: options.catalog });
  return { state: synced as T, record };
}

/** R2 每场可有数百笔直属扣账。同一个隔离副本按序核对余额，末尾统一投影，一笔失败则整批丢弃。 */
export function applyDirectBatch<T extends DeploymentStateView & { formations: FormationTree }>(state: T, requests: LossRequest[], catalog?: EquipmentCatalog): T {
  if (!requests.length) return state;
  const working = structuredClone(state);
  return withFormationIndex(working.formations, () => {
    validateDeployments(working.formations, ensureDeploymentDocument(working));
    for (const request of requests) {
      if (!request.formationNodeId) throw new DeploymentError('UNKNOWN_LOSS_TARGET', '批量扣账需要明确节点');
      applyToCopy(working, request, { catalog }, true);
    }
    const synced = syncUnitProjection(working, { catalog });
    validateOperationalConsistency(synced, { catalog });
    return synced as T;
  });
}

function applyToCopy(working: DeploymentStateView, request: LossRequest, options: ApplyLossOptions, batch = false): LossRecord {
  const amounts = normalizeLossAmounts(request, options.catalog);
  const tree = validateFormationTree(working.formations);
  const ledger: LossLedger = working.lossLedger
    ? working.lossLedger
    : { schemaVersion: 1, records: [] };
  const id = nextLossId(ledger.records, request.id);
  let record: LossRecord;

  if (request.formationNodeId) {
    if (!tree.has(request.formationNodeId)) {
      throw new DeploymentError("UNKNOWN_FORMATION_NODE", `编制节点不存在：${request.formationNodeId}`);
    }
    // 批量扣账已经复制并校验部署，逐笔只读其归属；数量仍在工作编制上顺序核减。
    const doc = working.deployments ?? ensureDeploymentDocument(working);
    if (!batch) validateDeployments(working.formations, doc, options.logger);
    const plan = validateDirectLoss(working, doc, request.formationNodeId, amounts, options.catalog);
    applyDirectLossPlan(plan);
    const deployment = effectiveDeploymentForNode(working.formations, doc, request.formationNodeId)?.deployment;
    record = {
      id,
      allocation: "direct",
      targetNodeId: request.formationNodeId,
      ...(deployment ? { targetDeploymentId: deployment.id } : {}),
      personnel: amounts.personnel,
      equipment: amounts.equipment,
      ...recordMeta(request),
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
      const nodeId = included[0]!;
      const plan = validateDirectLoss(working, doc, nodeId, amounts, options.catalog);
      applyDirectLossPlan(plan);
      record = {
        id,
        allocation: "direct",
        targetNodeId: nodeId,
        targetDeploymentId: entity.id,
        personnel: amounts.personnel,
        equipment: amounts.equipment,
        ...recordMeta(request),
      };
    } else {
      validateAggregateLoss(working, entity, amounts, options.catalog);
      record = {
        id,
        allocation: "aggregate",
        targetNodeId: entity.formationNodeId,
        targetDeploymentId: entity.id,
        personnel: amounts.personnel,
        equipment: amounts.equipment,
        ...recordMeta(request),
      };
    }
  }

  ledger.records.push(record);
  working.lossLedger = ledger;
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
  return record;
}

export function lossLedgerOf(state: DeploymentStateView): LossLedger {
  return structuredClone(state.lossLedger ?? { schemaVersion: 1, records: [] });
}

export function unitsOfState(state: DeploymentStateView): Record<string, LegacyUnitLike> {
  return state.units ?? {};
}

export type { DeploymentDocument, GeoPoint, Side, UnitSymbolLike };
