import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";
import { haversineKm } from "../intelligence/contact.js";
import { TrialError } from "./errors.js";
import { toGameSeconds, validateTimeInterval } from "./r1-time.js";
import type {
  R1BridgeState,
  R1OngoingTask,
  R1Rules,
  R1MovementExtension,
} from "./r1-types.js";
import type { MovementInput, TimeWindow } from "./types.js";

export type TimelineStep =
  | { kind: "stationary"; seconds: number; position: GeoPoint; label?: string }
  | { kind: "travel"; seconds: number; from: GeoPoint; to: GeoPoint }
  | {
      kind: "river-build";
      seconds: number;
      position: GeoPoint;
      bridgeId: string;
      requiredMinutes: number;
    }
  | { kind: "river-forced"; seconds: number; position: GeoPoint }
  | {
      kind: "construction";
      seconds: number;
      position: GeoPoint;
      endpoint: GeoPoint;
      bridgeId: string;
      requiredMinutes: number;
    }
  | {
      kind: "deploy";
      seconds: number;
      position: GeoPoint;
      hours: number;
      congestion: boolean;
      investedFraction?: number;
    };

export interface TrajectorySegment {
  startSecond: number;
  endSecond: number;
  from: GeoPoint;
  to: GeoPoint;
  stationary: boolean;
}

export interface MovementTrajectory {
  unitId: string;
  side: Side;
  corridor?: string;
  segments: TrajectorySegment[];
}

export interface MovementExecutionResult {
  movement: GroundMovementRecord;
  trajectory?: MovementTrajectory;
  ongoing?: R1OngoingTask;
  side: Side;
  unitId: string;
  corridor?: string;
}

export interface GroundMovementRecord {
  unitId: string;
  from: GeoPoint;
  to: GeoPoint;
  startHour: number;
  endHour: number;
  arrivalHour?: number;
  status: string;
  taskId?: string;
  bridgeId?: string;
  remainingMinutes?: number;
  remainingSeconds?: number;
  actualPosition?: GeoPoint;
  actualRoute?: GeoPoint[];
  progress?: Record<string, unknown>;
  construction?: Record<string, unknown>;
  deployment?: Record<string, unknown>;
}

const TERRAIN_ALIASES: Record<string, string> = {
  paved: "paved",
  road: "paved",
  "铺装路": "paved",
  drydirt: "dryDirt",
  "dry-dirt": "dryDirt",
  "干土路": "dryDirt",
  open: "open",
  "开阔地": "open",
  hills: "hills",
  "丘陵": "hills",
  forest: "forest",
  "森林林道": "forest",
  urban: "urban",
  "城镇": "urban",
};

function terrainKey(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim();
  return TERRAIN_ALIASES[normalized] ?? TERRAIN_ALIASES[normalized.toLowerCase()] ?? normalized;
}

function pointEqual(a: GeoPoint, b: GeoPoint, tolerance = 1e-6): boolean {
  return Math.abs(a.lon - b.lon) <= tolerance && Math.abs(a.lat - b.lat) <= tolerance;
}

function validPoint(value: unknown): value is GeoPoint {
  const p = value as Partial<GeoPoint> | undefined;
  return (
    !!p &&
    typeof p.lon === "number" &&
    typeof p.lat === "number" &&
    Number.isFinite(p.lon) &&
    Number.isFinite(p.lat) &&
    p.lon >= -180 &&
    p.lon <= 180 &&
    p.lat >= -90 &&
    p.lat <= 90
  );
}

function interpolate(from: GeoPoint, to: GeoPoint, fraction: number): GeoPoint {
  const f = Math.max(0, Math.min(1, fraction));
  return {
    lon: from.lon + (to.lon - from.lon) * f,
    lat: from.lat + (to.lat - from.lat) * f,
  };
}

function roundHour(second: number): number {
  return second / 3600;
}

function normalizeModifiers(mods: Record<string, unknown> | undefined): {
  speedFactor: number;
  deployFactor: number;
  congestion: boolean;
  basisUsed: string[];
} {
  const output = { speedFactor: 1, deployFactor: 1, congestion: false, basisUsed: [] as string[] };
  if (!mods) return output;
  const applied = new Set<string>();
  const numericValue = (value: unknown, fallback: number): number => {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
    return fallback;
  };
  const truthy = (value: unknown): boolean => value === true || value === "true" || value === 1 || value === "yes";
  const entries = Object.entries(mods);
  const group = (name: string, keys: string[], defaultFactor: number, deployFactor = 1): void => {
    if (applied.has(name)) return;
    for (const key of keys) {
      if (!(key in mods)) continue;
      const value = mods[key];
      if (value === false || value === undefined || value === null) continue;
      const factor = numericValue(value, truthy(value) ? defaultFactor : defaultFactor);
      output.speedFactor *= factor;
      if (deployFactor !== 1) output.deployFactor *= deployFactor;
      applied.add(name);
      return;
    }
  };
  group("encounter", ["encounter", "遭遇战"], 0.5);
  group("preparedDefense", ["preparedDefense", "prepared-defense", "breakthroughPreparedDefense", "defense-breakthrough"], 0.2);
  group("pursuit", ["pursuit", "追击"], 1.2);
  const nightKeys = ["night", "nightOperation", "夜间"];
  const nightValue = nightKeys.find((key) => key in mods && mods[key] !== false && mods[key] !== undefined);
  if (nightValue) {
    const sovietNight = mods.sovietNightTraining === true || mods.sovietNightTrained === true || mods.nightTrained === true;
    const fallback = sovietNight ? 0.8 : 0.6;
    output.speedFactor *= numericValue(mods[nightValue], fallback);
    applied.add("night");
  }
  group("rainMud", ["rainMud", "rain", "mud", "雨泥", "rain-mud"], 0.7);
  if (
    mods.congestion === true ||
    mods.congested === true ||
    mods["拥堵"] === true
  ) {
    output.speedFactor *= 0.7;
    output.deployFactor *= 1.5;
    output.congestion = true;
    applied.add("congestion");
  } else if (typeof mods.congestion === "number" && mods.congestion > 0) {
    output.speedFactor *= mods.congestion;
    output.deployFactor *= 1.5;
    output.congestion = true;
    applied.add("congestion");
  }
  for (const [key, value] of entries) {
    if (
      [
        "encounter", "遭遇战", "preparedDefense", "prepared-defense",
        "breakthroughPreparedDefense", "defense-breakthrough", "pursuit", "追击",
        "night", "nightOperation", "夜间", "rainMud", "rain", "mud", "雨泥",
        "rain-mud", "congestion", "congested", "拥堵",
        "sovietNightTraining", "sovietNightTrained", "nightTrained",
      ].includes(key)
    ) {
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      output.speedFactor *= value;
      applied.add(key);
    } else if (truthy(value)) {
      output.speedFactor *= 1;
      applied.add(key);
    }
  }
  return output;
}

function buildSteps(
  movement: MovementInput & R1MovementExtension,
  unitLocation: GeoPoint,
  unitSide: Side,
  rules: R1Rules,
  strategicSpeedFactor = 1,
): { steps: TimelineStep[]; points: GeoPoint[]; endpoint: GeoPoint; corridor?: string; usesRoute: boolean } {
  const raw = movement as MovementInput & R1MovementExtension;
  const routeRaw = raw.route ?? raw.points;
  const rawSteps = raw.steps;
  let points: GeoPoint[] = [];
  if (Array.isArray(routeRaw)) {
    if (routeRaw.length < 2 || routeRaw.length > 256) {
      throw new TrialError("INVALID_ROUTE", "3B", "路线必须含 2 至 256 个点");
    }
    points = routeRaw.map((point) => {
      if (!validPoint(point)) throw new TrialError("INVALID_ROUTE", "3B", "路线包含无效坐标");
      return { lon: point.lon, lat: point.lat };
    });
    if (rawSteps && rawSteps.length !== points.length - 1) {
      throw new TrialError("INVALID_ROUTE", "3B", "分段参数数量与路线段数不一致");
    }
  } else if (Array.isArray(rawSteps) && rawSteps.length > 0) {
    if (rawSteps.length > 255) throw new TrialError("INVALID_ROUTE", "3B", "路线分段过多");
    points.push(unitLocation);
    for (const step of rawSteps) {
      if (step.to && !validPoint(step.to)) throw new TrialError("INVALID_ROUTE", "3B", "路段终点无效");
      if (step.from) {
        if (!validPoint(step.from)) throw new TrialError("INVALID_ROUTE", "3B", "路段起点无效");
        const last = points[points.length - 1]!;
        if (!pointEqual(last, step.from, 1e-4)) {
          throw new TrialError("INVALID_ROUTE", "3B", "分段路线不连续");
        }
      }
      points.push(
        step.to
          ? { lon: step.to.lon, lat: step.to.lat }
          : { lon: movement.to.lon, lat: movement.to.lat },
      );
    }
  } else {
    points = [
      { lon: movement.to.lon, lat: movement.to.lat },
    ];
  }
  if (points.length < 2) {
    throw new TrialError("INVALID_ROUTE", "3B", "路线至少需要两个点");
  }
  const startPos = points[0]!;
  if (!pointEqual(startPos, unitLocation, 1e-4)) {
    const assumed = raw.assumedStartLocation;
    if (assumed && validPoint(assumed) && pointEqual(assumed, startPos, 1e-4)) {
      throw new TrialError("STALE_DEPENDENCY", "3B", `单位 ${movement.unitId} 实际起点已变化`, {
        details: { eventIds: [movement.taskId ?? `move:${movement.unitId}`], unitId: movement.unitId },
      });
    }
    throw new TrialError("INVALID_ROUTE", "3B", `路线首点不是单位 ${movement.unitId} 的实际起点`);
  }
  const endpoint = points[points.length - 1]!;
  if (movement.to && !pointEqual(endpoint, movement.to, 1e-3)) {
    throw new TrialError("INVALID_ROUTE", "3B", "路线末点与裁定终点不一致");
  }
  const corridor = raw.corridor ?? (raw as Record<string, unknown>).corridor as string | undefined;
  if (raw.gmEstimateMinutes !== undefined && Number.isFinite(raw.gmEstimateMinutes) && raw.gmEstimateMinutes > 0) {
    if (!raw.basis?.trim() && !rawSteps?.some((step) => step.basis?.trim())) {
      throw new TrialError("NEEDS_RULING", "3B", "GM 估值缺少依据", {
        missing: [`movements.${movement.unitId}.basis`],
      });
    }
    const totalSeconds = Math.round(raw.gmEstimateMinutes * 60);
    return {
      steps: [{ kind: "travel", seconds: totalSeconds, from: startPos, to: endpoint }],
      points,
      endpoint,
      ...(corridor ? { corridor } : {}),
      usesRoute: true,
    };
  }
  const steps: TimelineStep[] = [];
  if (raw.startDelayMinutes !== undefined && raw.startDelayMinutes > 0) {
    steps.push({
      kind: "stationary",
      seconds: Math.round(raw.startDelayMinutes * 60),
      position: startPos,
      label: "start-delay",
    });
  }
  const topMods = normalizeModifiers(raw.modifiers as Record<string, unknown> | undefined);
  const globalBaseSpeed =
    raw.baseSpeedKmPerHour ??
    (raw as Record<string, unknown>).speedKmPerHour as number | undefined;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    const stepInput = rawSteps?.[index] ?? {};
    const km =
      typeof stepInput.km === "number" && Number.isFinite(stepInput.km) && stepInput.km >= 0
        ? stepInput.km
        : haversineKm(from, to);
    const terrain = terrainKey(stepInput.terrain ?? raw.terrain);
    const stepMods = normalizeModifiers(stepInput.modifiers as Record<string, unknown> | undefined);
    const congestion = topMods.congestion || stepMods.congestion;
    const baseSpeed =
      stepInput.baseSpeedKmPerHour ??
      stepInput.speedKmPerHour ??
      globalBaseSpeed;
    let seconds: number;
    if (typeof baseSpeed === "number" && Number.isFinite(baseSpeed) && baseSpeed > 0) {
      const range = terrain
        ? rules.ground?.speedRangeKmPerHour?.[unitSide]?.[terrain]
        : undefined;
      if (
        range &&
        (baseSpeed < range[0] - 1e-9 || baseSpeed > range[1] + 1e-9) &&
        !stepInput.basis?.trim() &&
        !raw.basis?.trim()
      ) {
        throw new TrialError("NEEDS_RULING", "3B", "基速超出剧本范围需 GM 依据", {
          missing: [`movements.${movement.unitId}.baseSpeedRange`],
        });
      }
      const slopePercent = stepInput.slopePercent ?? raw.slopePercent;
      let effective = baseSpeed * topMods.speedFactor * stepMods.speedFactor * strategicSpeedFactor;
      if (terrain === "hills" && typeof slopePercent === "number" && slopePercent > 15) {
        effective *= 0.5;
      }
      if (effective <= 0) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "有效速度必须为正");
      }
      seconds = Math.ceil((3600 * km) / effective);
    } else if (
      typeof stepInput.gmEstimateMinutes === "number" &&
      Number.isFinite(stepInput.gmEstimateMinutes) &&
      stepInput.gmEstimateMinutes > 0 &&
      stepInput.basis?.trim()
    ) {
      seconds = Math.round(stepInput.gmEstimateMinutes * 60);
    } else if (stepInput.km !== undefined || km > 0) {
      throw new TrialError("NEEDS_RULING", "3B", "缺少路段基速或带依据的 GM 估值", {
        missing: [`movements.${movement.unitId}.baseSpeedKmPerHour`],
      });
    } else {
      seconds = 0;
    }
    const river = stepInput.river ??
      (index === points.length - 2 ? (raw.river ?? raw.bridge) : undefined);
    if (river) {
      const riverClass = normalizeRiverClass(river.class);
      const workMinutes = riverClass ? rules.ground?.riverWorkMinutes?.[riverClass] ?? 0 : 0;
      if (river.forcedCrossing) {
        if (river.roadBridge || (workMinutes > 0 && (river as { construction?: boolean }).construction)) {
          throw new TrialError("INVALID_REFEREE_INPUT", "3B", "强渡与路桥/施工互斥");
        }
        const forceType = river.forceType ?? "mechanized";
        const forcedMinutes = rules.ground?.forcedCrossingMinutes?.[forceType] ?? 0;
        if (!Number.isFinite(forcedMinutes) || forcedMinutes < 0) {
          throw new TrialError("NEEDS_RULING", "3B", "强渡类型缺少工时", {
            missing: [`movements.${movement.unitId}.river.forceType`],
          });
        }
        if (forcedMinutes > 0) {
          steps.push({
            kind: "river-forced",
            seconds: Math.round(forcedMinutes * 60),
            position: from,
          });
        }
      } else if (!river.roadBridge && !river.unitExempt && workMinutes > 0) {
        const bridgeId =
          river.bridgeId ??
          river.id ??
          `bridge:${riverClass}:${from.lon.toFixed(4)},${from.lat.toFixed(4)}`;
        steps.push({
          kind: "river-build",
          seconds: Math.round(workMinutes * 60),
          position: from,
          bridgeId,
          requiredMinutes: workMinutes,
        });
      }
    }
    if (seconds > 0) {
      steps.push({ kind: "travel", seconds, from, to });
    }
    const waitMinutes = stepInput.waitMinutes ?? (index === 0 ? raw.waitMinutes : undefined);
    if (waitMinutes && waitMinutes > 0) {
      steps.push({
        kind: "stationary",
        seconds: Math.round(waitMinutes * 60),
        position: to,
        label: "wait",
      });
    }
  }
  const constructionRaw =
    (raw as Record<string, unknown>).construction as
      | { bridgeId?: string; id?: string; minutes?: number; hours?: number; endpoint?: GeoPoint }
      | undefined;
  const constructionMinutes =
    constructionRaw?.minutes ??
    (constructionRaw?.hours !== undefined ? constructionRaw.hours * 60 : undefined) ??
    ((raw as Record<string, unknown>).constructionMinutes as number | undefined);
  if (constructionMinutes !== undefined) {
    if (!Number.isFinite(constructionMinutes) || constructionMinutes <= 0) {
      throw new TrialError("NEEDS_RULING", "3B", "施工工时无效", {
        missing: [`movements.${movement.unitId}.construction.minutes`],
      });
    }
    const bridgeId =
      constructionRaw?.bridgeId ??
      constructionRaw?.id ??
      `construction:${movement.unitId}:${endpoint.lon.toFixed(4)},${endpoint.lat.toFixed(4)}`;
    const constructionEndpoint =
      constructionRaw?.endpoint && validPoint(constructionRaw.endpoint)
        ? { lon: constructionRaw.endpoint.lon, lat: constructionRaw.endpoint.lat }
        : endpoint;
    steps.push({
      kind: "construction",
      seconds: Math.round(constructionMinutes * 60),
      position: endpoint,
      endpoint: constructionEndpoint,
      bridgeId,
      requiredMinutes: constructionMinutes,
    });
  }
  const deployRaw = raw.deploy ?? raw.deployment;
  if (deployRaw) {
    const hours = deployRaw.durationHours ?? deployRaw.hours;
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0) {
      throw new TrialError("NEEDS_RULING", "3B", "展开用时缺少裁定值", {
        missing: [`movements.${movement.unitId}.deployment.durationHours`],
      });
    }
    const tier = deployRaw.tier ?? inferTier(deployRaw.echelon);
    const range = tier ? rules.ground?.deploymentHours?.[unitSide]?.[tier] : undefined;
    if (
      range &&
      (hours < range[0] - 1e-9 || hours > range[1] + 1e-9) &&
      !deployRaw.basis?.trim()
    ) {
      throw new TrialError("NEEDS_RULING", "3B", "展开用时超出编制范围需 GM 依据", {
        missing: [`movements.${movement.unitId}.deployment.basis`],
      });
    }
    const congestion = deployRaw.congestion === true || topMods.congestion;
    const effectiveHours = hours * (congestion ? 1.5 : 1);
    if (effectiveHours > 0) {
      steps.push({
        kind: "deploy",
        seconds: Math.round(effectiveHours * 3600),
        position: endpoint,
        hours: effectiveHours,
        congestion,
        ...(deployRaw.investedFraction !== undefined
          ? { investedFraction: deployRaw.investedFraction }
          : {}),
      });
    }
  }
  return {
    steps,
    points,
    endpoint,
    ...(corridor ? { corridor } : {}),
    usesRoute: true,
  };
}

function normalizeRiverClass(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (["major", "大河"].includes(normalized)) return "major";
  if (["widemajor", "wide-major", "宽大河"].includes(normalized)) return "wideMajor";
  if (["medium", "中河"].includes(normalized)) return "medium";
  if (["narrowmedium", "narrow-medium", "窄中河"].includes(normalized)) return "narrowMedium";
  if (["small", "小河"].includes(normalized)) return "small";
  return normalized;
}

function inferTier(echelon: string | undefined): string | undefined {
  if (!echelon) return undefined;
  const normalized = echelon.toLowerCase();
  if (normalized.includes("regiment") || normalized.includes("团")) return "regiment";
  if (normalized.includes("corps") || normalized.includes("军")) return "corps";
  if (normalized.includes("division") || normalized.includes("师")) return "divisionFirst";
  return undefined;
}

function ensureBridge(state: CampaignState, bridgeId: string, requiredMinutes: number): R1BridgeState {
  if (!state.r1) state.r1 = { schemaVersion: 1 };
  if (!state.r1.bridges) state.r1.bridges = {};
  const existing = state.r1.bridges[bridgeId];
  if (existing) return existing;
  const next: R1BridgeState = {
    bridgeId,
    completedMinutes: 0,
    requiredMinutes,
    builtBy: [],
  };
  state.r1.bridges[bridgeId] = next;
  return next;
}

function stepEffectiveSeconds(step: TimelineStep, state: CampaignState): number {
  if (step.kind === "river-build" || step.kind === "construction") {
    const bridge = ensureBridge(state, step.bridgeId, step.requiredMinutes);
    const remainingMinutes = Math.max(0, bridge.requiredMinutes - bridge.completedMinutes);
    return Math.round(remainingMinutes * 60);
  }
  return Math.max(0, step.seconds);
}

function remainingStepsSeconds(steps: TimelineStep[], state: CampaignState): number {
  return steps.reduce((sum, step) => sum + stepEffectiveSeconds(step, state), 0);
}

function addBridgeWork(
  state: CampaignState,
  bridgeId: string,
  requiredMinutes: number,
  minutes: number,
  unitId: string,
  hour: number,
): R1BridgeState {
  const bridge = ensureBridge(state, bridgeId, requiredMinutes);
  bridge.requiredMinutes = Math.max(bridge.requiredMinutes, requiredMinutes);
  bridge.completedMinutes = Math.min(bridge.requiredMinutes, bridge.completedMinutes + minutes);
  bridge.lastWorkedHour = hour;
  bridge.builtBy = [...new Set([...(bridge.builtBy ?? []), unitId])];
  return bridge;
}

export interface MovementRunContext {
  state: CampaignState;
  window: TimeWindow;
  rules: R1Rules;
  openingTask?: R1OngoingTask;
  strategicSpeedFactor?: number;
}

export function runMovementPlan(
  input: MovementInput & R1MovementExtension,
  unitId: string,
  unitSide: Side,
  context: MovementRunContext,
): MovementExecutionResult {
  const { state, window, rules } = context;
  const unit = state.units[unitId];
  if (!unit) throw new TrialError("UNKNOWN_UNIT", "3B", `机动引用未知单位：${unitId}`);
  const raw = input as MovementInput & R1MovementExtension;
  const startSecond = toGameSeconds(raw.startHour);
  const windowStart = toGameSeconds(window.startHour);
  const windowEnd = toGameSeconds(window.endHour);
  const deadlineSecond = Math.min(windowEnd, toGameSeconds(raw.endHour ?? window.endHour));
  if (startSecond < windowStart || deadlineSecond > windowEnd || deadlineSecond <= startSecond) {
    throw new TrialError("INVALID_TIME_WINDOW", "3B", "机动时间区间无效");
  }
  const fromLocation = { ...unit.location };
  let steps: TimelineStep[];
  let endpoint: GeoPoint;
  let corridor: string | undefined;
  let taskId = raw.taskId ?? context.openingTask?.taskId;
  if (context.openingTask?.payload?.continuation) {
    steps = structuredClone(
      (context.openingTask.payload.continuation as { steps: TimelineStep[] }).steps,
    );
    endpoint = context.openingTask.endpoint
      ? { ...context.openingTask.endpoint }
      : context.openingTask.actualPosition
        ? { ...context.openingTask.actualPosition }
        : fromLocation;
    corridor = (context.openingTask.payload.continuation as { corridor?: string }).corridor;
  } else {
    const built = buildSteps(raw, fromLocation, unitSide, rules, context.strategicSpeedFactor ?? 1);
    steps = built.steps;
    endpoint = built.endpoint;
    corridor = built.corridor ?? context.openingTask?.payload?.corridor as string | undefined;
  }

  let currentSecond = startSecond;
  const actualPosition = { ...fromLocation };
  const actualRoute: GeoPoint[] = [{ ...fromLocation }];
  const trajectorySegments: TrajectorySegment[] = [];
  let arrivalSecond: number | undefined;
  let status = "completed";
  let remainingSteps: TimelineStep[] = [];
  let stopped = false;
  let deploymentOutcome: Record<string, unknown> | undefined;
  let constructionOutcome: Record<string, unknown> | undefined;
  let bridgeIdOut: string | undefined;
  let remainingSeconds = 0;

  const pushTrajectory = (
    segStart: number,
    segEnd: number,
    from: GeoPoint,
    to: GeoPoint,
    stationary: boolean,
  ): void => {
    if (segEnd <= segStart) return;
    trajectorySegments.push({
      startSecond: segStart,
      endSecond: segEnd,
      from: { ...from },
      to: { ...to },
      stationary,
    });
  };

  if (startSecond > windowStart) {
    pushTrajectory(windowStart, startSecond, fromLocation, fromLocation, true);
  }

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    const availableBeforeWait = deadlineSecond - currentSecond;
    let waitForBridge = 0;
    let waitPosition: GeoPoint | undefined;
    if (step.kind === "river-build" || step.kind === "construction") {
      const existing = state.r1?.bridges?.[step.bridgeId];
      if (existing && existing.completedMinutes >= existing.requiredMinutes - 1e-9 && existing.completedAtHour !== undefined) {
        const until = toGameSeconds(existing.completedAtHour);
        if (until > currentSecond) {
          waitForBridge = until - currentSecond;
          waitPosition = { ...step.position };
        }
      }
    }
    if (waitForBridge > 0 && waitPosition) {
      if (waitForBridge <= availableBeforeWait) {
        pushTrajectory(currentSecond, currentSecond + waitForBridge, waitPosition, waitPosition, true);
        currentSecond += waitForBridge;
      } else {
        status = "in-progress";
        stopped = true;
        pushTrajectory(currentSecond, deadlineSecond, waitPosition, waitPosition, true);
        actualPosition.lon = waitPosition.lon;
        actualPosition.lat = waitPosition.lat;
        remainingSteps = [
          { kind: "stationary", seconds: waitForBridge - availableBeforeWait, position: { ...waitPosition }, label: "bridge-wait" },
          ...steps.slice(index),
        ];
        currentSecond = deadlineSecond;
        break;
      }
    }
    const effectiveSeconds = stepEffectiveSeconds(step, state);
    const available = deadlineSecond - currentSecond;
    if (effectiveSeconds <= 0) continue;
    if (effectiveSeconds <= available) {
      const segStart = currentSecond;
      const segEnd = currentSecond + effectiveSeconds;
      if (step.kind === "travel") {
        actualPosition.lon = step.to.lon;
        actualPosition.lat = step.to.lat;
        actualRoute.push({ ...step.to });
        pushTrajectory(segStart, segEnd, step.from, step.to, false);
        arrivalSecond = segEnd;
      } else if (step.kind === "stationary" || step.kind === "river-forced") {
        pushTrajectory(segStart, segEnd, step.position, step.position, true);
      } else if (step.kind === "river-build" || step.kind === "construction") {
        const bridge = addBridgeWork(
          state,
          step.bridgeId,
          step.requiredMinutes,
          effectiveSeconds / 60,
          unitId,
          roundHour(segEnd),
        );
        if (bridge.completedMinutes >= bridge.requiredMinutes - 1e-9) {
          bridge.completedAtHour = roundHour(segEnd);
        }
        bridgeIdOut = step.bridgeId;
        pushTrajectory(segStart, segEnd, step.position, step.position, true);
        constructionOutcome = {
          bridgeId: step.bridgeId,
          requiredMinutes: bridge.requiredMinutes,
          completedMinutes: bridge.completedMinutes,
          complete: bridge.completedMinutes >= bridge.requiredMinutes - 1e-9,
        };
        if (step.kind === "construction" && bridge.completedMinutes >= bridge.requiredMinutes - 1e-9) {
          actualPosition.lon = step.endpoint.lon;
          actualPosition.lat = step.endpoint.lat;
          actualRoute.push({ ...step.endpoint });
        } else if (step.kind === "construction") {
          actualPosition.lon = step.position.lon;
          actualPosition.lat = step.position.lat;
        }
      } else if (step.kind === "deploy") {
        pushTrajectory(segStart, segEnd, step.position, step.position, true);
        deploymentOutcome = {
          hours: step.hours,
          congestion: step.congestion,
          completed: true,
          completedHours: step.hours,
          readyByHour: roundHour(segEnd),
          investedFraction: step.investedFraction ?? 1,
        };
      }
      currentSecond = segEnd;
    } else {
      // 截段：记录实际位置、剩余用时与在途任务。
      status = "in-progress";
      stopped = true;
      const partialEnd = deadlineSecond;
      if (step.kind === "travel") {
        const fraction = available / effectiveSeconds;
        const partial = interpolate(step.from, step.to, fraction);
        actualPosition.lon = partial.lon;
        actualPosition.lat = partial.lat;
        actualRoute.push({ ...partial });
        pushTrajectory(currentSecond, partialEnd, step.from, partial, false);
        remainingSteps = [
          {
            kind: "travel",
            seconds: effectiveSeconds - available,
            from: { ...partial },
            to: { ...step.to },
          },
          ...steps.slice(index + 1),
        ];
        arrivalSecond = undefined;
      } else if (step.kind === "stationary" || step.kind === "river-forced") {
        pushTrajectory(currentSecond, partialEnd, step.position, step.position, true);
        remainingSteps = [
          { ...step, seconds: effectiveSeconds - available },
          ...steps.slice(index + 1),
        ];
      } else if (step.kind === "river-build" || step.kind === "construction") {
        pushTrajectory(currentSecond, partialEnd, step.position, step.position, true);
        const bridge = addBridgeWork(
          state,
          step.bridgeId,
          step.requiredMinutes,
          available / 60,
          unitId,
          roundHour(partialEnd),
        );
        bridgeIdOut = step.bridgeId;
        actualPosition.lon = step.position.lon;
        actualPosition.lat = step.position.lat;
        constructionOutcome = {
          bridgeId: step.bridgeId,
          requiredMinutes: bridge.requiredMinutes,
          completedMinutes: bridge.completedMinutes,
          complete: false,
        };
        remainingSteps = [...steps.slice(index)];
      } else if (step.kind === "deploy") {
        pushTrajectory(currentSecond, partialEnd, step.position, step.position, true);
        deploymentOutcome = {
          hours: step.hours,
          congestion: step.congestion,
          completed: false,
          completedHours: available / 3600,
          remainingSeconds: effectiveSeconds - available,
          readyByHour: null,
          investedFraction: 0,
        };
        remainingSteps = [
          {
            ...step,
            seconds: effectiveSeconds - available,
          },
          ...steps.slice(index + 1),
        ];
      }
      currentSecond = partialEnd;
      break;
    }
  }

  if (!stopped) {
    // 所有步骤完成；实际位置为 endpoint 或 construction/强制转换后的位置。
    if (pointEqual(actualPosition, fromLocation) && steps.length > 0) {
      const hasTravel = steps.some((step) => step.kind === "travel");
      if (!hasTravel) {
        actualPosition.lon = endpoint.lon;
        actualPosition.lat = endpoint.lat;
      }
    }
    if (!pointEqual(actualPosition, actualRoute[actualRoute.length - 1]!)) {
      actualRoute.push({ ...actualPosition });
    }
    if (currentSecond < windowEnd) {
      pushTrajectory(windowEnd, windowEnd, actualPosition, actualPosition, true);
    }
  } else {
    remainingSeconds = remainingStepsSeconds(remainingSteps, state);
    if (currentSecond < windowEnd) {
      pushTrajectory(currentSecond, windowEnd, actualPosition, actualPosition, true);
    }
  }
  if (trajectorySegments.length === 0 && windowEnd > windowStart) {
    trajectorySegments.push({
      startSecond: windowStart,
      endSecond: windowEnd,
      from: { ...actualPosition },
      to: { ...actualPosition },
      stationary: true,
    });
  }
  // 确保轨迹覆盖窗口。
  const orderedTraj = trajectorySegments.sort((a, b) => a.startSecond - b.startSecond);
  if (orderedTraj.length > 0) {
    const first = orderedTraj[0]!;
    if (first.startSecond > windowStart) {
      orderedTraj.unshift({
        startSecond: windowStart,
        endSecond: first.startSecond,
        from: { ...fromLocation },
        to: { ...fromLocation },
        stationary: true,
      });
    }
    const last = orderedTraj[orderedTraj.length - 1]!;
    if (last.endSecond < windowEnd) {
      orderedTraj.push({
        startSecond: last.endSecond,
        endSecond: windowEnd,
        from: { ...actualPosition },
        to: { ...actualPosition },
        stationary: true,
      });
    }
  }

  // 更新单位与部署位置。
  unit.location = { ...actualPosition };
  const deployment = state.deployments?.entities.find(
    (entity) => entity.id === unitId || entity.formationNodeId === unit.formationNodeId,
  );
  if (deployment) deployment.location = { ...actualPosition };

  let ongoing: R1OngoingTask | undefined;
  if (stopped) {
    taskId = taskId ?? `move:${unitId}:H${window.startHour}`;
    const lastStep = remainingSteps[0];
    const kind =
      lastStep?.kind === "deploy"
        ? "deployment"
        : lastStep?.kind === "construction" || lastStep?.kind === "river-build"
          ? "construction"
          : "movement";
    ongoing = {
      taskId,
      kind,
      side: unitSide,
      unitId,
      unitIds: [unitId],
      settledThroughHour: window.endHour,
      actualPosition: { ...actualPosition },
      remainingSeconds,
      remainingMinutes: remainingSeconds / 60,
      ...(bridgeIdOut ? { bridgeId: bridgeIdOut } : {}),
      endpoint: { ...endpoint },
      payload: {
        continuation: {
          steps: remainingSteps,
          ...(corridor ? { corridor } : {}),
          endpoint: { ...endpoint },
        },
        ...(deploymentOutcome ? { deployment: deploymentOutcome } : {}),
        ...(constructionOutcome ? { construction: constructionOutcome } : {}),
      },
    };
  }

  const movement: GroundMovementRecord = {
    unitId,
    from: fromLocation,
    to: { ...actualPosition },
    startHour: raw.startHour,
    endHour: roundHour(stopped ? deadlineSecond : Math.min(currentSecond, deadlineSecond)),
    ...(arrivalSecond !== undefined ? { arrivalHour: roundHour(arrivalSecond) } : {}),
    status,
    ...(taskId ? { taskId } : {}),
    ...(bridgeIdOut ? { bridgeId: bridgeIdOut } : {}),
    ...(remainingSeconds > 0
      ? { remainingSeconds, remainingMinutes: remainingSeconds / 60 }
      : {}),
    actualPosition: { ...actualPosition },
    actualRoute,
    ...(constructionOutcome ? { construction: constructionOutcome } : {}),
    ...(deploymentOutcome ? { deployment: deploymentOutcome } : {}),
  };

  return {
    movement,
    side: unitSide,
    unitId,
    ...(corridor ? { corridor } : {}),
    ...(ongoing ? { ongoing } : {}),
    trajectory: {
      unitId,
      side: unitSide,
      ...(corridor ? { corridor } : {}),
      segments: orderedTraj,
    },
  };
}

export function isLegacyMovement(input: MovementInput): boolean {
  const raw = input as MovementInput & R1MovementExtension;
  return (
    raw.route === undefined &&
    raw.points === undefined &&
    raw.steps === undefined &&
    raw.baseSpeedKmPerHour === undefined &&
    raw.terrain === undefined &&
    raw.modifiers === undefined &&
    raw.deploy === undefined &&
    raw.deployment === undefined &&
    raw.construction === undefined &&
    raw.constructionMinutes === undefined &&
    raw.river === undefined &&
    raw.bridge === undefined &&
    raw.startDelayMinutes === undefined &&
    raw.waitMinutes === undefined &&
    raw.gmEstimateMinutes === undefined &&
    raw.corridor === undefined &&
    raw.taskId === undefined &&
    raw.ongoing !== true &&
    raw.alreadyInProgress !== true
  );
}

export function cloneOngoingTask(task: R1OngoingTask): R1OngoingTask {
  return structuredClone(task);
}
