import type { Logger } from "../logging/logger.js";
import { validateFormationTree } from "../formations/validate.js";
import { FormationError, type FormationTree } from "../formations/model.js";
import { isSide } from "../model/types.js";
import { validateReadinessBalance } from "../readiness/rules.js";
import {
  DeploymentError,
  type DeploymentDocument,
  type DeploymentEntity,
  type DeploymentStateView,
  type HeadquartersInfo,
  type LossLedger,
  type LossRecord,
} from "./types.js";

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function validLocation(location: unknown): boolean {
  if (!location || typeof location !== "object") return false;
  const point = location as { lon?: unknown; lat?: unknown };
  return (
    typeof point.lon === "number" &&
    typeof point.lat === "number" &&
    Number.isFinite(point.lon) &&
    Number.isFinite(point.lat) &&
    point.lon >= -180 &&
    point.lon <= 180 &&
    point.lat >= -90 &&
    point.lat <= 90
  );
}

function logFailure(logger: Logger | undefined, error: unknown, action: string, entities: number): void {
  if (!logger) return;
  if (error instanceof DeploymentError) {
    logger.warn("deployment.validation_failed", {
      operation: "deployment",
      result: "failed",
      errorCode: error.code,
      counts: { action: 1, entities, officialStateChanged: false },
    });
  } else if (error instanceof FormationError) {
    logger.warn("deployment.validation_failed", {
      operation: "deployment",
      result: "failed",
      errorCode: error.code,
      counts: { action: 1, entities, officialStateChanged: false },
    });
  }
  void action;
}

export function validateHeadquartersInfo(info: unknown, entityId: string): HeadquartersInfo {
  if (!info || typeof info !== "object" || Array.isArray(info)) {
    throw new DeploymentError("INVALID_DEPLOYMENT", `指挥部 ${entityId} 缺少 hq 信息`, entityId);
  }
  const input = info as Record<string, unknown>;
  if (typeof input.echelon !== "string" || typeof input.type !== "string") {
    throw new DeploymentError("INVALID_DEPLOYMENT", `指挥部 ${entityId} 缺少级别或类型`, entityId);
  }
  if (input.commandScope !== undefined) {
    if (!Array.isArray(input.commandScope) || input.commandScope.some((item) => typeof item !== "string")) {
      throw new DeploymentError("INVALID_DEPLOYMENT", `指挥部 ${entityId} 指挥范围无效`, entityId);
    }
  }
  return {
    echelon: input.echelon,
    type: input.type,
    ...(typeof input.seatId === "string" ? { seatId: input.seatId } : {}),
    ...(Array.isArray(input.commandScope) ? { commandScope: [...input.commandScope] } : {}),
    ...(typeof input.note === "string" ? { note: input.note } : {}),
  };
}

export function validateDeployments(
  tree: FormationTree,
  doc: DeploymentDocument | undefined,
  logger?: Logger,
): Map<string, DeploymentEntity> {
  const count = doc?.entities?.length ?? 0;
  try {
    if (!doc) return new Map();
    if (doc.schemaVersion !== 1 || !Array.isArray(doc.entities)) {
      throw new DeploymentError("INVALID_DEPLOYMENT", "部署文档版本或实体列表无效");
    }
    const nodes = validateFormationTree(tree);
    const byId = new Map<string, DeploymentEntity>();
    const anchors = new Map<string, string>();
    for (const entity of doc.entities) {
      if (!entity || typeof entity.id !== "string" || entity.id.trim() === "") {
        throw new DeploymentError("INVALID_DEPLOYMENT", "部署实体缺少 ID");
      }
      if (byId.has(entity.id)) {
        throw new DeploymentError("DUPLICATE_DEPLOYMENT_ID", `部署实体 ID 重复：${entity.id}`, entity.id);
      }
      if (!nodes.has(entity.formationNodeId)) {
        throw new DeploymentError(
          "UNKNOWN_FORMATION_NODE",
          `部署实体 ${entity.id} 引用未知编制节点：${entity.formationNodeId}`,
          entity.id,
        );
      }
      if (!isSide(entity.side)) {
        throw new DeploymentError("INVALID_DEPLOYMENT", `部署实体 ${entity.id} 阵营无效`, entity.id);
      }
      const node = nodes.get(entity.formationNodeId)!;
      if (node.side && node.side !== entity.side) {
        throw new DeploymentError("CROSS_SIDE_DEPLOYMENT", `部署实体 ${entity.id} 与编制节点阵营不一致`, entity.id);
      }
      if (entity.readiness !== undefined) {
        try {
          validateReadinessBalance(entity.readiness);
        } catch {
          throw new DeploymentError("INVALID_DEPLOYMENT", "部署战备余额无效", entity.id);
        }
      }
      if (!validLocation(entity.location)) {
        throw new DeploymentError("INVALID_LOCATION", `部署实体 ${entity.id} 坐标无效`, entity.id);
      }
      if (!["formation", "detachment", "headquarters"].includes(entity.kind)) {
        throw new DeploymentError("INVALID_DEPLOYMENT", `部署实体 ${entity.id} 类型无效`, entity.id);
      }
      if (entity.kind === "headquarters") {
        validateHeadquartersInfo(entity.hq, entity.id);
      } else if (entity.hq !== undefined) {
        validateHeadquartersInfo(entity.hq, entity.id);
      }
      const existingAnchor = anchors.get(entity.formationNodeId);
      if (existingAnchor) {
        throw new DeploymentError(
          "DUPLICATE_DEPLOYMENT",
          `编制节点 ${entity.formationNodeId} 已被部署实体 ${existingAnchor} 锚定`,
          entity.id,
        );
      }
      anchors.set(entity.formationNodeId, entity.id);
      byId.set(entity.id, entity);
    }
    logger?.debugEvent("deployment.validated", {
      operation: "deployment",
      result: "ok",
      counts: { entities: byId.size },
    });
    return byId;
  } catch (error) {
    logFailure(logger, error, "validate", count);
    throw error;
  }
}

export function validateLossLedger(
  tree: FormationTree,
  ledger: LossLedger | undefined,
  logger?: Logger,
): Map<string, LossRecord> {
  const count = ledger?.records?.length ?? 0;
  try {
    if (!ledger) return new Map();
    if (ledger.schemaVersion !== 1 || !Array.isArray(ledger.records)) {
      throw new DeploymentError("INVALID_LOSS", "损失账版本或记录列表无效");
    }
    const nodes = validateFormationTree(tree);
    const byId = new Map<string, LossRecord>();
    for (const record of ledger.records) {
      if (!record.id || byId.has(record.id)) {
        throw new DeploymentError("DUPLICATE_LOSS", `损失记录 ID 重复：${record.id || "(空)"}`);
      }
      if (record.allocation !== "direct" && record.allocation !== "aggregate") {
        throw new DeploymentError("INVALID_LOSS", `损失记录 ${record.id} 分配方式无效`);
      }
      if (!nodes.has(record.targetNodeId)) {
        throw new DeploymentError("UNKNOWN_LOSS_TARGET", `损失记录 ${record.id} 引用未知节点`);
      }
      if (!Number.isInteger(record.personnel) || record.personnel < 0) {
        throw new DeploymentError("INVALID_LOSS", `损失记录 ${record.id} 人员损失无效`);
      }
      for (const [key, value] of Object.entries(record.equipment ?? {})) {
        if (!Number.isInteger(value) || value < 0) {
          throw new DeploymentError("INVALID_LOSS", `损失记录 ${record.id} 装备 ${key} 损失无效`);
        }
      }
      byId.set(record.id, record);
    }
    return byId;
  } catch (error) {
    logFailure(logger, error, "validate_loss", count);
    throw error;
  }
}
