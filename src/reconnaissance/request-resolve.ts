import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { queryIntelligence } from "../intelligence/query.js";
import {
  validateAreaWithinBounds,
  validateReconArea,
} from "./geometry.js";
import {
  validateAirCommitments,
  validateForceUnits,
} from "./resources.js";
import {
  ReconError,
  type ReconArea,
  type ReconConstraintsInput,
  type ReconForceInput,
  type ReconIntelligenceReference,
  type ReconMethod,
  type ReconPlace,
  type ReconRequestCandidate,
  type ReconRequestInput,
  type ReconRules,
  type ResolvedConstraints,
  type ResolvedForce,
} from "./types.js";

export const RECON_METHODS: readonly ReconMethod[] = [
  "point-observation",
  "ground-recon",
  "air-recon",
  "electronic-recon",
  "battle-damage",
  "encounter",
];

export function resolveReconRules(rules?: ReconRules): ReconRules {
  return {
    enabled: true,
    allowedMethods: [...RECON_METHODS],
    defaultSpeedKmPerHour: 40,
    returnRequiredByDefault: true,
    coverageSampleResolution: 14,
    ...(rules ?? {}),
  };
}

function resolveTextPlace(text: string, rules: ReconRules): { area: ReconArea; label: string } {
  const needle = text.trim().toLowerCase();
  if (!needle) throw new ReconError("CLARIFICATION_REQUIRED", "地点文字为空，需要澄清");
  const matches: Array<{ place: ReconPlace; score: number }> = [];
  for (const place of rules.places ?? []) {
    const names = [place.name, ...(place.aliases ?? [])].map((name) => name.trim().toLowerCase());
    if (names.includes(needle)) {
      matches.push({ place, score: 1 });
    } else if (names.some((name) => name.includes(needle) || needle.includes(name))) {
      matches.push({ place, score: 0 });
    }
  }
  const bestScore = Math.max(...matches.map((item) => item.score), -1);
  const best = matches.filter((item) => item.score === bestScore);
  if (best.length === 0) {
    throw new ReconError("UNKNOWN_LOCATION", "无法解析地点，需要 GM/主推澄清");
  }
  if (best.length > 1) {
    throw new ReconError("AMBIGUOUS_LOCATION", "地点存在歧义，需要澄清指定区域");
  }
  const place = best[0]!.place;
  if (place.area) {
    return { area: validateReconArea(place.area, place.name), label: place.name };
  }
  if (place.point) {
    return {
      area: validateReconArea({ kind: "point", point: place.point, label: place.name }, place.name),
      label: place.name,
    };
  }
  throw new ReconError("INVALID_AREA", `地点 ${place.name} 缺少几何定义`);
}

export function resolveAreaFromInput(
  state: CampaignState,
  input: ReconRequestInput,
  seat: SeatId,
  side: Side,
  rules: ReconRules,
): { area: ReconArea; reference?: ReconIntelligenceReference } {
  const areaRequest = input.area;
  if (areaRequest && areaRequest.kind === "intel-ref") {
    const query = queryIntelligence(state, { side, seat, atHour: input.turn });
    const unit = query.units.find((item) => item.id === areaRequest.intelUnitId);
    if (!unit) {
      throw new ReconError("CLARIFICATION_REQUIRED", "引用的情报对该席位不可见");
    }
    let area: ReconArea | undefined;
    if (unit.possibleActivityArea) {
      area = validateReconArea(unit.possibleActivityArea, "引用情报区域");
    } else if (unit.estimatedPosition) {
      area = validateReconArea(
        {
          kind: "circle",
          center: { lon: unit.estimatedPosition.lon, lat: unit.estimatedPosition.lat },
          radiusKm: Math.max(0.1, unit.estimatedPosition.errorRadiusKm),
          label: unit.designation ? `情报 ${unit.designation}` : `情报 ${unit.id}`,
        },
        "引用情报区域",
      );
    }
    if (!area) {
      throw new ReconError("CLARIFICATION_REQUIRED", "引用情报缺少可用位置");
    }
    const reference: ReconIntelligenceReference = {
      intelUnitId: unit.id,
      reportIds: [...unit.sourceReportIds],
      observedAtHour: unit.lastObservedHour,
      resolvedAtHour: input.turn,
      digest: digestOf({
        intelUnitId: unit.id,
        reportIds: unit.sourceReportIds,
        area,
        atHour: input.turn,
      }),
    };
    return { area, reference };
  }
  if (areaRequest) {
    return { area: validateReconArea(areaRequest as ReconArea, "侦察区域") };
  }
  if (input.locationText) {
    const resolved = resolveTextPlace(input.locationText, rules);
    return { area: resolved.area };
  }
  throw new ReconError("CLARIFICATION_REQUIRED", "侦察请求缺少地点或几何区域");
}

export function resolveConstraints(
  input: ReconRequestInput,
  rules: ReconRules,
): ResolvedConstraints {
  const raw = input.constraints ?? {};
  const startHour = raw.startHour ?? input.turn;
  let endHour = raw.endHour;
  if (endHour === undefined) {
    const duration =
      raw.durationMinutes ?? rules.deadlineMinutes ?? 240;
    endHour = startHour + duration / 60;
  }
  if (
    !Number.isFinite(startHour) ||
    !Number.isFinite(endHour) ||
    startHour < input.turn ||
    endHour <= startHour
  ) {
    throw new ReconError("INVALID_TIME_WINDOW", "侦察时间区间无效");
  }
  if (raw.speedKmPerHour !== undefined && (!Number.isFinite(raw.speedKmPerHour) ||
      raw.speedKmPerHour <= 0 || raw.speedKmPerHour > (rules.defaultSpeedKmPerHour ?? 40))) {
    throw new ReconError("INVALID_RECON_REQUEST", "行进速度须在剧本允许的范围内");
  }
  if (endHour > input.turn + 8) {
    throw new ReconError("INVALID_TIME_WINDOW", "侦察任务不能超过当前轮及下一轮");
  }
  const allowCrossRound = raw.allowCrossRound ?? endHour > input.turn + 4;
  if (endHour > input.turn + 4 && !allowCrossRound) {
    throw new ReconError("INVALID_TIME_WINDOW", "跨轮任务需要显式允许");
  }
  return {
    startHour,
    endHour,
    returnRequired:
      raw.returnRequired ?? rules.returnRequiredByDefault ?? true,
    ...(raw.speedKmPerHour !== undefined ? { speedKmPerHour: raw.speedKmPerHour } : {}),
    allowCrossDeadline:
      raw.allowCrossDeadline ?? endHour > input.turn + (rules.deadlineMinutes ?? 240) / 60,
    allowCrossRound,
    ...(raw.note ? { note: raw.note } : {}),
  };
}

export function resolveFeedbackScope(input: ReconRequestInput, seat: SeatId, side: Side): SeatId[] {
  const scope = input.feedbackScope ?? [seat];
  const seen = new Set<SeatId>();
  for (const item of scope) {
    if (!isSeatId(item) || seatSide(item) !== side) {
      throw new ReconError("INVALID_RECON_REQUEST", "反馈范围必须为同阵营指挥席");
    }
    seen.add(item);
  }
  if (seen.size === 0) seen.add(seat);
  return [...seen];
}

export function resolveForce(
  state: CampaignState,
  input: ReconRequestInput,
  seat: SeatId,
  side: Side,
  rules: ReconRules,
): ResolvedForce {
  const raw: ReconForceInput = input.force ?? {};
  const unitIds = [...(raw.unitIds ?? [])];
  const air = [...(raw.air ?? [])];
  if (
    unitIds.length === 0 &&
    air.length === 0 &&
    !raw.capability &&
    !raw.supportFromSeat
  ) {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察请求缺少执行力量或支援申请");
  }
  if (raw.supportFromSeat !== undefined) {
    if (
      !isSeatId(raw.supportFromSeat) ||
      seatSide(raw.supportFromSeat) !== side ||
      raw.supportFromSeat === seat
    ) {
      throw new ReconError("INVALID_RECON_REQUEST", "支援席位必须为同阵营其他指挥席");
    }
  }
  validateForceUnits(state, seat, side, unitIds, raw.supportFromSeat);
  validateAirCommitments(state, side, air);
  return {
    unitIds,
    air,
    ...(raw.supportFromSeat ? { supportFromSeat: raw.supportFromSeat } : {}),
    supportApproved: false,
    ...(raw.capability ? { capability: raw.capability } : {}),
    ...(raw.note ? { note: raw.note } : {}),
  };
}

