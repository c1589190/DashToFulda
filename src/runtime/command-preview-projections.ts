import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId } from "../model/types.js";
import { validateSingleOrder } from "../orders/freeze.js";
import { r2OrderUnit } from './r2-preview.js';
import type { OrderAction, OrderCandidate } from "../orders/types.js";
import { toRuntimeError } from "./errors.js";
import type { RoundWorkFile } from "./work-types.js";
import type {
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandPreviewResult,
  CommandPreviewUnitPosition,
} from "./command-intent-types.js";
import {
  buildAirPreview,
  contactAreasFor,
} from "./command-preview-effects.js";
import {
  MOVE_ACTION_TYPES,
  parseGeoPoint,
  previewMovementAction,
} from "./command-preview-movement.js";

function actionUnits(action: OrderAction, candidateUnits: string[]): string[] {
  const explicit = action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : []);
  return explicit.length > 0 ? explicit : candidateUnits;
}

function pendingUnit(input: {
  unit: { id: string; name?: string; side: "red" | "blue"; location: GeoPoint };
  target: GeoPoint | null;
  plannedRoute: GeoPoint[];
  missing: string[];
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
}): CommandPreviewUnitPosition {
  const before = { ...input.unit.location };
  return {
    unitId: input.unit.id,
    name: input.unit.name,
    side: input.unit.side,
    before,
    after: { ...before },
    moved: false,
    distanceKm: 0,
    route: [{ ...before }],
    status: "pending_ruling",
    level: "intent",
    target: input.target ? { ...input.target } : null,
    plannedRoute: input.plannedRoute.length > 0
      ? input.plannedRoute.map((point) => ({ ...point }))
      : [{ ...before }],
    remainingKm: null,
    ...(input.actionId ? { actionId: input.actionId } : {}),
    ...(input.intentId ? { intentId: input.intentId } : {}),
    ...(input.intentVersion !== undefined ? { intentVersion: input.intentVersion } : {}),
    missing: [...new Set(input.missing)],
  };
}

export function previewOrders(
  state: CampaignState,
  round: RoundWorkFile,
  intent: CommandInterpretation,
  version: CommandInterpretationVersion,
  result: CommandPreviewResult,
  estimates?: readonly import("./command-preview-perspective.js").ContactEstimate[],
  r2?: import('../simulation/r2-campaign-rules.js').R2CampaignRules,
): void {
  if (version.validationErrorCode) {
    result.errors.push({
      code: version.validationErrorCode,
      message: "候选未通过命令校验，需修订后重新提交",
    });
    return;
  }
  const candidate = version.candidate as unknown as OrderCandidate;
  try {
    validateSingleOrder(candidate, state);
  } catch (error) {
    const runtime = toRuntimeError(error, "INVALID_ORDER");
    result.errors.push({ code: runtime.code, message: runtime.message });
    return;
  }
  const record = version.candidate as Record<string, unknown>;
  const candidateUnits = Array.isArray(candidate.units)
    ? candidate.units.filter((item): item is string => typeof item === "string")
    : [];
  const actions = Array.isArray(candidate.actions) ? candidate.actions : [];
  const refs = {
    intentId: intent.intentId,
    intentVersion: version.version,
  };
  let working = structuredClone(state);
  interface PlannedEntry {
    action?: OrderAction;
    type: string;
    target: GeoPoint | null;
    parameters: Record<string, unknown>;
    pending?: { missing: string[]; warningCode: string; message: string };
  }
  const plannedByUnit = new Map<string, PlannedEntry>();
  const ensure = (unitId: string, action?: OrderAction, target?: GeoPoint): PlannedEntry => {
    const existing = plannedByUnit.get(unitId);
    if (existing) {
      if (!existing.target && target) existing.target = target;
      return existing;
    }
    const params =
      action?.parameters && typeof action.parameters === "object"
        ? (action.parameters as Record<string, unknown>)
        : {};
    const entry: PlannedEntry = {
      ...(action ? { action: action } : {}),
      type: String(action?.type ?? "").toLowerCase(),
      target: target ?? null,
      parameters: params,
    };
    plannedByUnit.set(unitId, entry);
    return entry;
  };
  // 收集动作语义：只有明确机动才尝试规则推算，其余带坐标动作保留目标并标记待裁判。
  for (const action of actions) {
    const params =
      action.parameters && typeof action.parameters === "object"
        ? (action.parameters as Record<string, unknown>)
        : {};
    const target = parseGeoPoint(
      params.to ?? params.destination ?? params.targetPosition,
    );
    const type = String(action.type ?? "").toLowerCase();
    for (const unitId of actionUnits(action, candidateUnits)) {
      if (!candidateUnits.includes(unitId)) continue;
      const entry = ensure(unitId, action, target);
      if (entry.action !== action) {
        // 同一单位多个动作：保持第一个明确动作，后续动作标记冲突待裁判。
        entry.pending = {
          missing: ["UNIT_ACTION_CONFLICT"],
          warningCode: "UNIT_ACTION_CONFLICT",
          message: "同一单位存在多个动作，预演不按最后一条覆盖",
        };
        continue;
      }
      if (!r2 && !MOVE_ACTION_TYPES.has(type)) {
        const code =
          type.includes("recon") || type.includes("scout")
            ? "RECON_PENDING_RULING"
            : type.includes("transfer")
              ? "TRANSFER_PENDING_RULING"
              : "COMPLEX_ACTION_PENDING_RULING";
        entry.pending = {
          missing: [code],
          warningCode: code,
          message:
            code === "RECON_PENDING_RULING"
              ? "侦察行动需由 GM 裁定并发布，预演不消耗资源或生成情报"
              : code === "TRANSFER_PENDING_RULING"
                ? "转隶行动需按正式裁定处理，预演不改变配属"
                : "复杂行动需由 GM 试算裁定，预演仅显示目标意图",
        };
      }
    }
  }
  if (candidate.kind === "request") {
    result.warnings.push({
      code: "REQUEST_PENDING_RULING",
      message: "申请类命令需 GM 裁定，预演不改变正式盘面",
      blocking: true,
      ...refs,
    });
    result.missing?.push("REQUEST_PENDING_RULING");
  } else if (candidate.kind === "transfer") {
    result.warnings.push({
      code: "TRANSFER_PENDING_RULING",
      message: "转隶命令需按正式规则实施，预演不改变配属或移动单位",
      blocking: true,
      ...refs,
    });
    result.missing?.push("TRANSFER_PENDING_RULING");
  }
  for (const action of actions) {
    const type = String(action.type ?? "").toLowerCase();
    if (MOVE_ACTION_TYPES.has(type)) {
      const params =
        action.parameters && typeof action.parameters === "object"
          ? (action.parameters as Record<string, unknown>)
          : {};
      const target = parseGeoPoint(params.to ?? params.destination ?? params.targetPosition);
      if (!target && !r2) {
        const units = actionUnits(action, candidateUnits).filter((id) => candidateUnits.includes(id));
        for (const unitId of units) {
          const entry = ensure(unitId, action);
          if (!entry.pending) {
            entry.pending = {
              missing: ["MOVE_TARGET_UNRESOLVED"],
              warningCode: "MOVE_TARGET_UNRESOLVED",
              message: "未提供结构化机动终点，位置按正式现状显示并标记待裁判",
            };
          }
        }
      }
    }
  }
  for (const unitId of candidateUnits) {
    const unit = r2 ? r2OrderUnit(working,unitId) : working.units[unitId];
    if (!unit) {
      result.errors.push({
        code: "MISSING_UNIT",
        message: "受令单位不在当前正式盘面部署中",
        unitId,
        ...refs,
      });
      continue;
    }
    const entry = ensure(unitId);
    const actionId = entry.action?.actionId;
    if (entry.pending) {
      const pos = pendingUnit({
        unit,
        target: entry.target,
        plannedRoute: entry.target ? [{ ...unit.location }, { ...entry.target }] : [{ ...unit.location }],
        missing: entry.pending.missing,
        ...(actionId ? { actionId } : {}),
        ...refs,
      });
      result.unitPositions.push(pos);
      result.warnings.push({
        code: entry.pending.warningCode,
        message: entry.pending.message,
        unitId,
        ...(actionId ? { actionId } : {}),
        blocking: true,
        ...refs,
      });
      result.missing?.push(...entry.pending.missing);
      continue;
    }
    if (!entry.action) {
      const missing = candidate.kind === "hold" ? [] : ["MOVE_TARGET_UNRESOLVED"];
      const pos = pendingUnit({
        unit,
        target: null,
        plannedRoute: [{ ...unit.location }],
        missing,
        ...refs,
      });
      result.unitPositions.push(pos);
      if (candidate.kind !== "hold") {
        result.warnings.push({
          code: "MOVE_TARGET_UNRESOLVED",
          message: "命令未包含结构化行动，位置按正式现状显示并标记待裁判",
          unitId,
          blocking: true,
          ...refs,
        });
        result.missing?.push("MOVE_TARGET_UNRESOLVED");
      }
      continue;
    }
    const outcome = previewMovementAction({
      r2, seat:intent.seat,
      state: working,
      round,
      action: entry.action,
      unit,
      parameters: entry.parameters,
      ...(entry.target ? { target: entry.target } : {}),
      ...(actionId ? { actionId } : {}),
      ...refs,
    });
    if (outcome.kind === "projected") {
      result.unitPositions.push(outcome.position);
      working = outcome.stateAfter;
      continue;
    }
    if (outcome.kind === "pending") {
      result.unitPositions.push(outcome.position);
      for (const code of outcome.warningCodes) {
        result.warnings.push({
          code,
          message:
            code === "MOVE_ROUTE_MISSING"
              ? "缺少明确机动路线，仅保留目标意图并标记待裁判"
              : code === "MOVE_SPEED_MISSING"
                ? "缺少明确机动速度/执行条件，仅保留目标意图并标记待裁判"
                : code === "MOVE_TARGET_UNRESOLVED"
                  ? "未提供结构化机动终点，位置按正式现状显示并标记待裁判"
                  : "机动条件不足，需裁判或补充参数，未按直接落点处理",
          unitId,
          ...(actionId ? { actionId } : {}),
          blocking: true,
          ...refs,
        });
      }
      result.missing?.push(...outcome.missing);
      continue;
    }
    result.errors.push({
      code: outcome.code,
      message: outcome.message,
      unitId,
      ...(actionId ? { actionId } : {}),
      ...refs,
    });
    result.unitPositions.push(
      pendingUnit({
        unit,
        target: outcome.target ?? entry.target,
        plannedRoute: outcome.target || entry.target
          ? [{ ...unit.location }, { ...(outcome.target ?? entry.target!) }]
          : [{ ...unit.location }],
        missing: [outcome.code],
        ...(actionId ? { actionId } : {}),
        ...refs,
      }),
    );
  }
  if (result.errors.length === 0) {
    result.contactAreas = contactAreasFor(
      working,
      result.unitPositions,
      round.targetHour,
      result.warnings,
      estimates,
    );
  }
  const air = buildAirPreview({
    state,
    round,
    seat: intent.seat,
    candidate: record,
    stage: "orders",
    ...refs,
  });
  result.airTasks.push(...air.airTasks);
  result.warnings.push(...air.warnings);
  result.errors.push(...air.errors);
  result.missing?.push(...air.missing);
}

export function previewRecon(
  state: CampaignState,
  intent: CommandInterpretation,
  version: CommandInterpretationVersion,
  result: CommandPreviewResult,
  round?: RoundWorkFile,
): void {
  const candidate = version.candidate;
  if (!candidate || (candidate.kind !== "recon" && candidate.kind !== "none")) {
    result.errors.push({ code: "INVALID_RECON_REQUEST", message: "侦察候选格式无效" });
    return;
  }
  if (round) {
    const air = buildAirPreview({
      state,
      round,
      seat: intent.seat,
      candidate,
      stage: "recon",
      intentId: intent.intentId,
      intentVersion: version.version,
    });
    result.airTasks.push(...air.airTasks);
    result.warnings.push(...air.warnings);
    result.errors.push(...air.errors);
    result.missing?.push(...air.missing);
  }
  if (candidate.kind === "recon") {
    result.warnings.push({
      code: "RECON_PENDING_RULING",
      message: "侦察请求需由 GM 裁定并发布，预演不消耗资源或生成情报",
      blocking: true,
      intentId: intent.intentId,
      intentVersion: version.version,
    });
    result.missing?.push("RECON_PENDING_RULING");
    const force = candidate.force as { unitIds?: unknown } | undefined;
    if (force && Array.isArray(force.unitIds)) {
      for (const unitId of force.unitIds) {
        if (typeof unitId !== "string") continue;
        const unit = state.units[unitId];
        if (!unit) {
          result.errors.push({
            code: "MISSING_UNIT",
            message: "侦察兵力不在当前正式盘面部署中",
            unitId,
            intentId: intent.intentId,
            intentVersion: version.version,
          });
          continue;
        }
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: null,
            plannedRoute: [{ ...unit.location }],
            missing: ["RECON_PENDING_RULING"],
            intentId: intent.intentId,
            intentVersion: version.version,
          }),
        );
      }
    }
  }
}

void (null as unknown as SeatId | undefined);
