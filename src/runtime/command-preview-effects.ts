import type { CampaignState } from "../model/campaign.js";
import { seatSide, type GeoPoint, type SeatId, type Side } from "../model/types.js";
import { assessGroundContact, haversineKm } from "../intelligence/contact.js";
import { freezeOpeningCoefficients } from "../simulation/facilities.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";
import type {
  CommandPreviewAirTask,
  CommandPreviewContactArea,
  CommandPreviewError,
  CommandPreviewUnitPosition,
  CommandPreviewWarning,
} from "./command-intent-types.js";

const THEATERS = new Set(["fulda", "northag", "south"]);
const MISSIONS = new Set(["cap", "close-support", "independent-strike"]);

export interface AirPreviewOutcome {
  airTasks: CommandPreviewAirTask[];
  warnings: CommandPreviewWarning[];
  errors: CommandPreviewError[];
  missing: string[];
}

export function buildAirPreview(input: {
  state: CampaignState;
  round: RoundWorkFile;
  seat: SeatId;
  candidate: Record<string, unknown>;
  stage: IntakeStage;
  intentId?: string;
  intentVersion?: number;
  actionId?: string;
}): AirPreviewOutcome {
  const { state, round, seat, candidate, stage } = input;
  const side: Side = seatSide(seat);
  const refs = {
    ...(input.intentId ? { intentId: input.intentId } : {}),
    ...(input.intentVersion !== undefined ? { intentVersion: input.intentVersion } : {}),
    ...(input.actionId ? { actionId: input.actionId } : {}),
  };
  const warnings: CommandPreviewWarning[] = [];
  const errors: CommandPreviewError[] = [];
  const missing: string[] = [];
  const tasks: CommandPreviewAirTask[] = [];
  let raw: unknown;
  if (stage === "orders") {
    raw = candidate.airOrders;
  } else if (Array.isArray(candidate.airOrders)) {
    raw = candidate.airOrders;
  } else if (candidate.force && typeof candidate.force === "object") {
    raw = (candidate.force as { air?: unknown }).air;
  }
  if (raw === undefined) return { airTasks: tasks, warnings, errors, missing };
  if (!Array.isArray(raw)) {
    errors.push({
      code: stage === "orders" ? "INVALID_ORDER" : "INVALID_AIR_COMMITMENT",
      message: "航空任务必须为数组",
      ...refs,
    });
    missing.push("AIR_ORDER_FORMAT");
    return { airTasks: tasks, warnings, errors, missing };
  }
  const coefficients = freezeOpeningCoefficients(state.airbases);
  const shareIds = new Set<string>();
  const availableRaw =
    round.reconConfig?.availableSorties?.[side] ??
    (state.r1?.airCards?.cards
      ? state.r1.airCards.cards
          .filter((card) => card.side === side)
          .reduce((sum, card) => {
            const rawCapacity = (card as Record<string, unknown>).capacity;
            const capacity = typeof rawCapacity === "number" ? rawCapacity : card.maxSorties;
            return sum + Math.max(0, Number.isFinite(capacity) ? capacity : 0);
          }, 0)
      : undefined);
  const available = typeof availableRaw === "number" && Number.isFinite(availableRaw)
    ? availableRaw
    : undefined;
  let allocatedEffective = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push({
        code: stage === "orders" ? "INVALID_ORDER" : "INVALID_AIR_COMMITMENT",
        message: "航空任务条目格式无效",
        ...refs,
      });
      missing.push("AIR_ORDER_FORMAT");
      continue;
    }
    const air = item as Record<string, unknown>;
    const shareId = typeof air.shareId === "string" ? air.shareId.trim() : "";
    const baseId = typeof air.baseId === "string" ? air.baseId.trim() : "";
    const itemMissing: string[] = [];
    const itemErrors: CommandPreviewError[] = [];
    if (!shareId) {
      itemErrors.push({
        code: stage === "orders" ? "INVALID_ORDER" : "INVALID_AIR_COMMITMENT",
        message: "航空任务缺少份额编号",
        ...refs,
      });
      itemMissing.push("AIR_SHARE_ID");
    } else if (shareIds.has(shareId)) {
      itemErrors.push({
        code: "DUPLICATE_SHARE_ID",
        message: "同一候选内航空份额编号重复",
        shareId,
        ...refs,
      });
      itemMissing.push("DUPLICATE_SHARE_ID");
    } else {
      shareIds.add(shareId);
    }
    const base = baseId ? state.airbases[baseId] : undefined;
    if (!baseId || !base) {
      itemErrors.push({
        code: baseId ? "UNKNOWN_AIRBASE" : (stage === "orders" ? "INVALID_ORDER" : "INVALID_AIR_COMMITMENT"),
        message: baseId ? "航空任务引用未知机场" : "航空任务缺少机场编号",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push(baseId ? "UNKNOWN_AIRBASE" : "AIR_BASE_REQUIRED");
    } else if (base.side !== side) {
      itemErrors.push({
        code: stage === "orders" ? "ORDER_UNAUTHORIZED" : "INVALID_AIR_COMMITMENT",
        message: "航空任务必须使用本方机场",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push("AIRBASE_SIDE_MISMATCH");
    }
    if (typeof air.side === "string" && air.side !== side) {
      itemErrors.push({
        code: "INVALID_AIR_COMMITMENT",
        message: "航空任务阵营与席位不一致",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push("AIR_SIDE_MISMATCH");
    }
    const sorties = typeof air.sorties === "number" && Number.isInteger(air.sorties) && air.sorties > 0
      ? air.sorties
      : 0;
    if (sorties <= 0) {
      itemErrors.push({
        code: stage === "orders" ? "INVALID_ORDER" : "INVALID_AIR_COMMITMENT",
        message: "航空任务架次必须为正整数",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push("AIR_SORTIES");
    }
    const missionRaw = typeof air.mission === "string" ? air.mission.trim() : "";
    let mission: string;
    if (stage === "orders") {
      if (!MISSIONS.has(missionRaw)) {
        itemErrors.push({
          code: "INVALID_ORDER",
          message: "航空任务类型无效",
          ...(shareId ? { shareId } : {}),
          ...refs,
        });
        itemMissing.push("AIR_MISSION");
      }
      mission = missionRaw || "unknown";
    } else {
      mission = missionRaw || (typeof candidate.method === "string" ? candidate.method : "recon");
    }
    const rawTheater = typeof air.theater === "string" ? air.theater.trim() : "";
    const baseTheater =
      base && typeof base.theater === "string" && THEATERS.has(base.theater)
        ? base.theater
        : undefined;
    let theater: string;
    if (rawTheater && THEATERS.has(rawTheater)) {
      theater = rawTheater;
      if (baseTheater && baseTheater !== rawTheater) {
        itemErrors.push({
          code: "AIR_THEATER_MISMATCH",
          message: "航空任务战区与机场真实战区不一致",
          ...(shareId ? { shareId } : {}),
          ...refs,
        });
        itemMissing.push("AIR_THEATER_MISMATCH");
      }
    } else if (baseTheater) {
      theater = baseTheater;
    } else {
      itemErrors.push({
        code: "AIR_THEATER_REQUIRED",
        message: "航空任务缺少有效战区且机场未声明战区，不默认富尔达",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push("AIR_THEATER_REQUIRED");
      theater = "unknown";
    }
    const coefficient = base ? coefficients[base.id] ?? 0 : 0;
    const effectiveSorties = base && sorties > 0 ? Math.floor(sorties * coefficient) : 0;
    if (base && sorties > 0 && effectiveSorties <= 0) {
      itemErrors.push({
        code: "AIR_BASE_UNAVAILABLE",
        message: "机场当前无有效出动能力",
        ...(shareId ? { shareId } : {}),
        ...refs,
      });
      itemMissing.push("AIR_BASE_UNAVAILABLE");
    }
    allocatedEffective += effectiveSorties;
    const taskMissing = [...new Set(itemMissing)];
    tasks.push({
      shareId: shareId || `invalid-share-${tasks.length + 1}`,
      baseId: baseId || "unknown-base",
      ...(base?.name ? { baseName: base.name } : {}),
      baseLocation: base?.location ? { ...base.location } : null,
      theater,
      mission,
      sorties,
      side,
      status: itemErrors.length > 0 ? "pending_ruling" : "projected",
      effectiveSorties,
      ...refs,
      ...(taskMissing.length > 0 ? { missing: taskMissing } : {}),
    });
    if (itemErrors.length > 0) {
      errors.push(...itemErrors);
      warnings.push({
        code: itemErrors[0]!.code,
        message: itemErrors[0]!.message,
        ...(shareId ? { shareId } : {}),
        blocking: true,
        ...refs,
      });
      missing.push(...taskMissing, ...itemErrors.map((item) => item.code));
    }
  }
  if (available !== undefined && allocatedEffective > available) {
    errors.push({
      code: "SORTIE_CAPACITY_EXCEEDED",
      message: "航空任务合计有效架次超过可用资源",
      resource: side,
      available,
      required: allocatedEffective,
      ...refs,
    } as CommandPreviewError);
    warnings.push({
      code: "SORTIE_CAPACITY_EXCEEDED",
      message: `航空任务合计有效架次 ${allocatedEffective} 超过可用 ${available}`,
      blocking: true,
      ...refs,
    });
    missing.push("SORTIE_CAPACITY_EXCEEDED");
  }
  return { airTasks: tasks, warnings, errors, missing: [...new Set(missing)] };
}

export function airTasksFrom(
  state: CampaignState,
  seat: SeatId,
  candidate: Record<string, unknown>,
): CommandPreviewAirTask[] {
  const side: Side = seatSide(seat);
  const raw = Array.isArray(candidate.airOrders)
    ? candidate.airOrders
    : candidate.force &&
        typeof candidate.force === "object" &&
        Array.isArray((candidate.force as { air?: unknown }).air)
      ? ((candidate.force as { air: unknown[] }).air)
      : [];
  const tasks: CommandPreviewAirTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const air = item as Record<string, unknown>;
    if (typeof air.shareId !== "string" || typeof air.baseId !== "string") continue;
    const base = state.airbases[air.baseId];
    tasks.push({
      shareId: air.shareId,
      baseId: air.baseId,
      ...(base?.name ? { baseName: base.name } : {}),
      baseLocation: base?.location ? { ...base.location } : null,
      theater: typeof air.theater === "string" ? air.theater : "unknown",
      mission: typeof air.mission === "string" ? air.mission : typeof candidate.method === "string" ? candidate.method : "task",
      sorties: typeof air.sorties === "number" ? air.sorties : 0,
      side: typeof air.side === "string" ? (air.side as Side) : side,
      status: "projected",
    });
  }
  return tasks;
}

export function contactAreasFor(
  state: CampaignState,
  positions: CommandPreviewUnitPosition[],
  atHour: number,
  warnings: CommandPreviewWarning[],
  estimates?: readonly import("./command-preview-perspective.js").ContactEstimate[],
): CommandPreviewContactArea[] {
  if (positions.length === 0) return [];
  const areas: CommandPreviewContactArea[] = [];
  const seen = new Set<string>();
  const targets = estimates ?? Object.values(state.units).filter(unit => unit.personnel > 0);
  for (const own of positions) {
    const ownSide = own.side;
    for (const enemy of targets) {
      if (enemy.side === ownSide) continue;
      const assessment = assessGroundContact(
        { location: own.after },
        { location: enemy.location },
      );
      if (!assessment.contact) continue;
      const redUnitId = ownSide === "red" ? own.unitId : enemy.id;
      const blueUnitId = ownSide === "blue" ? own.unitId : enemy.id;
      const key = `${redUnitId}|${blueUnitId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const redPos = ownSide === "red" ? own.after : enemy.location;
      const bluePos = ownSide === "blue" ? own.after : enemy.location;
      const site = {
        lon: (redPos.lon + bluePos.lon) / 2,
        lat: (redPos.lat + bluePos.lat) / 2,
      };
      const distanceKm = Math.round(haversineKm(redPos, bluePos) * 1000) / 1000;
      areas.push({
        id: `contact-${redUnitId}-${blueUnitId}`,
        redUnitId,
        blueUnitId,
        site,
        distanceKm,
        thresholdKm: assessment.thresholdKm,
        sameCorridor: assessment.conditions.sameCorridor,
        atHour,
        status: "candidate",
      });
      warnings.push({
        code: "POSSIBLE_CONTACT",
        message: estimates
          ? `预演位置接近情报估计点（${distanceKm} km），实际位置和接触未确定`
          : `预演位置进入接触阈值（${distanceKm} km），实际接触与战果待裁判`,
        unitId: own.unitId,
        blocking: false,
        ...(own.actionId ? { actionId: own.actionId } : {}),
        ...(own.intentId ? { intentId: own.intentId } : {}),
        ...(own.intentVersion !== undefined ? { intentVersion: own.intentVersion } : {}),
      });
    }
  }
  return areas.sort((a, b) => a.id.localeCompare(b.id));
}
