import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { assertShareOverlap } from "./r1-air-window.js";
import { applyReport } from "../intelligence/operations.js";
import { assessEngagementIntelligence } from "../intelligence/assessment.js";
import { IntelligenceError, type EngagementIntelligenceOutcome, type ReportDraft } from "../intelligence/types.js";
import { applyLoss, validGeoPoint } from "./ground-loss.js";
import { TrialError } from "./errors.js";
import { lossFactor, validateIntensity } from './r1-intensity.js';
import {
  assertDecisionTime,
  assertReconOccupancy,
  isOngoing,
  toTrialIntelError,
  type GroundPhaseConstraints,
} from "./phase-constraints.js";
import { normalizeDicePair, recordDice } from "./r1-draft-store.js";
import { diceModifierFromSum, roundHalfEven, toGameSeconds, validateTimeInterval } from "./r1-time.js";
import {
  currentUnitCombatPower,
  ensureR1UnitProfiles,
  updateR1CombatPower,
} from "./r1-units.js";
import type {
  DicePairInput,
  R1DiceRecord,
  R1EngagementExtension,
  R1LossParameters,
  R1OrderReceipt,
  R1Rules,
  R1UnitState,
} from "./r1-types.js";
import type {
  EngagementInput,
  FrozenAirShare,
  GroundPhaseOutcome,
  RefereeInput,
  TimeWindow,
} from "./types.js";
import { digestOf } from "../storage/digest.js";

export interface R1EngagementOptions {
  resolveDice?: (
    eventId: string,
    purpose: string,
    input?: DicePairInput,
  ) => R1DiceRecord;
  receipts?: Map<string, R1OrderReceipt>;
  beforeEngagement?: (
    state: CampaignState,
    engagement: EngagementInput,
  ) => void;
}

export function closeSupportBonus(
  effectiveSorties: number,
  options: { stepSorties?: number; stepBonus?: number; cap?: number } = {},
): number {
  const stepSorties = options.stepSorties ?? 10;
  const stepBonus = options.stepBonus ?? 0.1;
  const cap = options.cap ?? 0.3;
  if (!Number.isFinite(effectiveSorties) || effectiveSorties <= 0) return 0;
  return Math.min(cap, Math.floor(effectiveSorties / stepSorties) * stepBonus);
}

function copyForce(unit: { personnel: number; equipment: Record<string, number> }): {
  personnel: number;
  equipment: Record<string, number>;
} {
  return { personnel: unit.personnel, equipment: { ...unit.equipment } };
}

function sumModifiers(
  raw: number[] | Record<string, number> | undefined,
  fallback = 1,
): { product: number; values: number[] } {
  let product = fallback;
  const values: number[] = [];
  if (raw === undefined) return { product, values };
  if (Array.isArray(raw)) {
    for (const value of raw) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "损失修正乘数无效");
      }
      product *= value;
      values.push(value);
    }
    return { product, values };
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3B", `损失修正 ${key} 无效`);
    }
    product *= value;
    values.push(value);
  }
  return { product, values };
}

function normalizeExposure(
  raw: R1EngagementExtension["attackerExposure"],
  unit: { personnel: number; equipment: Record<string, number> },
  label: string,
): {
  personnel: number;
  equipment: Record<string, number>;
} {
  if (!raw) {
    return { personnel: unit.personnel, equipment: { ...unit.equipment } };
  }
  const personnel = raw.personnel ?? 0;
  if (!Number.isInteger(personnel) || personnel < 0) {
    throw new TrialError("INVALID_LOSS", "3B", `${label} 暴露人员无效`);
  }
  const equipment: Record<string, number> = {};
  for (const [model, rawCount] of Object.entries(raw.equipment ?? {})) {
    if (!Number.isInteger(rawCount) || rawCount < 0) {
      throw new TrialError("INVALID_LOSS", "3B", `${label} 暴露装备 ${model} 无效`);
    }
    equipment[model] = rawCount;
  }
  return { personnel, equipment };
}

function validateExposure(
  exposure: { personnel: number; equipment: Record<string, number> },
  unit: { personnel: number; equipment: Record<string, number> },
  label: string,
): void {
  if (exposure.personnel > unit.personnel) {
    throw new TrialError(
      "INVALID_LOSS",
      "3B",
      `${label} 人员暴露 ${exposure.personnel} 超过可用余额 ${unit.personnel}`,
      {
        details: {
          reason: "exceeds-available",
          exposed: exposure.personnel,
          available: unit.personnel,
        },
      },
    );
  }
  for (const [model, count] of Object.entries(exposure.equipment)) {
    const available = unit.equipment[model] ?? 0;
    if (count > available) {
      throw new TrialError(
        "INVALID_LOSS",
        "3B",
        `${label} 装备 ${model} 暴露 ${count} 超过可用余额 ${available}`,
        {
          details: {
            reason: "exceeds-available",
            model,
            exposed: count,
            available,
          },
        },
      );
    }
  }
}

function terrainDefenseMultiplier(
  terrain: string | undefined,
  rules: R1Rules,
  defender: boolean,
): number {
  if (!defender || !terrain) return 1;
  const key = terrain.trim().toLowerCase();
  const map: Record<string, string> = {
    urban: "urban",
    城镇: "urban",
    forest: "forest",
    森林: "forest",
    river: "river",
    河流: "river",
    hills: "hills",
    丘陵: "hills",
  };
  const normalized = map[key] ?? key;
  const mod = rules.ground?.terrainDefense?.[normalized];
  return typeof mod === "number" ? 1 + mod : 1;
}

function diceRecordFor(
  state: CampaignState,
  referee: RefereeInput,
  engagement: EngagementInput & R1EngagementExtension,
  window: TimeWindow,
  options: R1EngagementOptions,
  rules: R1Rules,
): { record: R1DiceRecord; modifier: number; appliedTo: string } {
  const segments = Array.isArray(engagement.segments) ? engagement.segments : [];
  const inputDice =
    engagement.dice ??
    (segments[0]?.dice as DicePairInput | undefined) ??
    (referee.dice?.[engagement.id] as DicePairInput | undefined) ??
    (referee.dice?.[`engagement:${engagement.id}`] as DicePairInput | undefined);
  const target =
    ((engagement as Record<string, unknown>).diceTarget as string | undefined) ??
    ((engagement as Record<string, unknown>).diceEffect as string | undefined) ??
    "loss";
  let record: R1DiceRecord;
  if (options.resolveDice) {
    record = options.resolveDice(engagement.id, "engagement-loss", inputDice);
  } else if (inputDice !== undefined) {
    const dice = normalizeDicePair(inputDice);
    const sum = dice[0] + dice[1];
    const openingDigest = digestOf(state);
    record = recordDice({
      campaignId: state.campaignId,
      openingHour: state.hour,
      openingDigest,
      eventId: engagement.id,
      purpose: "engagement-loss",
      key: `${state.campaignId}|H${state.hour}|${openingDigest}|${engagement.id}|engagement-loss`,
      dice,
      source: "input",
    });
    void sum;
  } else if (typeof (engagement as Record<string, unknown>).diceModifier === "number") {
    const modifier = (engagement as Record<string, unknown>).diceModifier as number;
    const sum = modifier === -0.1 ? 2 : modifier === 0.1 ? 12 : modifier === -0.07 ? 4 : modifier === -0.04 ? 5 : modifier === 0.04 ? 9 : modifier === 0.07 ? 10 : 7;
    record = {
      key: `${state.campaignId}|H${state.hour}|${engagement.id}|engagement-loss`,
      campaignId: state.campaignId,
      openingHour: state.hour,
      openingDigest: digestOf(state),
      eventId: engagement.id,
      purpose: "engagement-loss",
      dice: [sum - 1, 1],
      sum,
      modifier,
      source: "input",
    };
  } else {
    throw new TrialError("NEEDS_RULING", "3B", `交战 ${engagement.id} 缺少原骰`, {
      missing: [`engagements.${engagement.id}.dice`],
    });
  }
  return { record, modifier: record.modifier, appliedTo: target };
}

function diceMultiplierFor(
  side: Side,
  dice: { modifier: number; appliedTo: string } | undefined,
): number {
  if (!dice) return 1;
  const target = dice.appliedTo.toLowerCase();
  if (target === "advance" || target === "speed" || target === "推进") return 1;
  if (target === "attacker-loss" || target === "attacker") {
    return side === "red" ? 1 + dice.modifier : 1;
  }
  if (target === "defender-loss" || target === "defender") {
    return side === "blue" ? 1 + dice.modifier : 1;
  }
  if (target === "loss" || target === "both" || target === "") return 1 + dice.modifier;
  return 1 + dice.modifier;
}

function consumeShareForEngagement(
  shareId: string,
  shareIndex: Map<string, FrozenAirShare>,
  engagement: EngagementInput,
  attackerSide: Side,
  defenderSide: Side,
): FrozenAirShare {
  const share = shareIndex.get(shareId);
  if (!share) {
    throw new TrialError("UNKNOWN_SHARE", "3B", `未知空中份额：${shareId}`, { shareId });
  }
  if (share.consumed) {
    throw new TrialError(
      "DUPLICATE_ALLOCATION",
      "3B",
      `空中份额 ${shareId} 已在 ${share.consumedPhase ?? "3B"} 核销`,
      { shareId, conflictPhase: share.consumedPhase ?? "3B" },
    );
  }
  if (share.mission !== "close-support") {
    throw new TrialError(
      "SHARE_MISSION_MISMATCH",
      "3B",
      `空中份额 ${shareId} 任务类型不适用于 3B 近距支援`,
      { shareId },
    );
  }
  if (share.theater !== engagement.theater) {
    throw new TrialError("INVALID_SUPPORT", "3B", "近援份额与战斗战区不符", { shareId });
  }
  if (share.side !== attackerSide && share.side !== defenderSide) {
    throw new TrialError("INVALID_SUPPORT", "3B", "近援份额阵营与参战双方不符", { shareId });
  }
  assertShareOverlap(share, engagement, "3B");
  return share;
}

function engagementPower(
  state: CampaignState, engagement: EngagementInput & R1EngagementExtension,
  side: "attacker" | "defender", rules: R1Rules, referee: RefereeInput,
): ReturnType<typeof currentUnitCombatPower> {
  const key = `${side}Power`;
  const value = engagement[key] ?? engagement[`${side}BasePower`];
  const source = `engagements.${engagement.id}.${key}`;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 &&
      typeof engagement.basis === "string" && engagement.basis.trim()) {
    return { value, overrideSource: source };
  }
  const derived = currentUnitCombatPower(state, engagement[`${side}Unit`], rules, referee);
  if (value !== undefined && value !== derived.value) {
    throw new TrialError("NEEDS_RULING", "3B", "交战战力覆盖缺少有效数值或依据", {
      missing: [`${source}.basis`],
    });
  }
  return derived;
}

function processLossSide(
  working: CampaignState,
  unitId: string,
  side: Side,
  engagement: EngagementInput & R1EngagementExtension,
  segments: Array<{
    segmentId: string;
    startHour: number;
    endHour: number;
    input: import("./r1-types.js").R1EngagementSegmentInput;
  }>,
  dice: { record: R1DiceRecord; modifier: number; appliedTo: string } | undefined,
  rules: R1Rules,
  referee: RefereeInput,
  window: TimeWindow,
  engagementBaseRate: number | undefined,
): {
  totalLoss: { personnel: number; equipment: Record<string, number> };
  lossSegments: Array<Record<string, unknown>>;
  deltas: Array<{ unitId: string; personnel: number; equipment: Record<string, number>; lossId: string }>;
} {
  const extension = engagement;
  const isAttacker = engagement.attackerUnit === unitId;
  const engagementExposureRaw = isAttacker
    ? extension.attackerExposure ?? extension.attackerForce
    : extension.defenderExposure ?? extension.defenderForce;
  const engagementRate = isAttacker
    ? (extension.attackerLossRate ?? engagementBaseRate)
    : (extension.defenderLossRate ?? engagementBaseRate);
  const engagementMods = isAttacker
    ? extension.attackerModifiers
    : extension.defenderModifiers;
  const totalLoss = { personnel: 0, equipment: {} as Record<string, number> };
  const lossSegments: Array<Record<string, unknown>> = [];
  const deltas: Array<{
    unitId: string;
    personnel: number;
    equipment: Record<string, number>;
    lossId: string;
  }> = [];
  const unit = working.units[unitId]!;
  segments.forEach((segment, segmentIndex) => {
    const segmentInput = segment.input;
    const unitState = working.units[unitId]!;
    const exposureRaw = isAttacker
      ? segmentInput.attackerExposure ?? engagementExposureRaw
      : segmentInput.defenderExposure ?? engagementExposureRaw;
    const exposure = normalizeExposure(
      exposureRaw,
      unitState,
      `${engagement.id} ${side} ${segment.segmentId}`,
    );
    if (
      exposureRaw &&
      typeof (exposureRaw as { assumedAvailable?: unknown }).assumedAvailable === "number"
    ) {
      const assumed = (exposureRaw as { assumedAvailable: number }).assumedAvailable;
      const pool = (exposureRaw as { assumedPool?: string }).assumedPool;
      let available: number | undefined;
      if (pool === "personnel" || exposure.personnel > 0) available = unitState.personnel;
      else {
        const models = Object.keys(exposure.equipment);
        if (models.length === 1) available = unitState.equipment[models[0]!] ?? 0;
      }
      if (available !== undefined && available !== assumed) {
        throw new TrialError("STALE_DEPENDENCY", "3B", `交战 ${engagement.id} 依赖的余额已变化`, {
          details: { eventIds: [engagement.id], unitId, expected: assumed, actual: available },
        });
      }
    }
    validateExposure(exposure, unitState, `${engagement.id} ${side} ${segment.segmentId}`);
    const rate =
      (isAttacker
        ? segmentInput.attackerLossRate ?? segmentInput.baseLossRate
        : segmentInput.defenderLossRate ?? segmentInput.baseLossRate) ??
      engagementRate ??
      (extension.noLoss ? 0 : undefined);
    if (rate === undefined) {
      throw new TrialError(
        "NEEDS_RULING",
        "3B",
        `交战 ${engagement.id} 缺少 ${side} 基础损失率`,
        { missing: [`engagements.${engagement.id}.${side}.baseLossRate`] },
      );
    }
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
      throw new TrialError("INVALID_LOSS", "3B", "基础损失率无效");
    }
    const segmentMods = isAttacker
      ? segmentInput.attackerModifiers
      : segmentInput.defenderModifiers;
    const modProductBase = sumModifiers(engagementMods);
    const modProductSegment = sumModifiers(segmentMods);
    const modProduct = modProductBase.product * modProductSegment.product;
    const diceMult = diceMultiplierFor(side, dice);
    const {factor,intensity}=lossFactor(engagement,segmentInput,engagementMods,segmentMods,rate,modProduct,diceMult,exposure.personnel);
    const personnelRaw = exposure.personnel * factor;
    const personnelLoss = roundHalfEven(personnelRaw);
    if (personnelLoss > exposure.personnel) {
      throw new TrialError("INVALID_LOSS", "3B", "计算损失超过暴露人员");
    }
    const equipmentLoss: Record<string, number> = {};
    const rawLoss: Record<string, unknown> = { personnel: personnelRaw };
    const rawEq: Record<string, number> = {};
    for (const [model, count] of Object.entries(exposure.equipment)) {
      const raw = count * factor;
      rawEq[model] = raw;
      const final = roundHalfEven(raw);
      if (final > count) {
        throw new TrialError("INVALID_LOSS", "3B", `计算损失超过暴露装备 ${model}`);
      }
      if (final > 0) equipmentLoss[model] = final;
    }
    rawLoss.equipment = rawEq;
    const lossId = `r1:${working.campaignId}:H${window.startHour}:${engagement.id}:${unitId}:${side}:${segmentIndex + 1}`;
    let delta = { personnel: 0, equipment: {} as Record<string, number> };
    if (personnelLoss > 0 || Object.keys(equipmentLoss).length > 0) {
      try {
        delta = applyLoss(
          unitId,
          { personnel: personnelLoss, equipment: equipmentLoss },
          working,
          lossId,
          segment.endHour,
        );
      } catch (error) {
        if (error instanceof TrialError) throw error;
        throw error;
      }
      deltas.push({ unitId, ...delta, lossId });
    }
    totalLoss.personnel += delta.personnel;
    for (const [model, count] of Object.entries(delta.equipment)) {
      totalLoss.equipment[model] = (totalLoss.equipment[model] ?? 0) + count;
    }
    lossSegments.push({
      engagementId: engagement.id,
      side,
      unitId,
      segmentId: segment.segmentId,
      startHour: segment.startHour,
      endHour: segment.endHour,
      exposure,
      baseRate: rate,
      ...(intensity ? {intensity} : {}),
      modifiers: {
        engagement: engagementMods ?? null,
        segment: segmentMods ?? null,
        product: modProduct,
      },
      dice: dice
        ? {
            dice: [...dice.record.dice],
            modifier: dice.modifier,
            appliedTo: dice.appliedTo,
            multiplier: diceMult,
          }
        : null,
      rawLoss,
      loss: { personnel: delta.personnel, equipment: { ...delta.equipment } },
      approvedLoss: { personnel: personnelLoss, equipment: { ...equipmentLoss } },
      lossId,
      zeroLoss: delta.personnel === 0 && Object.keys(delta.equipment).length === 0,
      basis:
        (segmentInput as { basis?: string }).basis ??
        extension.basis ??
        undefined,
    });
  });
  void unit;
  void rules;
  void referee;
  return { totalLoss, lossSegments, deltas };
}

export function runR1Engagements(
  candidate: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  shareIndex: Map<string, FrozenAirShare>,
  constraints: GroundPhaseConstraints,
  rules: R1Rules,
  options: R1EngagementOptions = {},
): {
  engagements: GroundPhaseOutcome["engagements"];
  consumedShareIds: string[];
  losses: GroundPhaseOutcome["losses"];
  reportsApplied: string[];
  receipts: Map<string, R1OrderReceipt>;
} {
  const working = structuredClone(candidate);
  ensureR1UnitProfiles(working, rules, referee);
  const rawEngagements = (referee.ground?.engagements ?? []) as Array<
    EngagementInput & R1EngagementExtension
  >;
  if (!Array.isArray(rawEngagements)) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3B", "3B 交战列表无效");
  }
  const shareSnapshot = [...shareIndex.values()].map((share) => ({
    share,
    consumed: share.consumed,
    consumedPhase: share.consumedPhase,
  }));
  const receipts = options.receipts ?? new Map<string, R1OrderReceipt>();
  const receiptSnapshot = new Map(
    [...receipts.entries()].map(([key, value]) => [key, structuredClone(value)]),
  );
  try {
    const seenIds = new Set<string>();
    const sorted = [...rawEngagements].sort(
      (a, b) => a.startHour - b.startHour || a.id.localeCompare(b.id),
    );
    const busyUntil = new Map<string, number>();
    const engagementsOut: GroundPhaseOutcome["engagements"] = [];
    const consumedShareIds: string[] = [];
    const lossesMap = new Map<string, { personnel: number; equipment: Record<string, number> }>();
    const reportsApplied: string[] = [];

    for (const engagement of sorted) {
      if (!engagement.id || seenIds.has(engagement.id)) {
        throw new TrialError("DUPLICATE_ENGAGEMENT", "3B", "交战编号重复或缺失");
      }
      seenIds.add(engagement.id);
      validateIntensity(engagement);
      if (engagement.theater !== "fulda" && engagement.theater !== "northag" && engagement.theater !== "south") {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战战区无效");
      }
      const interval = validateTimeInterval(
        engagement.startHour,
        engagement.endHour,
        window,
        "3B",
      );
      if (!engagement.attackerUnit || !engagement.defenderUnit ||
          !working.units[engagement.attackerUnit] || !working.units[engagement.defenderUnit]) {
        throw new TrialError("UNKNOWN_UNIT", "3B", "交战引用未知单位");
      }
      assertDecisionTime(
        engagement.startHour,
        isOngoing(engagement),
        constraints,
        "3B",
      );
      assertReconOccupancy(
        working,
        [engagement.attackerUnit, engagement.defenderUnit],
        engagement.startHour,
        engagement.endHour,
        constraints,
      );
      options.beforeEngagement?.(working, engagement);
      const attacker = working.units[engagement.attackerUnit]!;
      const defender = working.units[engagement.defenderUnit]!;
      if (attacker.side === defender.side || interval.startSecond >= interval.endSecond) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战须由对立双方在有效时间段内进行");
      }
      const site = engagement.site;
      if (
        site !== undefined &&
        (!validGeoPoint(site) || typeof site.name !== "string" || !site.name.trim() || site.name.length > 64)
      ) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战地点无效");
      }
      for (const unitId of [engagement.attackerUnit, engagement.defenderUnit]) {
        const prevEnd = busyUntil.get(unitId) ?? Number.NEGATIVE_INFINITY;
        if (prevEnd > interval.startSecond) {
          throw new TrialError("INVALID_REFEREE_INPUT", "3B", "参战单位时段重叠", {
            details: { reason: "participation-overlap", unitId, engagementId: engagement.id },
          });
        }
      }
      if (attacker.personnel <= 0) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "无人员或未到场者不能投入交战", {
          details: { unitId: attacker.id, reason: "no-personnel" },
        });
      }
      const before = new Map<string, { personnel: number; equipment: Record<string, number> }>([
        [attacker.id, copyForce(attacker)],
        [defender.id, copyForce(defender)],
      ]);

      const segmentsRaw = Array.isArray(engagement.segments) ? engagement.segments : [];
      const segments: Array<{
        segmentId: string;
        startHour: number;
        endHour: number;
        input: import("./r1-types.js").R1EngagementSegmentInput;
      }> = [];
      if (segmentsRaw.length > 0) {
        const sortedSegments = [...segmentsRaw].sort((a, b) => a.startHour - b.startHour);
        let previousEnd = -Infinity;
        sortedSegments.forEach((segment, index) => {
          const segmentInterval = validateTimeInterval(
            segment.startHour,
            segment.endHour,
            { startHour: engagement.startHour, endHour: engagement.endHour },
            "3B",
          );
          if (segmentInterval.startSecond < toGameSeconds(engagement.startHour) || segmentInterval.endSecond > toGameSeconds(engagement.endHour)) {
            throw new TrialError("INVALID_LOSS", "3B", "分段时段超出交战窗口");
          }
          if (toGameSeconds(segment.startHour) < previousEnd) {
            throw new TrialError("INVALID_LOSS", "3B", "交战分段时段重叠", {
              details: { reason: "segment-overlap", engagementId: engagement.id },
            });
          }
          previousEnd = segmentInterval.endSecond;
          segments.push({
            segmentId: segment.segmentId ?? `${engagement.id}:seg-${index + 1}`,
            startHour: segment.startHour,
            endHour: segment.endHour,
            input: segment,
          });
        });
      } else {
        segments.push({
          segmentId: `${engagement.id}:whole`,
          startHour: engagement.startHour,
          endHour: engagement.endHour,
          input: {
            startHour: engagement.startHour,
            endHour: engagement.endHour,
            ...(engagement.attackerExposure ? { attackerExposure: engagement.attackerExposure } : {}),
            ...(engagement.defenderExposure ? { defenderExposure: engagement.defenderExposure } : {}),
            ...(engagement.attackerLossRate !== undefined ? { attackerLossRate: engagement.attackerLossRate } : {}),
            ...(engagement.defenderLossRate !== undefined ? { defenderLossRate: engagement.defenderLossRate } : {}),
            ...(engagement.baseLossRate !== undefined ? { baseLossRate: engagement.baseLossRate } : {}),
          },
        });
      }

      // 近援份额核验与消费（先校验，成功后再标记）。
      const shareIdList = [
        ...(engagement.shareIds ?? []),
        ...(engagement.supportShareIds ?? []),
      ];
      const supportEntries: Array<{
        shareId: string;
        side: Side;
        effectiveSorties: number;
        bonus: number;
      }> = [];
      const supportBonusBySide: Record<Side, number> = { red: 0, blue: 0 };
      for (const shareId of shareIdList) {
        const share = consumeShareForEngagement(
          shareId,
          shareIndex,
          engagement,
          attacker.side,
          defender.side,
        );
        const bonus = closeSupportBonus(share.effectiveSorties, {
          stepSorties: rules.air?.closeSupportStepSorties,
          stepBonus: rules.air?.closeSupportStepBonus,
          cap: rules.air?.closeSupportCap,
        });
        supportBonusBySide[share.side] += bonus;
        supportEntries.push({
          shareId,
          side: share.side,
          effectiveSorties: share.effectiveSorties,
          bonus,
        });
      }

      let intelligenceOutcome: EngagementIntelligenceOutcome | undefined;
      if (engagement.intelligence) {
        try {
          intelligenceOutcome = assessEngagementIntelligence(working, {
            id: engagement.id,
            startHour: engagement.startHour,
            attackerUnit: engagement.attackerUnit,
            defenderUnit: engagement.defenderUnit,
            intelligence: engagement.intelligence,
          });
        } catch (error) {
          if (error instanceof IntelligenceError) throw toTrialIntelError(error);
          throw error;
        }
      }

      // 战力计算（在扣损前，使用当前基础战力 × 士气/修正 × 地形防御）。
      const terrain = engagement.terrain ?? engagement.terrainType;
      const attackerReading = engagementPower(working, engagement, "attacker", rules, referee);
      const defenderReading = engagementPower(working, engagement, "defender", rules, referee);
      const attackerBase = attackerReading.value;
      const defenderBase = defenderReading.value;
      const attackerMods = sumModifiers(
        engagement.attackerMultipliers ?? engagement.attackerPowerMultipliers,
      );
      const defenderMods = sumModifiers(
        engagement.defenderMultipliers ?? engagement.defenderPowerMultipliers,
      );
      const bonus = working.groundPowerBonusPct;
      for (const [side, mods] of [[attacker.side, attackerMods], [defender.side, defenderMods]] as const) {
        const percent = bonus?.[side] ?? 0;
        if (percent === 0) continue;
        const factor = 1 + percent / 100;
        mods.product *= factor;
        mods.values.push(factor);
      }
      const defenderTerrain = terrainDefenseMultiplier(terrain, rules, true);
      const attackerPower = attackerBase * attackerMods.product;
      const defenderPower = defenderBase * defenderMods.product * defenderTerrain;
      const baseRatio = defenderPower > 0 ? attackerPower / defenderPower : undefined;
      const ratio =
        baseRatio !== undefined
          ? baseRatio + supportBonusBySide[attacker.side] - supportBonusBySide[defender.side]
          : undefined;

      const hasRateParams =
        engagement.baseLossRate !== undefined ||
        engagement.attackerLossRate !== undefined ||
        engagement.defenderLossRate !== undefined ||
        engagement.segments !== undefined ||
        engagement.noLoss === true;
      const explicitMode =
        !hasRateParams &&
        (engagement.attackerLoss !== undefined || engagement.defenderLoss !== undefined);

      let dice: { record: R1DiceRecord; modifier: number; appliedTo: string } | undefined;
      if (!explicitMode && engagement.noLoss !== true) {
        dice = diceRecordFor(working, referee, engagement, window, options, rules);
      }

      const attackerLossData = explicitMode
        ? {
            totalLoss: { ...(engagement.attackerLoss ?? { personnel: 0, equipment: {} }) },
            lossSegments: [] as Array<Record<string, unknown>>,
            deltas: [] as Array<{ unitId: string; personnel: number; equipment: Record<string, number>; lossId: string }>,
          }
        : processLossSide(
            working,
            engagement.attackerUnit,
            attacker.side,
            engagement,
            segments,
            dice,
            rules,
            referee,
            window,
            engagement.baseLossRate,
          );
      const defenderLossData = explicitMode
        ? {
            totalLoss: { ...(engagement.defenderLoss ?? { personnel: 0, equipment: {} }) },
            lossSegments: [] as Array<Record<string, unknown>>,
            deltas: [] as Array<{ unitId: string; personnel: number; equipment: Record<string, number>; lossId: string }>,
          }
        : processLossSide(
            working,
            engagement.defenderUnit,
            defender.side,
            engagement,
            segments,
            dice,
            rules,
            referee,
            window,
            engagement.baseLossRate,
          );
      if (explicitMode) {
        const applyExplicit = (
          unitId: string,
          side: Side,
          loss: { personnel?: number; equipment?: Record<string, number> } | undefined,
        ): { personnel: number; equipment: Record<string, number> } => {
          if (!loss) return { personnel: 0, equipment: {} };
          const lossId = `r1:${working.campaignId}:H${window.startHour}:${engagement.id}:${unitId}:${side}:explicit`;
          return applyLoss(
            unitId,
            { personnel: loss.personnel ?? 0, equipment: loss.equipment ?? {} },
            working,
            lossId,
            engagement.endHour,
          );
        };
        const attackerDelta = applyExplicit(engagement.attackerUnit, attacker.side, engagement.attackerLoss);
        const defenderDelta = applyExplicit(engagement.defenderUnit, defender.side, engagement.defenderLoss);
        attackerLossData.totalLoss = attackerDelta;
        defenderLossData.totalLoss = defenderDelta;
        (attackerLossData.deltas as typeof attackerLossData.deltas).push({ unitId: attacker.id, ...attackerDelta, lossId: "explicit" });
        (defenderLossData.deltas as typeof defenderLossData.deltas).push({ unitId: defender.id, ...defenderDelta, lossId: "explicit" });
      }

      // 更新累计加权战力（普通完整母版）。
      try {
        updateR1CombatPower(working, attacker.id, rules, referee);
        updateR1CombatPower(working, defender.id, rules, referee);
      } catch (error) {
        if (error instanceof TrialError) throw error;
        throw error;
      }

      for (const data of [attackerLossData, defenderLossData]) {
        for (const delta of data.deltas) {
          const existing = lossesMap.get(delta.unitId) ?? { personnel: 0, equipment: {} };
          existing.personnel += delta.personnel;
          for (const [model, count] of Object.entries(delta.equipment)) {
            existing.equipment[model] = (existing.equipment[model] ?? 0) + count;
          }
          lossesMap.set(delta.unitId, existing);
        }
      }
      // 原子提交份额消费标记。
      for (const shareId of shareIdList) {
        const share = shareIndex.get(shareId)!;
        share.consumed = true;
        share.consumedPhase = "3B";
        share.status = "executed";
        share.executedSorties = share.effectiveSorties;
        share.releasedSorties = 0;
        consumedShareIds.push(shareId);
      }
      busyUntil.set(attacker.id, interval.endSecond);
      busyUntil.set(defender.id, interval.endSecond);

      const beforeAttacker = before.get(attacker.id)!;
      const beforeDefender = before.get(defender.id)!;
      const engagementOut: GroundPhaseOutcome["engagements"][number] = {
        ...(site ? { site: { name: site.name, lat: site.lat, lon: site.lon } } : {}),
        combatants: [
          {
            unitId: attacker.id,
            side: attacker.side,
            before: beforeAttacker,
            loss: {
              personnel: attackerLossData.totalLoss.personnel ?? 0,
              equipment: { ...(attackerLossData.totalLoss.equipment ?? {}) },
            },
          },
          {
            unitId: defender.id,
            side: defender.side,
            before: beforeDefender,
            loss: {
              personnel: defenderLossData.totalLoss.personnel ?? 0,
              equipment: { ...(defenderLossData.totalLoss.equipment ?? {}) },
            },
          },
        ],
        id: engagement.id,
        theater: engagement.theater,
        attackerUnit: engagement.attackerUnit,
        defenderUnit: engagement.defenderUnit,
        shareIds: [...shareIdList],
        startHour: engagement.startHour,
        endHour: engagement.endHour,
        ...(intelligenceOutcome ? { intelligence: intelligenceOutcome } : {}),
        attackerPower,
        defenderPower,
        ...(baseRatio !== undefined ? { baseRatio } : {}),
        ...(ratio !== undefined ? { ratio } : {}),
        ...(dice ? { dice: dice.record } : {}),
        support: supportEntries,
        supportBonus: supportBonusBySide,
        lossSegments: [...attackerLossData.lossSegments, ...defenderLossData.lossSegments],
        ...(engagement.outcome !== undefined ? { outcome: engagement.outcome } : {}),
        ...(engagement.result !== undefined ? { result: engagement.result } : {}),
        ...(engagement.control !== undefined ? { control: engagement.control } : {}),
        ...(engagement.locationsHeld !== undefined ? { locationsHeld: engagement.locationsHeld } : {}),
        ...(terrain !== undefined ? { terrain } : {}),
        power: {
          attacker: {
            base: attackerBase,
            effective: attackerPower,
            multipliers: attackerMods.values,
            ...(attackerReading.overrideSource ? { overrideSource: attackerReading.overrideSource } : {}),
          },
          defender: {
            base: defenderBase,
            effective: defenderPower,
            multipliers: [...defenderMods.values, defenderTerrain],
            ...(defenderReading.overrideSource ? { overrideSource: defenderReading.overrideSource } : {}),
          },
        },
      };
      engagementsOut.push(engagementOut);

      if (engagement.actionId) {
        const receipt = receipts.get(engagement.actionId);
        if (receipt) {
          const eventId = `engagement:${engagement.id}`;
          if (!receipt.eventIds.includes(eventId)) receipt.eventIds.push(eventId);
          const outcomeText = `${engagement.outcome ?? engagement.result ?? ""}`.toLowerCase();
          receipt.status = outcomeText.includes("partial")
            ? "partial"
            : outcomeText.includes("not-executed") || outcomeText.includes("cancelled")
              ? "not-executed"
              : "executed";
          if (receipt.status === "not-executed") receipt.reason = engagement.basis ?? "engagement-not-executed";
        }
      }

      for (const rawDraft of (engagement.reports ?? []) as unknown as ReportDraft[]) {
        try {
          const report = applyReport(working, rawDraft, rawDraft.source ?? {
            type: "battle",
            phase: "3B",
            engagementId: engagement.id,
          });
          reportsApplied.push(report.id);
        } catch (error) {
          if (error instanceof IntelligenceError) {
            throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战战果报告无效");
          }
          throw error;
        }
      }
    }

    Object.assign(candidate, working);
    candidate.r1 = working.r1;
    return {
      engagements: engagementsOut,
      consumedShareIds,
      losses: [...lossesMap.entries()].map(([unitId, loss]) => ({
        unitId,
        personnel: loss.personnel,
        equipment: { ...loss.equipment },
      })),
      reportsApplied,
      receipts,
    };
  } catch (error) {
    for (const item of shareSnapshot) {
      item.share.consumed = item.consumed;
      item.share.consumedPhase = item.consumedPhase;
    }
    for (const [key, value] of receiptSnapshot) receipts.set(key, value);
    throw error;
  }
}
