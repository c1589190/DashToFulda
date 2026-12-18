import type { CampaignState } from "../model/campaign.js";
import type { MoraleLevel, R1Rules } from "./r1-types.js";
import { TrialError } from "./errors.js";
import { ensureR1UnitProfile, moraleModifier, weightedStrengthTotals } from "./r1-units.js";
import type { RefereeInput } from "./types.js";

export const MORALE_ORDER: readonly MoraleLevel[] = [
  "collapse",
  "very-low",
  "low",
  "medium",
  "high",
  "very-high",
];

export function moraleIndex(level: MoraleLevel): number {
  return MORALE_ORDER.indexOf(level);
}

export function moraleLevelAt(index: number): MoraleLevel {
  return MORALE_ORDER[Math.min(MORALE_ORDER.length - 1, Math.max(0, index))]!;
}

export interface MoraleStepResult {
  previous: MoraleLevel;
  morale: MoraleLevel;
  weightedLossRate: number;
  delta: number;
  thresholdApplied: boolean;
  cap?: MoraleLevel;
  ignoredDelta: boolean;
  powerModifier: number;
}

export function applyMoraleStep(
  current: MoraleLevel,
  weightedLossRate: number,
  delta: number,
  rules: R1Rules,
): MoraleStepResult {
  if (!MORALE_ORDER.includes(current)) {
    throw new TrialError("INVALID_RULING", "summary", "当前士气等级无效");
  }
  if (!Number.isInteger(delta) || delta < -1 || delta > 1) {
    throw new TrialError("INVALID_RULING", "summary", "士气普通变化只能为 -1、0 或 +1");
  }
  if (!Number.isFinite(weightedLossRate) || weightedLossRate < 0) {
    throw new TrialError("INVALID_RULING", "summary", "累计加权损失率无效");
  }
  const rawCaps = rules.morale?.thresholdCaps ?? [
    { strictAbove: 0.5, cap: "collapse" as MoraleLevel },
    { strictAbove: 0.3, cap: "low" as MoraleLevel },
    { strictAbove: 0.15, cap: "medium" as MoraleLevel },
  ];
  const caps = [...rawCaps].sort((a, b) => b.strictAbove - a.strictAbove);
  const matched = caps.find((item) => weightedLossRate > item.strictAbove + 1e-12);
  const currentIndex = moraleIndex(current);
  if (matched) {
    const capIndex = moraleIndex(matched.cap);
    const newIndex = Math.min(currentIndex, capIndex);
    const morale = moraleLevelAt(newIndex);
    return {
      previous: current,
      morale,
      weightedLossRate,
      delta,
      thresholdApplied: true,
      cap: matched.cap,
      ignoredDelta: true,
      powerModifier: moraleModifier(rules, morale),
    };
  }
  const newIndex = Math.min(MORALE_ORDER.length - 1, Math.max(0, currentIndex + delta));
  const morale = moraleLevelAt(newIndex);
  return {
    previous: current,
    morale,
    weightedLossRate,
    delta,
    thresholdApplied: false,
    ignoredDelta: false,
    powerModifier: moraleModifier(rules, morale),
  };
}

export function moraleAllowsOperation(level: MoraleLevel, operation: string): boolean {
  const normalized = operation.trim().toLowerCase();
  const defensive = ["defend", "defense", "防御", "hold", "keep", "维持", "retreat", "withdraw", "撤退", "observe", "侦察", "reorganize", "整备", "none"];
  if (level === "collapse") {
    return defensive.includes(normalized) || normalized === "retreat";
  }
  if (level === "very-low") {
    return defensive.includes(normalized);
  }
  return true;
}

export interface MoraleChangeRecord {
  unitId: string;
  previous: MoraleLevel;
  morale: MoraleLevel;
  weightedLossRate: number;
  delta: number;
  thresholdApplied: boolean;
  cap?: MoraleLevel;
  ignoredDelta: boolean;
  powerModifier: number;
  basis?: string;
}

function parseMoraleChanges(
  raw: RefereeInput["r1"],
): { map: Map<string, { delta: number; basis?: string }> } {
  const map = new Map<string, { delta: number; basis?: string }>();
  const input = raw?.moraleChanges;
  if (input === undefined) return { map };
  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item.unitId !== "string" || !item.unitId) {
        throw new TrialError("NEEDS_RULING", "summary", "士气变化缺少单位编号", {
          missing: ["moraleChanges.unitId"],
        });
      }
      if (map.has(item.unitId)) {
        throw new TrialError("INVALID_RULING", "summary", "同一单位重复士气变化");
      }
      map.set(item.unitId, {
        delta: item.delta,
        ...(item.basis ? { basis: item.basis.slice(0, 200) } : {}),
      });
    }
    return { map };
  }
  if (typeof input === "object") {
    for (const [unitId, value] of Object.entries(input)) {
      if (typeof value === "number") {
        map.set(unitId, { delta: value });
      } else if (value && typeof value === "object") {
        const record = value as { delta?: number; basis?: string };
        if (typeof record.delta !== "number") {
          throw new TrialError("INVALID_RULING", "summary", `士气变化 ${unitId} 缺少 delta`);
        }
        map.set(unitId, {
          delta: record.delta,
          ...(record.basis ? { basis: record.basis.slice(0, 200) } : {}),
        });
      } else {
        throw new TrialError("INVALID_RULING", "summary", `士气变化 ${unitId} 无效`);
      }
    }
  }
  return { map };
}

export function settleMorale(
  state: CampaignState,
  referee: RefereeInput,
  rules: R1Rules,
): MoraleChangeRecord[] {
  const { map } = parseMoraleChanges(referee.r1);
  const records: MoraleChangeRecord[] = [];
  for (const unitId of Object.keys(state.units).sort()) {
    const unit = state.units[unitId]!;
    const profile = ensureR1UnitProfile(state, unitId, rules, referee);
    const totals = weightedStrengthTotals(state, unitId, rules, referee);
    const explicit = map.get(unitId);
    const delta = explicit?.delta ?? 0;
    if (explicit && !Number.isInteger(delta)) {
      throw new TrialError("INVALID_RULING", "summary", `单位 ${unitId} 士气变化无效`);
    }
    if (explicit === undefined && totals.weightedLoss === 0 && (profile.morale ?? "high") === "high") {
      continue;
    }
    const result = applyMoraleStep(profile.morale ?? "high", totals.weightedLossRate, delta, rules);
    profile.morale = result.morale;
    profile.temporaryModifiers = {
      ...(profile.temporaryModifiers ?? {}),
      morale: result.powerModifier,
    };
    const base = profile.baseCombatPower ?? profile.initialCombatPower;
    if (base !== undefined) {
      profile.currentCombatPower = Math.max(
        0,
        base *
          (1 + result.powerModifier) *
          (1 + (profile.temporaryModifiers.supply ?? 0)),
      );
      const rawUnit = unit as unknown as Record<string, unknown>;
      rawUnit.currentCombatPower = profile.currentCombatPower;
    }
    const rawUnit = unit as unknown as Record<string, unknown>;
    rawUnit.morale = result.morale;
    state.r1!.units![unitId] = profile;
    if (
      explicit !== undefined ||
      result.thresholdApplied ||
      result.morale !== result.previous ||
      totals.weightedLossRate > 0
    ) {
      records.push({
        unitId,
        previous: result.previous,
        morale: result.morale,
        weightedLossRate: result.weightedLossRate,
        delta,
        thresholdApplied: result.thresholdApplied,
        ...(result.cap ? { cap: result.cap } : {}),
        ignoredDelta: result.ignoredDelta,
        powerModifier: result.powerModifier,
        ...(explicit?.basis ? { basis: explicit.basis } : {}),
      });
    }
  }
  return records;
}
