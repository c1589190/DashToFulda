import type { CampaignState, OperationalUnit } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { haversineKm } from "../intelligence/contact.js";
import { runMovementPlan } from "../simulation/r1-movement.js";
import { R1_RULES_DEFAULTS } from "../simulation/r1-rules.js";
import { TrialError } from "../simulation/errors.js";
import type { MovementInput } from "../simulation/types.js";
import type { R1MovementExtension, R1OngoingTask } from "../simulation/r1-types.js";
import { toRuntimeError } from "./errors.js";
import type { OrderAction } from "../orders/types.js";
import type { RoundWorkFile } from "./work-types.js";
import type { CommandPreviewUnitPosition } from "./command-intent-types.js";

export const MOVE_ACTION_TYPES = new Set([
  "move",
  "redeploy",
  "advance",
  "retreat",
  "march",
]);

export function parseGeoPoint(value: unknown): GeoPoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as { lon?: unknown; lat?: unknown };
  if (
    typeof raw.lon !== "number" ||
    typeof raw.lat !== "number" ||
    !Number.isFinite(raw.lon) ||
    !Number.isFinite(raw.lat) ||
    raw.lon < -180 ||
    raw.lon > 180 ||
    raw.lat < -90 ||
    raw.lat > 90
  ) {
    return undefined;
  }
  return { lon: raw.lon, lat: raw.lat };
}

function samePoint(a: GeoPoint, b: GeoPoint, tolerance = 1e-4): boolean {
  return Math.abs(a.lon - b.lon) <= tolerance && Math.abs(a.lat - b.lat) <= tolerance;
}

function routeDistanceKm(route: GeoPoint[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i += 1) {
    total += haversineKm(route[i - 1]!, route[i]!);
  }
  return total;
}

function numeric(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseRouteList(value: unknown): GeoPoint[] | "invalid" | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return "invalid";
  const points: GeoPoint[] = [];
  for (const item of value) {
    const point = parseGeoPoint(item);
    if (!point) return "invalid";
    points.push(point);
  }
  return points;
}

function hasSpeedCondition(parameters: Record<string, unknown>, steps: unknown): boolean {
  if (numeric(parameters.baseSpeedKmPerHour) ?? numeric(parameters.speedKmPerHour)) return true;
  if (numeric(parameters.gmEstimateMinutes) && typeof parameters.basis === "string" && parameters.basis.trim()) {
    return true;
  }
  if (Array.isArray(steps)) {
    return steps.some((step) => {
      if (!step || typeof step !== "object") return false;
      const raw = step as Record<string, unknown>;
      if (numeric(raw.baseSpeedKmPerHour) ?? numeric(raw.speedKmPerHour)) return true;
      return !!(
        numeric(raw.gmEstimateMinutes) &&
        typeof raw.basis === "string" &&
        raw.basis.trim()
      );
    });
  }
  return false;
}

function pendingPosition(input: {
  unit: OperationalUnit;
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

import {previewR2} from './r2-preview.js';
export interface MovementPreviewOptions {
  r2?: import('../simulation/r2-campaign-rules.js').R2CampaignRules;
  seat?: import('../model/types.js').SeatId;
  state: CampaignState;
  round: RoundWorkFile;
  action: OrderAction;
  unit: OperationalUnit;
  parameters: Record<string, unknown>;
  target?: GeoPoint;
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
}

export interface MovementPreviewProjected {
  kind: "projected";
  position: CommandPreviewUnitPosition;
  stateAfter: CampaignState;
  movementStatus: string;
  arrivalHour?: number;
  remainingMinutes?: number;
}

export interface MovementPreviewPending {
  kind: "pending";
  position: CommandPreviewUnitPosition;
  warningCodes: string[];
  missing: string[];
}

export interface MovementPreviewError {
  kind: "error";
  code: string;
  message: string;
  target?: GeoPoint;
  position?: CommandPreviewUnitPosition;
}

export type MovementPreviewOutcome =
  | MovementPreviewProjected
  | MovementPreviewPending
  | MovementPreviewError;

function buildPlannedRoute(before: GeoPoint, route: GeoPoint[] | undefined, target: GeoPoint | null): GeoPoint[] {
  if (route && route.length > 0) return route.map((point) => ({ ...point }));
  if (target) return [{ ...before }, { ...target }];
  return [{ ...before }];
}

export function previewMovementAction(options: MovementPreviewOptions): MovementPreviewOutcome {
  const { state, round, action, unit, parameters } = options;
  if (options.r2 && options.seat) return previewR2(options,options.seat,options.r2);
  const actionId = options.actionId ?? action.actionId;
  const before = { ...unit.location };
  const explicitTarget = options.target ?? parseGeoPoint(parameters.to ?? parameters.destination ?? parameters.targetPosition);
  const routeRaw = parameters.route ?? parameters.points;
  const parsedRoute = parseRouteList(routeRaw);
  if (parsedRoute === "invalid") {
    return {
      kind: "error",
      code: "INVALID_ROUTE",
      message: "机动路线包含无效坐标",
      ...(explicitTarget ? { target: explicitTarget } : {}),
    };
  }
  const rawSteps = parameters.steps;
  if (rawSteps !== undefined && !Array.isArray(rawSteps)) {
    return {
      kind: "error",
      code: "INVALID_ROUTE",
      message: "机动分段参数必须为数组",
      ...(explicitTarget ? { target: explicitTarget } : {}),
    };
  }
  const taskIdParam = typeof parameters.taskId === "string" ? parameters.taskId : undefined;
  const ongoingTasks = state.r1?.ongoingTasks ?? [];
  const matchingOngoing = taskIdParam
    ? ongoingTasks.find((task) => task.taskId === taskIdParam)
    : (!parsedRoute && !rawSteps
        ? ongoingTasks.find((task) =>
            task.unitId === unit.id ||
            task.unitIds?.includes(unit.id) ||
            false,
          )
        : undefined);
  if (matchingOngoing) {
    const task = matchingOngoing;
    const to = task.endpoint ?? task.actualPosition ?? explicitTarget ?? before;
    const startHour = Math.max(
      round.openingHour,
      typeof task.settledThroughHour === "number" ? task.settledThroughHour : round.openingHour,
    );
    const endHour = round.targetHour;
    if (endHour <= startHour) {
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target: { ...to },
          plannedRoute: buildPlannedRoute(before, undefined, to),
          missing: ["MOVE_TIME_WINDOW"],
          actionId,
          ...(options.intentId ? { intentId: options.intentId } : {}),
          ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
        }),
        warningCodes: ["MOVE_TIME_WINDOW"],
        missing: ["MOVE_TIME_WINDOW"],
      };
    }
    return executeMovement({
      state,
      round,
      unit,
      input: {
        unitId: unit.id,
        to: { ...to },
        startHour,
        endHour,
        taskId: task.taskId,
        ongoing: true,
        ...(actionId ? { actionId } : {}),
      },
      openingTask: task,
      target: { ...to },
      plannedRoute: buildPlannedRoute(before, undefined, to),
      actionId,
      intentId: options.intentId,
      intentVersion: options.intentVersion,
    });
  }

  let route: GeoPoint[] | undefined;
  let target: GeoPoint | null = explicitTarget ?? null;
  if (Array.isArray(rawSteps) && rawSteps.length > 0) {
    if (rawSteps.length > 255) {
      return {
        kind: "error",
        code: "INVALID_ROUTE",
        message: "机动分段过多",
        ...(target ? { target } : {}),
      };
    }
    const lastStep = rawSteps[rawSteps.length - 1] as Record<string, unknown> | undefined;
    if (!target) target = parseGeoPoint(lastStep?.to) ?? null;
    if (!target) {
      const missing = ["MOVE_TARGET_UNRESOLVED"];
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target: null,
          plannedRoute: buildPlannedRoute(before, undefined, null),
          missing,
          actionId,
          ...(options.intentId ? { intentId: options.intentId } : {}),
          ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
        }),
        warningCodes: missing,
        missing,
      };
    }
    route = [before, { ...target }];
  } else if (parsedRoute !== undefined) {
    if (parsedRoute.length === 0) {
      const missing = ["MOVE_ROUTE_MISSING"];
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target,
          plannedRoute: buildPlannedRoute(before, undefined, target),
          missing,
          actionId,
          ...(options.intentId ? { intentId: options.intentId } : {}),
          ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
        }),
        warningCodes: missing,
        missing,
      };
    }
    route = parsedRoute.map((point) => ({ ...point }));
    if (!samePoint(route[0]!, before)) route = [before, ...route];
    const last = route[route.length - 1]!;
    if (!target) target = { ...last };
    if (route.length < 2) {
      const missing = ["MOVE_ROUTE_MISSING"];
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target,
          plannedRoute: buildPlannedRoute(before, route, target),
          missing,
          actionId,
          ...(options.intentId ? { intentId: options.intentId } : {}),
          ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
        }),
        warningCodes: missing,
        missing,
      };
    }
    if (!samePoint(last, target, 1e-3)) {
      return {
        kind: "error",
        code: "INVALID_ROUTE",
        message: "路线末点与命令目标不一致",
        target,
      };
    }
  } else {
    if (!target) {
      const missing = ["MOVE_TARGET_UNRESOLVED"];
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target: null,
          plannedRoute: buildPlannedRoute(before, undefined, null),
          missing,
          actionId,
          ...(options.intentId ? { intentId: options.intentId } : {}),
          ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
        }),
        warningCodes: missing,
        missing,
      };
    }
    const missing = ["MOVE_ROUTE_MISSING"];
    return {
      kind: "pending",
      position: pendingPosition({
        unit,
        target,
        plannedRoute: buildPlannedRoute(before, undefined, target),
        missing,
        actionId,
        ...(options.intentId ? { intentId: options.intentId } : {}),
        ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
      }),
      warningCodes: missing,
      missing,
    };
  }

  const plannedRoute = route ?? buildPlannedRoute(before, undefined, target);
  if (!hasSpeedCondition(parameters, rawSteps)) {
    const missing = ["MOVE_SPEED_MISSING"];
    return {
      kind: "pending",
      position: pendingPosition({
        unit,
        target,
        plannedRoute,
        missing,
        actionId,
        ...(options.intentId ? { intentId: options.intentId } : {}),
        ...(options.intentVersion !== undefined ? { intentVersion: options.intentVersion } : {}),
      }),
      warningCodes: missing,
      missing,
    };
  }
  const startHour =
    numeric(action.startHour) ??
    numeric(action.earliestEffectiveHour) ??
    numeric(parameters.startHour) ??
    round.openingHour;
  const endHour =
    numeric(action.endHour) ??
    numeric(parameters.endHour) ??
    round.targetHour;
  if (
    startHour < round.openingHour ||
    endHour > round.targetHour ||
    endHour <= startHour
  ) {
    return {
      kind: "error",
      code: "INVALID_TIME_WINDOW",
      message: "机动时段超出本轮时间窗或无效",
      ...(target ? { target } : {}),
    };
  }

  const baseSpeed =
    numeric(parameters.baseSpeedKmPerHour) ?? numeric(parameters.speedKmPerHour);
  const extension: Record<string, unknown> = {};
  for (const key of [
    "terrain",
    "slopePercent",
    "modifiers",
    "startDelayMinutes",
    "waitMinutes",
    "deploy",
    "deployment",
    "river",
    "bridge",
    "construction",
    "constructionMinutes",
    "gmEstimateMinutes",
    "basis",
    "corridor",
    "taskId",
    "alreadyInProgress",
    "ongoing",
  ]) {
    if (parameters[key] !== undefined) extension[key] = structuredClone(parameters[key]);
  }
  if (Array.isArray(rawSteps)) extension.steps = structuredClone(rawSteps);
  const input = {
    unitId: unit.id,
    to: { ...target! },
    startHour,
    endHour,
    ...(route ? { route: route.map((point) => ({ ...point })) } : {}),
    ...(baseSpeed !== undefined ? { baseSpeedKmPerHour: baseSpeed } : {}),
    ...(actionId ? { actionId } : {}),
    ...extension,
  } as MovementInput & R1MovementExtension;
  return executeMovement({
    state,
    round,
    unit,
    input,
    target,
    plannedRoute,
    actionId,
    intentId: options.intentId,
    intentVersion: options.intentVersion,
  });
}

function executeMovement(params: {
  state: CampaignState;
  round: RoundWorkFile;
  unit: OperationalUnit;
  input: MovementInput & R1MovementExtension;
  openingTask?: R1OngoingTask;
  target: GeoPoint;
  plannedRoute: GeoPoint[];
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
}): MovementPreviewOutcome {
  const { state, round, unit, input, target, plannedRoute, actionId } = params;
  const before = { ...unit.location };
  const working = structuredClone(state);
  let result: ReturnType<typeof runMovementPlan>;
  try {
    result = runMovementPlan(input, unit.id, unit.side, {
      state: working,
      window: { startHour: round.openingHour, endHour: round.targetHour },
      rules: R1_RULES_DEFAULTS,
      ...(params.openingTask ? { openingTask: structuredClone(params.openingTask) } : {}),
    });
  } catch (error) {
    const runtime = toRuntimeError(error, "MOVE_PREVIEW_FAILED");
    if (error instanceof TrialError && (error.code === "NEEDS_RULING" || error.code === "MISSING_ONGOING_EVIDENCE")) {
      const missing = [
        ...new Set([
          ...(error.missing ?? []),
          ...(error.code === "NEEDS_RULING" ? ["MOVE_NEEDS_RULING"] : ["MOVE_ONGOING_EVIDENCE"]),
        ]),
      ];
      return {
        kind: "pending",
        position: pendingPosition({
          unit,
          target,
          plannedRoute,
          missing,
          actionId,
          ...(params.intentId ? { intentId: params.intentId } : {}),
          ...(params.intentVersion !== undefined ? { intentVersion: params.intentVersion } : {}),
        }),
        warningCodes: missing,
        missing,
      };
    }
    return {
      kind: "error",
      code: runtime.code,
      message: runtime.message.replace(/PRIVATE_[A-Z0-9_]+/g, "REDACTED"),
      target,
    };
  }
  const after = { ...(result.movement.actualPosition ?? result.movement.to) };
  const rawRoute = result.movement.actualRoute;
  const route: GeoPoint[] =
    rawRoute && rawRoute.length > 0
      ? rawRoute.map((point) => ({ ...point }))
      : [{ ...before }, { ...after }];
  if (!samePoint(route[0]!, before, 1e-6)) route.unshift({ ...before });
  if (!samePoint(route[route.length - 1]!, after, 1e-6)) route.push({ ...after });
  const moved = !samePoint(before, after, 1e-9);
  const distanceKm = Math.round(routeDistanceKm(route) * 100) / 100;
  const completed = result.movement.status === "completed";
  const remainingKm =
    completed
      ? Math.round(haversineKm(after, target) * 100) / 100
      : Math.round(haversineKm(after, target) * 100) / 100;
  return {
    kind: "projected",
    position: {
      unitId: unit.id,
      name: unit.name,
      side: unit.side,
      before,
      after,
      moved,
      distanceKm,
      route,
      status: "projected",
      level: "projected",
      target: { ...target },
      plannedRoute: plannedRoute.map((point) => ({ ...point })),
      remainingKm: moved || completed ? remainingKm : 0,
      ...(actionId ? { actionId } : {}),
      ...(params.intentId ? { intentId: params.intentId } : {}),
      ...(params.intentVersion !== undefined ? { intentVersion: params.intentVersion } : {}),
      missing: [],
    },
    stateAfter: working,
    movementStatus: result.movement.status,
    ...(result.movement.arrivalHour !== undefined ? { arrivalHour: result.movement.arrivalHour } : {}),
    ...(result.movement.remainingMinutes !== undefined
      ? { remainingMinutes: result.movement.remainingMinutes }
      : {}),
  };
}
