import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import {
  applyLoss,
  checkOperationalConsistency,
  DeploymentError,
  ensureDeploymentDocument,
  findDeploymentEntity,
  syncUnitProjection,
} from "../deployment/index.js";
import { MORALE_ORDER } from "../simulation/r1-morale.js";
import { invalidateR1MoralePower } from "../simulation/r1-units.js";
import type { MoraleLevel } from "../simulation/r1-types.js";
import { readinessSecond } from "../readiness/model.js";
import { requireReadinessCheckpoint } from "../readiness/formation.js";
import { applyReadinessCorrection, currentReadinessValue, isReadinessCorrection, normalizeReadinessCorrection } from "./readiness-correction.js";
import { applyPowerCorrection, currentPowerCorrection, normalizePowerCorrection } from "./combat-power-correction.js";
import { correctReport } from "../intelligence/index.js";
import { canonicalJson, digestOf } from "../storage/digest.js";
import { diffStatesForPreview } from "./compare.js";
import {
  branchLineage,
  nodeStateForView,
  type TimelineView,
} from "./store.js";
import type {
  ApplyCorrectionInput,
  CorrectionChange,
  CorrectionIssue,
  CorrectionPreviewResult,
  CorrectionTarget,
  PreviewCorrectionInput,
  TimelineBranchRecord,
  TimelineNodeRecord,
} from "./types.js";

export interface CorrectionEvaluation {
  valid: boolean;
  issues: CorrectionIssue[];
  changes: Array<{ index: number; target: CorrectionTarget; before: unknown; after: unknown; normalizedNew: unknown }>;
  correctedState?: CampaignState;
  effectiveHour: number;
  previewDigest: string;
  branch: TimelineBranchRecord;
  sourceNode: TimelineNodeRecord;
}

function failInput(message: string): never {
  throw new RuntimeError("INVALID_RUNTIME_INPUT", message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function normalizeTarget(raw: unknown, index: number): CorrectionTarget {
  if (!isPlainObject(raw) || typeof raw.kind !== "string") {
    failInput(`第 ${index + 1} 项更正缺少目标类型`);
  }
  const allowedKeys: Record<string, string[]> = {
    "deployment.organization": ["kind", "deploymentId"],
    "deployment.accessOverride": ["kind", "deploymentId"],
    "deployment.combatPower": ["kind", "deploymentId"],
    "unit.morale": ["kind", "unitId"],
    "unit.position": ["kind", "unitId"],
    "unit.personnel": ["kind", "unitId"],
    "unit.equipment": ["kind", "unitId", "model"],
    "unit.losses": ["kind", "unitId"],
    "airbase.status": ["kind", "airbaseId"],
    "intel.report.status": ["kind", "reportId", "side"],
  };
  const keys = allowedKeys[raw.kind];
  if (!keys) failInput(`不支持的更正对象：${raw.kind}`);
  for (const key of Object.keys(raw)) {
    if (!keys.includes(key)) failInput(`更正目标包含不允许的字段：${key}`);
  }
  if (raw.kind === "deployment.organization" || raw.kind === "deployment.accessOverride" || raw.kind === "deployment.combatPower") {
    if (typeof raw.deploymentId !== "string" || !raw.deploymentId.trim()) failInput("战备更正缺少独立部署编号");
    return { kind: raw.kind, deploymentId: raw.deploymentId };
  }
  if (raw.kind === "airbase.status") {
    if (typeof raw.airbaseId !== "string" || !raw.airbaseId.trim()) {
      failInput(`第 ${index + 1} 项更正缺少机场编号`);
    }
    return { kind: raw.kind, airbaseId: raw.airbaseId };
  }
  if (raw.kind === "intel.report.status") {
    if (typeof raw.reportId !== "string" || !raw.reportId.trim()) {
      failInput(`第 ${index + 1} 项更正缺少情报报告编号`);
    }
    if (raw.side !== "red" && raw.side !== "blue") {
      failInput(`第 ${index + 1} 项更正缺少情报阵营`);
    }
    return { kind: raw.kind, reportId: raw.reportId, side: raw.side };
  }
  if (typeof raw.unitId !== "string" || !raw.unitId.trim()) {
    failInput(`第 ${index + 1} 项更正缺少单位编号`);
  }
  if (raw.kind === "unit.equipment") {
    if (typeof raw.model !== "string" || !raw.model.trim()) {
      failInput(`第 ${index + 1} 项更正缺少装备型号`);
    }
    return { kind: raw.kind, unitId: raw.unitId, model: raw.model };
  }
  return { kind: raw.kind as CorrectionTarget["kind"], unitId: raw.unitId } as CorrectionTarget;
}

function targetKey(target: CorrectionTarget): string {
  if (isReadinessCorrection(target) || target.kind === "deployment.combatPower") return `${target.kind}:${target.deploymentId}`;
  switch (target.kind) {
    case "unit.morale":
    case "unit.position":
    case "unit.personnel":
    case "unit.losses":
      return `${target.kind}:${target.unitId}`;
    case "unit.equipment":
      return `${target.kind}:${target.unitId}:${target.model}`;
    case "airbase.status":
      return `${target.kind}:${target.airbaseId}`;
    case "intel.report.status":
      return `${target.kind}:${target.side}:${target.reportId}`;
  }
}

function normalizeChanges(raw: unknown): CorrectionChange[] {
  if (!Array.isArray(raw) || raw.length === 0) failInput("更正单至少包含一项变更");
  if (raw.length > 50) failInput("更正单变更项过多");
  const seen = new Set<string>();
  return raw.map((item, index) => {
    if (!isPlainObject(item)) failInput(`第 ${index + 1} 项更正格式无效`);
    const allowed = ["target", "expectedValue", "newValue"];
    for (const key of Object.keys(item)) {
      if (!allowed.includes(key)) failInput(`第 ${index + 1} 项更正包含不允许的字段：${key}`);
    }
    if (!Object.hasOwn(item, "expectedValue") || !Object.hasOwn(item, "newValue")) {
      failInput(`第 ${index + 1} 项更正必须同时提供期望原值与拟改值`);
    }
    const target = normalizeTarget(item.target, index);
    const key = targetKey(target);
    if (seen.has(key)) failInput(`更正单重复修改同一目标：${key}`);
    seen.add(key);
    return {
      target,
      expectedValue: structuredClone(item.expectedValue),
      newValue: structuredClone(item.newValue),
    };
  });
}

function isMorale(value: unknown): value is string {
  return typeof value === "string" && (MORALE_ORDER as readonly string[]).includes(value);
}

function normalizeLocation(value: unknown): { lon: number; lat: number } | undefined {
  if (!isPlainObject(value)) return undefined;
  const { lon, lat } = value;
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return undefined;
  }
  return { lon, lat };
}

function normalizeLosses(value: unknown): { personnel: number; equipment: Record<string, number> } | undefined {
  if (!isPlainObject(value)) return undefined;
  const personnel = value.personnel ?? 0;
  if (!Number.isInteger(personnel) || (personnel as number) < 0) return undefined;
  const rawEquipment = value.equipment ?? {};
  if (!isPlainObject(rawEquipment)) return undefined;
  const equipment: Record<string, number> = {};
  for (const [key, count] of Object.entries(rawEquipment)) {
    if (!key.trim() || !Number.isInteger(count) || (count as number) < 0) return undefined;
    if ((count as number) > 0) equipment[key] = count as number;
  }
  return { personnel: personnel as number, equipment };
}

function normalizeAirbaseNew(value: unknown):
  | { status: "normal" | "damaged" | "destroyed"; repairHoursRemaining: number }
  | undefined {
  if (value === "normal" || value === "destroyed") {
    return { status: value, repairHoursRemaining: 0 };
  }
  if (typeof value === "string") return undefined;
  if (!isPlainObject(value)) return undefined;
  const status = value.status;
  if (status !== "normal" && status !== "damaged" && status !== "destroyed") return undefined;
  const repair = value.repairHoursRemaining ?? 0;
  if (typeof repair !== "number" || !Number.isFinite(repair) || repair < 0) return undefined;
  if (status !== "damaged" && repair !== 0) return undefined;
  return { status, repairHoursRemaining: repair };
}

function latestIntelReport(
  state: CampaignState,
  side: "red" | "blue",
  reportId: string,
) {
  return (state.intelligence?.reports ?? [])
    .filter((report) => report.side === side && report.reportId === reportId)
    .sort((a, b) => b.version - a.version)[0];
}

function currentValue(saveDir: string, state: CampaignState, target: CorrectionTarget): { ok: true; value: unknown } | { ok: false; issue: CorrectionIssue } {
  if (isReadinessCorrection(target)) return currentReadinessValue(saveDir, state, target);
  if (target.kind === "deployment.combatPower") return currentPowerCorrection(state, target);
  if (target.kind === "unit.morale" && state.combatRules?.version === "R2") {
    return { ok: false, issue: { target, code: "INVALID_READINESS", message: "R2 士气由组织度派生，请更正组织度" } };
  }
  if (target.kind === "intel.report.status") {
    const report = latestIntelReport(state, target.side, target.reportId);
    if (!report) {
      return {
        ok: false,
        issue: {
          target,
          code: "UNKNOWN_REPORT",
          message: `情报报告不存在：${target.side}:${target.reportId}`,
        },
      };
    }
    return { ok: true, value: report.status };
  }
  if (target.kind === "airbase.status") {
    const airbase = state.airbases[target.airbaseId];
    if (!airbase) {
      return {
        ok: false,
        issue: { target, code: "UNKNOWN_AIRBASE", message: `机场不存在：${target.airbaseId}` },
      };
    }
    return {
      ok: true,
      value: { status: airbase.status, repairHoursRemaining: airbase.repairHoursRemaining },
    };
  }
  const unit = state.units[target.unitId];
  if (!unit) {
    return {
      ok: false,
      issue: { target, code: "UNKNOWN_UNIT", message: `单位不存在：${target.unitId}` },
    };
  }
  switch (target.kind) {
    case "unit.morale": {
      const raw = unit as unknown as Record<string, unknown>;
      const current = raw.morale ?? state.r1?.units?.[target.unitId]?.morale ?? "high";
      return { ok: true, value: current };
    }
    case "unit.position":
      return { ok: true, value: { ...unit.location } };
    case "unit.personnel":
      return { ok: true, value: unit.personnel };
    case "unit.equipment":
      if (!Object.hasOwn(unit.equipment ?? {}, target.model)) {
        return {
          ok: false,
          issue: {
            target,
            code: "UNKNOWN_EQUIPMENT_MODEL",
            message: `单位 ${target.unitId} 没有装备 ${target.model}`,
          },
        };
      }
      return { ok: true, value: unit.equipment[target.model] };
    case "unit.losses":
      return {
        ok: true,
        value: {
          personnel: unit.losses?.personnel ?? 0,
          equipment: { ...(unit.losses?.equipment ?? {}) },
        },
      };
  }
}

function normalizedNewValue(target: CorrectionTarget, value: unknown): { ok: true; value: unknown } | { ok: false; code: string; message: string } {
  if (isReadinessCorrection(target)) return normalizeReadinessCorrection(target, value);
  if (target.kind === "deployment.combatPower") return normalizePowerCorrection(target, value);
  switch (target.kind) {
    case "unit.morale":
      return isMorale(value)
        ? { ok: true, value }
        : { ok: false, code: "INVALID_MORALE", message: "士气等级无效" };
    case "unit.position": {
      const location = normalizeLocation(value);
      return location
        ? { ok: true, value: location }
        : { ok: false, code: "INVALID_LOCATION", message: "位置坐标无效" };
    }
    case "unit.personnel": {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        return { ok: false, code: "NEGATIVE_BALANCE", message: "人员余额必须为非负整数" };
      }
      return { ok: true, value };
    }
    case "unit.equipment": {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        return { ok: false, code: "NEGATIVE_BALANCE", message: "装备余额必须为非负整数" };
      }
      return { ok: true, value };
    }
    case "unit.losses": {
      const losses = normalizeLosses(value);
      return losses
        ? { ok: true, value: losses }
        : { ok: false, code: "INVALID_LOSS", message: "损失数值无效" };
    }
    case "airbase.status": {
      const status = normalizeAirbaseNew(value);
      return status
        ? { ok: true, value: status }
        : { ok: false, code: "INVALID_FACILITY_STATUS", message: "设施状态或修复工时无效" };
    }
    case "intel.report.status": {
      if (value !== "active" && value !== "withdrawn" && value !== "false" && value !== "destroyed") {
        return { ok: false, code: "INVALID_REPORT_STATUS", message: "情报报告状态无效" };
      }
      return { ok: true, value };
    }
  }
}

function formationAnchor(state: CampaignState, unitId: string, formationNodeId: string) {
  const doc = ensureDeploymentDocument(state);
  const entity = findDeploymentEntity(doc, unitId) ?? findDeploymentEntity(doc, formationNodeId);
  if (!entity) return undefined;
  return state.formations.nodes.find((node) => node.id === entity.formationNodeId);
}

function applyOneChange(
  saveDir: string,
  working: CampaignState,
  change: CorrectionChange,
  normalizedNew: unknown,
  index: number,
  basis: string,
): CorrectionIssue | undefined {
  const { target } = change;
  if (isReadinessCorrection(target)) {
    const issue = applyReadinessCorrection(saveDir, working, target, normalizedNew, basis);
    return issue ? { ...issue, index } : undefined;
  }
  if (target.kind === "deployment.combatPower") {
    const issue = applyPowerCorrection(saveDir, working, target, normalizedNew);
    return issue ? { ...issue, index } : undefined;
  }
  if (target.kind === "intel.report.status") {
    const kind =
      normalizedNew === "withdrawn"
        ? "withdraw"
        : normalizedNew === "false"
          ? "false-report"
          : normalizedNew === "destroyed"
            ? "confirm-destroyed"
            : "update";
    try {
      const corrected = correctReport(working, {
        reportId: target.reportId,
        side: target.side,
        correctedAtHour: working.hour,
        correctionKind: kind as never,
        reason: "时间线更正",
      });
      Object.assign(working, corrected.state);
      return undefined;
    } catch (error) {
      return {
        index,
        target,
        code:
          error && typeof error === "object" && "code" in error
            ? String((error as { code: unknown }).code)
            : "INVALID_REPORT_STATUS",
        message: error instanceof Error ? error.message : "情报报告状态更正失败",
      };
    }
  }
  if (target.kind === "airbase.status") {
    const airbase = working.airbases[target.airbaseId]!;
    const next = normalizedNew as { status: "normal" | "damaged" | "destroyed"; repairHoursRemaining: number };
    airbase.status = next.status;
    airbase.repairHoursRemaining = next.repairHoursRemaining;
    return undefined;
  }
  const unit = working.units[target.unitId]!;
  const authoritative = Boolean(working.deployments || working.lossLedger);
  switch (target.kind) {
    case "unit.morale": {
      invalidateR1MoralePower(working, unit, normalizedNew as MoraleLevel);
      return undefined;
    }
    case "unit.position": {
      const location = normalizedNew as { lon: number; lat: number };
      unit.location = { ...location };
      if (working.deployments) {
        const entity = findDeploymentEntity(working.deployments, target.unitId) ??
          working.deployments.entities.find((item) => item.formationNodeId === unit.formationNodeId);
        if (entity) {
          if (entity.readiness) {
            try {
              requireReadinessCheckpoint(entity.readiness, readinessSecond(working.hour));
              delete entity.readiness.route;
            } catch {
              return { index, target, code: "READINESS_CONFLICT", message: "位移更正须先核对部署的战备时点" };
            }
          }
          entity.location = { ...location };
        }
      }
      return undefined;
    }
    case "unit.personnel": {
      const next = normalizedNew as number;
      const anchor = formationAnchor(working, target.unitId, unit.formationNodeId);
      if (
        !anchor ||
        (anchor.direct.personnel.status !== "known" &&
          anchor.direct.personnel.status !== "estimated")
      ) {
        return {
          index,
          target,
          code: "BALANCE_UNKNOWN",
          message: `单位 ${target.unitId} 的编制余额未知，不能直接更正`,
        };
      }
      const current = unit.personnel;
      const delta = next - current;
      const anchorValue = anchor.direct.personnel.value ?? 0;
      if (anchorValue + delta < 0) {
        return {
          index,
          target,
          code: "NEGATIVE_BALANCE",
          message: `单位 ${target.unitId} 人员余额不能为负`,
        };
      }
      anchor.direct.personnel.value = anchorValue + delta;
      if (!authoritative) unit.personnel = next;
      return undefined;
    }
    case "unit.equipment": {
      const next = normalizedNew as number;
      const current = unit.equipment[target.model] ?? 0;
      const anchor = formationAnchor(working, target.unitId, unit.formationNodeId);
      const quantity = anchor?.direct.equipment?.[target.model];
      if (
        !anchor ||
        !quantity ||
        (quantity.status !== "known" && quantity.status !== "estimated")
      ) {
        return {
          index,
          target,
          code: "BALANCE_UNKNOWN",
          message: `单位 ${target.unitId} 装备 ${target.model} 余额未知，不能直接更正`,
        };
      }
      const delta = next - current;
      if ((quantity.value ?? 0) + delta < 0) {
        return {
          index,
          target,
          code: "NEGATIVE_BALANCE",
          message: `单位 ${target.unitId} 装备 ${target.model} 余额不能为负`,
        };
      }
      quantity.value = (quantity.value ?? 0) + delta;
      if (!authoritative) unit.equipment[target.model] = next;
      return undefined;
    }
    case "unit.losses": {
      const next = normalizedNew as { personnel: number; equipment: Record<string, number> };
      const current = currentValue(saveDir, working, target);
      if (!current.ok) return { index, target, ...current.issue };
      const old = current.value as { personnel: number; equipment: Record<string, number> };
      const deltaPersonnel = next.personnel - old.personnel;
      const equipment: Record<string, number> = {};
      for (const key of new Set([...Object.keys(old.equipment), ...Object.keys(next.equipment)])) {
        const delta = (next.equipment[key] ?? 0) - (old.equipment[key] ?? 0);
        if (delta < 0) {
          return {
            index,
            target,
            code: "LOSS_REDUCTION_UNSUPPORTED",
            message: `损失更正目前只支持补记增加，${key} 不能减少`,
          };
        }
        if (delta > 0) equipment[key] = delta;
      }
      if (deltaPersonnel < 0) {
        return {
          index,
          target,
          code: "LOSS_REDUCTION_UNSUPPORTED",
          message: "损失更正目前只支持补记增加，人员损失不能减少",
        };
      }
      if (deltaPersonnel === 0 && Object.keys(equipment).length === 0) {
        return { index, target, code: "CORRECTION_NO_CHANGE", message: "拟改值与原值相同" };
      }
      try {
        const lossId = `corr-loss-${digestOf({ target, expected: change.expectedValue, next }).slice(0, 12)}`;
        const applied = applyLoss(
          working,
          {
            id: lossId,
            deploymentId: target.unitId,
            personnel: deltaPersonnel,
            equipment,
            hour: working.hour,
            source: "correction",
            note: "时间线更正",
          },
          { validateConsistency: false },
        );
        Object.assign(working, applied.state);
        return undefined;
      } catch (error) {
        if (error instanceof DeploymentError) {
          return {
            index,
            target,
            code: error.code,
            message: error.message,
            details: error.details ?? {},
          };
        }
        return { index, target, code: "INVALID_LOSS", message: "损失账更新失败" };
      }
    }
    default:
      return {
        index,
        target,
        code: "INVALID_CORRECTION",
        message: "不支持的更正目标",
      };
  }
}

export function resolveCorrectionSource(
  view: TimelineView,
  input: Pick<PreviewCorrectionInput, "branchId" | "sourceNodeId" | "expectedVersion" | "expectedHeadNodeId">,
): { branch: TimelineBranchRecord; sourceNode: TimelineNodeRecord } {
  const branchId = input.branchId ?? view.formalBranchId;
  const branch = view.branches.get(branchId);
  if (!branch) {
    throw new RuntimeError("UNKNOWN_BRANCH", "分支不存在", { branchId });
  }
  if (branch.branchId === view.formalBranchId) {
    throw new RuntimeError("BRANCH_READ_ONLY", "正式线只读，请先建立独立分支再更正", {
      branchId,
      allowedActions: ["fork"],
    });
  }
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== branch.revision
  ) {
    throw new RuntimeError("VERSION_CONFLICT", "分支版本已改变", {
      conflict: "branch_revision",
      branchId,
      expectedVersion: input.expectedVersion,
      currentVersion: branch.revision,
      currentHeadNodeId: branch.headNodeId,
      allowedActions: ["refresh", "previewCorrection"],
    });
  }
  if (
    input.expectedHeadNodeId !== undefined &&
    input.expectedHeadNodeId !== branch.headNodeId
  ) {
    throw new RuntimeError("BRANCH_HEAD_CONFLICT", "分支头已改变", {
      branchId,
      expectedHeadNodeId: input.expectedHeadNodeId,
      currentHeadNodeId: branch.headNodeId,
      currentVersion: branch.revision,
      allowedActions: ["refresh", "previewCorrection"],
    });
  }
  const sourceNodeId = input.sourceNodeId ?? branch.headNodeId;
  if (sourceNodeId !== branch.headNodeId) {
    throw new RuntimeError("BRANCH_HEAD_CONFLICT", "同刻更正须基于分支当前头节点", {
      branchId,
      sourceNodeId,
      currentHeadNodeId: branch.headNodeId,
      allowedActions: ["forkFromNode", "refresh"],
    });
  }
  const lineage = branchLineage(view, branch);
  const sourceNode = lineage.find((node) => node.nodeId === sourceNodeId);
  if (!sourceNode) {
    throw new RuntimeError("UNKNOWN_NODE", "源节点不存在", { nodeId: sourceNodeId });
  }
  return { branch, sourceNode };
}

export function evaluateCorrection(
  saveDir: string,
  view: TimelineView,
  input: PreviewCorrectionInput | ApplyCorrectionInput,
): CorrectionEvaluation {
  if (typeof input.reason !== "string" || !input.reason.trim()) {
    failInput("更正原因不能为空");
  }
  const reason = input.reason.trim().slice(0, 2000);
  const changes = normalizeChanges(input.changes);
  const { branch, sourceNode } = resolveCorrectionSource(view, input);
  const effectiveHour = input.effectiveHour ?? sourceNode.hour;
  if (
    typeof effectiveHour !== "number" ||
    !Number.isFinite(effectiveHour) ||
    effectiveHour !== sourceNode.hour
  ) {
    failInput("同刻更正的生效时刻必须等于源节点时刻");
  }
  const beforeState = nodeStateForView(saveDir, view, sourceNode);
  const working = cloneCampaignState(beforeState);
  const issues: CorrectionIssue[] = [];
  const evaluatedChanges: CorrectionEvaluation["changes"] = [];
  for (const [index, change] of changes.entries()) {
    const current = currentValue(saveDir, working, change.target);
    if (!current.ok) {
      issues.push({ index, ...current.issue });
      evaluatedChanges.push({
        index,
        target: change.target,
        before: undefined,
        after: change.newValue,
        normalizedNew: change.newValue,
      });
      continue;
    }
    const expectedMatches =
      change.target.kind === "airbase.status" &&
      typeof change.expectedValue === "string"
        ? (current.value as { status?: string }).status === change.expectedValue
        : canonicalJson(current.value) === canonicalJson(change.expectedValue);
    if (!expectedMatches) {
      issues.push({
        index,
        target: change.target,
        code: "CORRECTION_STALE_EXPECTED",
        message: "期望原值与当前状态不一致",
        details: { expectedValue: change.expectedValue, currentValue: current.value },
      });
      evaluatedChanges.push({
        index,
        target: change.target,
        before: current.value,
        after: change.newValue,
        normalizedNew: change.newValue,
      });
      continue;
    }
    const normalized = normalizedNewValue(change.target, change.newValue);
    if (!normalized.ok) {
      issues.push({
        index,
        target: change.target,
        code: normalized.code,
        message: normalized.message,
      });
      evaluatedChanges.push({
        index,
        target: change.target,
        before: current.value,
        after: change.newValue,
        normalizedNew: change.newValue,
      });
      continue;
    }
    if (canonicalJson(normalized.value) === canonicalJson(current.value)) {
      issues.push({
        index,
        target: change.target,
        code: "CORRECTION_NO_CHANGE",
        message: "拟改值与原值相同",
      });
    }
    const issue = applyOneChange(saveDir, working, change, normalized.value, index, reason);
    if (issue) issues.push(issue);
    evaluatedChanges.push({
      index,
      target: change.target,
      before: current.value,
      after: normalized.value,
      normalizedNew: normalized.value,
    });
  }

  let correctedState: CampaignState | undefined;
  if (issues.length === 0) {
    if (working.deployments || working.lossLedger) {
      try {
        const synced = syncUnitProjection(working);
        const report = checkOperationalConsistency(synced);
        if (!report.ok) {
          issues.push({
            code: "INCONSISTENT_OPERATIONAL_STATE",
            message: `更正后的状态未通过一致性校验（${report.issues.length} 项）`,
            details: { issues: report.issues },
          });
        } else {
          correctedState = synced;
        }
      } catch (error) {
        issues.push({
          code: error instanceof DeploymentError ? error.code : "INCONSISTENT_OPERATIONAL_STATE",
          message: error instanceof Error ? error.message : "状态一致性校验失败",
        });
      }
    } else {
      const report = checkOperationalConsistency(working);
      if (!report.ok) {
        issues.push({
          code: "INCONSISTENT_OPERATIONAL_STATE",
          message: `更正后的状态未通过一致性校验（${report.issues.length} 项）`,
          details: { issues: report.issues },
        });
      } else {
        correctedState = working;
      }
    }
  }

  const previewDigest = digestOf({
    campaignId: view.campaignId,
    branchId: branch.branchId,
    branchRevision: branch.revision,
    sourceNodeId: sourceNode.nodeId,
    sourceStateDigest: sourceNode.stateDigest,
    effectiveHour,
    reason,
    changes,
  });
  return {
    valid: issues.length === 0 && correctedState !== undefined,
    issues,
    changes: evaluatedChanges,
    ...(correctedState ? { correctedState } : {}),
    effectiveHour,
    previewDigest,
    branch,
    sourceNode,
  };
}

export function buildPreviewResult(
  saveDir: string,
  view: TimelineView,
  evaluation: CorrectionEvaluation,
  input: PreviewCorrectionInput | ApplyCorrectionInput,
): CorrectionPreviewResult {
  const beforeState = nodeStateForView(saveDir, view, evaluation.sourceNode);
  const diff = evaluation.correctedState
    ? diffStatesForPreview(saveDir, view, evaluation.sourceNode, beforeState, evaluation.correctedState)
    : {
        summary: {
          unitsChanged: 0,
          ledgersChanged: 0,
          facilitiesChanged: 0,
          eventsChanged: 0,
          reportsAffected: 0,
          totalItems: 0,
          missingBasis: 0,
        },
        items: [],
      };
  void input;
  return {
    valid: evaluation.valid,
    issues: evaluation.issues,
    campaignId: view.campaignId,
    branchId: evaluation.branch.branchId,
    branchVersion: evaluation.branch.revision,
    sourceNodeId: evaluation.sourceNode.nodeId,
    sourceStateDigest: evaluation.sourceNode.stateDigest,
    effectiveHour: evaluation.effectiveHour,
    previewDigest: evaluation.previewDigest,
    changes: evaluation.changes.map(({ index, target, before, after }) => ({
      index,
      target,
      before,
      after,
    })),
    diff,
    counts: {
      changes: evaluation.changes.length,
      issues: evaluation.issues.length,
      changedItems: diff.items.length,
    },
  };
}
