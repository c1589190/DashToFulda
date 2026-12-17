import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";
import { checkReconFeasibility } from "./feasibility.js";
import { areaCoverageFraction, validateReconArea } from "./geometry.js";
import {
  airCoefficient,
  emptyResourceUse,
  finiteNumber,
  unionMinutes,
  validateExecutionAir,
} from "./plan-helpers.js";
import {
  ReconError,
  type FrozenReconItem,
  type ReconAirUse,
  type ReconCarriedTask,
  type ReconResourceUse,
  type ReconStatus,
  type ReconTaskAdjudicationInput,
} from "./types.js";
import type { PlanContext, TaskPlan } from "./plan-helpers.js";
export type { PlanContext, TaskPlan } from "./plan-helpers.js";

export function buildTaskPlan(
  state: CampaignState,
  item: FrozenReconItem,
  taskInput: ReconTaskAdjudicationInput,
  context: PlanContext,
): TaskPlan {
  if (item.kind !== "recon" || !item.area) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "仅有主动侦察事项需要执行裁定");
  }
  const supportPending = Boolean(item.force.supportFromSeat && !item.force.supportApproved);
  if (supportPending) {
    if (
      taskInput.status && taskInput.status !== "pending-approval" && taskInput.status !== "not-executed"
    ) {
      throw new ReconError("INVALID_RECON_STATUS", "未获批准的支援申请不能执行侦察");
    }
    if (
      (taskInput.executions && taskInput.executions.length > 0) ||
      (taskInput.coverage && taskInput.coverage.length > 0) ||
      (taskInput.observations && taskInput.observations.length > 0) ||
      (taskInput.reverseObservations && taskInput.reverseObservations.length > 0)
    ) {
      throw new ReconError("RESOURCE_NOT_AUTHORIZED", "未获批准的支援申请不能占用资源或发布报告");
    }
    return {
      item,
      taskInput,
      status: "pending-approval",
      reason: taskInput.reason ?? "support-not-approved",
      actualCoverage: [],
      coveredFraction: 0,
      executions: [],
      ...(taskInput.observationPositions
        ? { observationPositions: taskInput.observationPositions }
        : {}),
      resourceUse: emptyResourceUse(item),
      airUse: [],
    };
  }
  const rawExecutions =
    taskInput.executions !== undefined
      ? taskInput.executions
      : taskInput.status === "not-executed"
        ? []
        : [
            {
              unitIds: [...item.force.unitIds],
              air: item.force.air.map((air) => ({ ...air })),
              startHour: item.constraints.startHour,
              endHour: item.constraints.endHour,
            },
          ];
  if (
    (taskInput.status === "completed" ||
      taskInput.status === "partial" ||
      taskInput.status === "aborted" ||
      taskInput.status === "in-progress") &&
    rawExecutions.length === 0
  ) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "执行类侦察裁定缺少实际执行记录");
  }
  const authorizedUnits = new Set(item.force.unitIds);
  const executions: TaskPlan["executions"] = [];
  const seenShareIds = new Set<string>();
  for (const raw of rawExecutions) {
    const startHour = raw.startHour;
    const endHour = raw.endHour;
    if (
      !finiteNumber(startHour) ||
      !finiteNumber(endHour) ||
      startHour < Math.max(context.openingHour, item.constraints.startHour) ||
      endHour <= startHour ||
      endHour > item.constraints.endHour ||
      (endHour > context.deadlineHour && !item.constraints.allowCrossDeadline) ||
      endHour > context.closingHour + 4
    ) {
      throw new ReconError("INVALID_TIME_WINDOW", "侦察实际执行时段无效或超出范围");
    }
    const unitIds = [...(raw.unitIds ?? item.force.unitIds)];
    if (new Set(unitIds).size !== unitIds.length) {
      throw new ReconError("RESOURCE_CONFLICT", "同一执行段重复列出同一单位");
    }
    for (const unitId of unitIds) {
      if (!authorizedUnits.has(unitId)) {
        throw new ReconError("RESOURCE_NOT_AUTHORIZED", "侦察实际使用了未获授权的单位");
      }
    }
    const rawAir = raw.air ?? (rawExecutions.length === 1 ? item.force.air : []);
    for (const air of rawAir) {
      if (seenShareIds.has(air.shareId)) {
        throw new ReconError("DUPLICATE_ALLOCATION", "同一航空份额在侦察中重复使用");
      }
      seenShareIds.add(air.shareId);
    }
    const air = validateExecutionAir(state, item, rawAir);
    if (!unitIds.length && !air.length) {
      throw new ReconError("RESOURCE_NOT_AUTHORIZED", "实际执行段缺少单位或航空份额");
    }
    executions.push({
      unitIds,
      air,
      startHour,
      endHour,
      ...(raw.position ? { position: { ...raw.position } } : {}),
    });
  }
  const actualCoverage = (taskInput.coverage ?? []).map((area) =>
    validateReconArea(area, "实际覆盖区"),
  );
  for (const area of actualCoverage) {
    const reachable = executions.some(({ unitIds, air, startHour, endHour }) => {
      const feasibility = checkReconFeasibility(state, {
        ...item, area, force: { ...item.force, unitIds, air },
        constraints: { ...item.constraints, startHour, endHour },
      }, context.rules);
      const needsEstimate = (item.method === 'point-observation' || item.method === 'electronic-recon')
        && context.rules.observationKm?.[item.method] === undefined;
      return feasibility.canCoverFully || (needsEstimate && feasibility.reachable && !!taskInput.basis?.trim());
    });
    if (!reachable) throw new ReconError("INVALID_COVERAGE", "实际投入无法覆盖所报范围或缺少定点观察依据");
  }
  const resolution = context.rules.coverageSampleResolution ?? 14;
  const coveredFraction =
    actualCoverage.length > 0
      ? areaCoverageFraction(item.area, actualCoverage, resolution)
      : 0;
  if (actualCoverage.length > 0 && coveredFraction <= 1e-9) {
    throw new ReconError("INVALID_COVERAGE", "实际覆盖区与请求区没有交集");
  }
  const maxEnd = executions.reduce((max, execution) => Math.max(max, execution.endHour), 0);
  const minStart = executions.reduce(
    (min, execution) => Math.min(min, execution.startHour),
    Number.POSITIVE_INFINITY,
  );
  let status = taskInput.status;
  if (!status) {
    if (coveredFraction >= 0.999) status = "completed";
    else if (coveredFraction > 0) status = "partial";
    else if (maxEnd > context.deadlineHour) status = "in-progress";
    else status = "not-executed";
  }
  if (status === "completed" && coveredFraction < 0.999) {
    throw new ReconError("STATUS_COVERAGE_MISMATCH", "完成状态要求请求区被完整覆盖");
  }
  if (status === "partial") {
    if (coveredFraction <= 0 || coveredFraction >= 0.999) {
      throw new ReconError("STATUS_COVERAGE_MISMATCH", "部分完成状态与覆盖范围不一致");
    }
    if (context.rules.requirePriorityForPartial && item.priority === undefined) {
      throw new ReconError("PRIORITY_REQUIRED", "部分完成缺少明确优先级，需退回澄清");
    }
  }
  if (status === "not-executed") {
    if (coveredFraction > 0) {
      throw new ReconError("STATUS_COVERAGE_MISMATCH", "未执行事项不能声称覆盖区域");
    }
    if (
      (taskInput.observations ?? []).length > 0 ||
      (taskInput.reverseObservations ?? []).length > 0
    ) {
      throw new ReconError("STATUS_COVERAGE_MISMATCH", "未执行事项不能包含观察结果");
    }
  }
  if (status === "aborted" && !taskInput.reason?.trim()) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "中止事项必须记录原因");
  }
  if (status === "in-progress") {
    const hasCarried = (taskInput.carriedMinutes ?? 0) > 0;
    if (maxEnd <= context.deadlineHour + 1e-9 && !hasCarried) {
      throw new ReconError("INVALID_RECON_STATUS", "未跨截止时刻的任务不能标记为进行中");
    }
  }
  if (maxEnd > context.closingHour && status !== "in-progress") {
    throw new ReconError("INVALID_RECON_STATUS", "跨轮任务必须保持进行中并记录进度");
  }
  const airUse: ReconAirUse[] = [];
  const effectiveBySide: Record<Side, number> = { red: 0, blue: 0 };
  for (const execution of executions) {
    for (const air of execution.air) {
      const effectiveSorties = Math.floor(air.sorties * (airCoefficient(state, air.baseId)));
      effectiveBySide[item.side] += effectiveSorties;
      airUse.push({
        taskId: item.id,
        side: item.side,
        seat: item.seat,
        shareId: air.shareId,
        baseId: air.baseId,
        sorties: air.sorties,
        coefficient: airCoefficient(state, air.baseId),
        effectiveSorties,
        ...(air.theater ? { theater: air.theater } : {}),
      });
    }
  }
  const unitOccupancy = executions.flatMap((execution) => {
    const startHour = Math.max(context.openingHour, execution.startHour);
    const endHour = Math.min(context.closingHour, execution.endHour);
    if (endHour <= startHour) return [];
    return execution.unitIds.map((unitId) => ({
      taskId: item.id,
      side: item.side,
      seat: item.seat,
      unitId,
      startHour,
      endHour,
    }));
  });
  const resourceUse: ReconResourceUse = {
    taskId: item.id,
    side: item.side,
    seat: item.seat,
    ...(item.method ? { method: item.method } : {}),
    unitIds: [...new Set(executions.flatMap((execution) => execution.unitIds))],
    air: airUse,
    unitOccupancy,
    effectiveAirSortiesBySide: effectiveBySide,
    minutes: unionMinutes(executions, context.openingHour, context.closingHour),
    startHour:
      executions.length > 0 ? Math.max(context.openingHour, minStart) : null,
    endHour:
      executions.length > 0 ? Math.min(context.closingHour, maxEnd) : null,
  };
  let carried: ReconCarriedTask | undefined;
  if (maxEnd > context.closingHour) {
    carried = {
      remainingMinutes: Math.round((maxEnd - context.closingHour) * 60),
      resumeAtHour: context.closingHour,
      expiresAtHour: maxEnd,
      pendingReportIds: [],
    };
  }
  return {
    item,
    taskInput,
    status,
    ...(taskInput.reason ? { reason: taskInput.reason } : {}),
    actualCoverage,
    coveredFraction,
    executions,
    ...(taskInput.observationPositions
      ? { observationPositions: taskInput.observationPositions }
      : {}),
    resourceUse,
    airUse,
    ...(carried ? { carried } : {}),
  };
}

