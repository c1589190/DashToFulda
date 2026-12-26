import type { CampaignState, OperationalUnit } from "../model/campaign.js";
import type { R1Rules, R1UnitState, MoraleLevel } from "./r1-types.js";
import { TrialError } from "./errors.js";
import { roundHalfEven } from "./r1-time.js";
import type { RefereeInput } from "./types.js";

const MORALE_LEVELS: readonly MoraleLevel[] = [
  "collapse",
  "very-low",
  "low",
  "medium",
  "high",
  "very-high",
];

const DEFAULT_MORALE_MODIFIERS: Record<MoraleLevel, number> = {
  "very-high": 0.1,
  high: 0,
  medium: -0.05,
  low: -0.15,
  "very-low": -0.25,
  collapse: -0.25,
};

function isMorale(value: unknown): value is MoraleLevel {
  return typeof value === "string" && (MORALE_LEVELS as readonly string[]).includes(value);
}

export function moraleLevels(rules: R1Rules): readonly MoraleLevel[] {
  return rules.morale?.levels ?? MORALE_LEVELS;
}

export function moraleModifier(rules: R1Rules, morale: MoraleLevel): number {
  return rules.morale?.modifiers?.[morale] ?? DEFAULT_MORALE_MODIFIERS[morale];
}

export function defaultEquipmentWeight(model: string, rules: R1Rules): number {
  const explicit = rules.ground?.equipmentWeights?.[model];
  if (typeof explicit === "number" && Number.isFinite(explicit)) return explicit;
  const lower = model.toLowerCase();
  if (/tank|armor|mbt|坦克|装甲/.test(lower)) {
    return rules.ground?.equipmentWeights?.main ?? 3;
  }
  if (/artiller|howitzer|mortar|mlrs|fires|火炮|火箭|迫击/.test(lower)) {
    return rules.ground?.equipmentWeights?.fires ?? 2;
  }
  return rules.ground?.equipmentWeights?.default ?? 1;
}

export function equipmentWeightFor(
  state: CampaignState,
  unitId: string,
  model: string,
  rules: R1Rules,
): number {
  const profile = state.r1?.units?.[unitId];
  const explicit = profile?.equipmentWeights?.[model];
  if (typeof explicit === "number" && Number.isFinite(explicit)) return explicit;
  return defaultEquipmentWeight(model, rules);
}

function rawProfileOverrides(
  referee: RefereeInput | undefined,
  rules: R1Rules | undefined,
  unitId: string,
): R1UnitState {
  const r1 = referee?.r1 as Record<string, unknown> | undefined;
  const fromRefereeUnits = r1?.units as Record<string, unknown> | undefined;
  const fromRefereeProfiles = r1?.unitProfiles as Record<string, unknown> | undefined;
  const fromRefereeParams = r1?.unitParameters as Record<string, unknown> | undefined;
  const fromRules = (rules as Record<string, unknown> | undefined)?.units as
    | Record<string, unknown>
    | undefined;
  const candidates = [
    fromRefereeParams?.[unitId],
    fromRefereeProfiles?.[unitId],
    fromRefereeUnits?.[unitId],
    fromRules?.[unitId],
  ];
  const merged: R1UnitState = {};
  for (const raw of candidates) {
    if (raw && typeof raw === "object") {
      const candidate = structuredClone(raw) as R1UnitState;
      if (candidate.currentCombatPower !== undefined) {
        // 依据必须与同一个输入的覆盖值成对，不从其他候选补齐。
        candidate.currentCombatPowerBasis = candidate.currentCombatPowerBasis ?? candidate.basis;
        delete candidate.basis;
      } else {
        delete candidate.currentCombatPowerBasis;
      }
      Object.assign(merged, candidate);
    }
  }
  return merged;
}

function unitOwnOverrides(unit: OperationalUnit): Partial<R1UnitState> {
  const raw = unit as unknown as Record<string, unknown>;
  const output: Partial<R1UnitState> = {};
  const initial =
    raw.initialCombatPower ?? raw.baseCombatPower ?? raw.combatPower;
  if (typeof initial === "number" && Number.isFinite(initial)) {
    output.initialCombatPower = initial;
  }
  if (typeof raw.baseCombatPower === "number" && Number.isFinite(raw.baseCombatPower)) {
    output.baseCombatPower = raw.baseCombatPower;
  }
  if (isMorale(raw.morale)) output.morale = raw.morale;
  if (raw.equipmentWeights && typeof raw.equipmentWeights === "object") {
    output.equipmentWeights = structuredClone(raw.equipmentWeights as Record<string, number>);
  }
  return output;
}

export function ensureR1UnitProfile(
  state: CampaignState,
  unitId: string,
  rules: R1Rules,
  referee?: RefereeInput,
): R1UnitState {
  const unit = state.units[unitId];
  if (!unit) throw new TrialError("UNKNOWN_UNIT", "summary", `未知单位：${unitId}`);
  if (!state.r1) state.r1 = { schemaVersion: 1 };
  if (!state.r1.units) state.r1.units = {};
  const existing = state.r1.units[unitId] ?? {};
  const overrides = rawProfileOverrides(referee, rules, unitId);
  // 当轮显式覆盖只参与读取，无论有无依据都不能写入派生缓存。
  delete overrides.currentCombatPower;
  delete overrides.currentCombatPowerBasis;
  const own = unitOwnOverrides(unit);
  const merged: R1UnitState = {
    ...existing,
    ...overrides,
    ...Object.fromEntries(
      Object.entries(own).filter(([key]) => existing[key as keyof R1UnitState] === undefined),
    ),
  };
  if (existing.morale !== undefined) merged.morale = existing.morale;
  if (merged.baselinePersonnel === undefined) {
    merged.baselinePersonnel = unit.personnel;
  }
  if (merged.baselineEquipment === undefined) {
    merged.baselineEquipment = { ...unit.equipment };
  }
  if (merged.baselineLossesPersonnel === undefined) {
    merged.baselineLossesPersonnel = unit.losses?.personnel ?? 0;
  }
  if (merged.baselineLossesEquipment === undefined) {
    merged.baselineLossesEquipment = { ...(unit.losses?.equipment ?? {}) };
  }
  if (merged.morale === undefined) merged.morale = "high";
  // 若已存在 profile 的 permanent basePower，保留；首次按初始战力建立永久值。
  if (merged.baseCombatPower === undefined && merged.initialCombatPower !== undefined) {
    merged.baseCombatPower = merged.initialCombatPower;
  }
  if (merged.currentCombatPower === undefined) refreshR1CombatPower(unit, merged, rules);
  state.r1.units[unitId] = merged;
  return merged;
}

export function ensureR1UnitProfiles(
  state: CampaignState,
  rules: R1Rules,
  referee?: RefereeInput,
): Record<string, R1UnitState> {
  const output: Record<string, R1UnitState> = {};
  for (const unitId of Object.keys(state.units).sort()) {
    output[unitId] = ensureR1UnitProfile(state, unitId, rules, referee);
  }
  return output;
}

export function weightedStrengthTotals(
  state: CampaignState,
  unitId: string,
  rules: R1Rules,
  referee?: RefereeInput,
): {
  weightedTotal: number;
  weightedLoss: number;
  weightedLossRate: number;
  basePower?: number;
} {
  const unit = state.units[unitId];
  if (!unit) throw new TrialError("UNKNOWN_UNIT", "summary", `未知单位：${unitId}`);
  const profile = ensureR1UnitProfile(state, unitId, rules, referee);
  const baselinePersonnel = profile.baselinePersonnel ?? unit.personnel;
  const baselineEquipment = profile.baselineEquipment ?? { ...unit.equipment };
  let weightedTotal = baselinePersonnel;
  for (const [model, count] of Object.entries(baselineEquipment)) {
    weightedTotal += (count ?? 0) * equipmentWeightFor(state, unitId, model, rules);
  }
  const deltaPersonnel = Math.max(
    0,
    (unit.losses?.personnel ?? 0) - (profile.baselineLossesPersonnel ?? 0),
  );
  let weightedLoss = deltaPersonnel;
  const models = new Set([
    ...Object.keys(baselineEquipment),
    ...Object.keys(unit.losses?.equipment ?? {}),
    ...Object.keys(profile.baselineLossesEquipment ?? {}),
  ]);
  for (const model of models) {
    const delta = Math.max(
      0,
      (unit.losses?.equipment?.[model] ?? 0) -
        (profile.baselineLossesEquipment?.[model] ?? 0),
    );
    weightedLoss += delta * equipmentWeightFor(state, unitId, model, rules);
  }
  const weightedLossRate = weightedTotal > 0 ? weightedLoss / weightedTotal : 0;
  const basePower =
    profile.initialCombatPower !== undefined
      ? Math.max(10, roundHalfEven(profile.initialCombatPower - 100 * weightedLossRate))
      : profile.baseCombatPower;
  return {
    weightedTotal,
    weightedLoss,
    weightedLossRate,
    ...(basePower !== undefined ? { basePower } : {}),
  };
}

export function updateR1CombatPower(
  state: CampaignState,
  unitId: string,
  rules: R1Rules,
  referee?: RefereeInput,
): {
  baseCombatPower: number;
  currentCombatPower: number;
  weightedLossRate: number;
  weightedTotal: number;
  weightedLoss: number;
} {
  const unit = state.units[unitId];
  if (!unit) throw new TrialError("UNKNOWN_UNIT", "summary", `未知单位：${unitId}`);
  const totals = weightedStrengthTotals(state, unitId, rules, referee);
  const profile = state.r1!.units![unitId]!;
  if (profile.initialCombatPower === undefined) {
    throw new TrialError(
      "NEEDS_RULING",
      "3B",
      `单位 ${unitId} 缺少初始战斗力的 GM 裁定`,
      { missing: [`units.${unitId}.initialCombatPower`] },
    );
  }
  if (totals.weightedTotal <= 0) {
    throw new TrialError(
      "NEEDS_RULING",
      "3B",
      `单位 ${unitId} 加权编制总量为零`,
      { missing: [`units.${unitId}.baselineStrength`] },
    );
  }
  const baseCombatPower = Math.max(
    10,
    roundHalfEven(profile.initialCombatPower - 100 * totals.weightedLossRate),
  );
  profile.baseCombatPower = baseCombatPower;
  profile.weightedLossRate = totals.weightedLossRate;
  profile.temporaryModifiers = {
    ...profile.temporaryModifiers,
    morale: moraleModifier(rules, profile.morale ?? "high"),
  };
  unit.baseCombatPower = baseCombatPower;
  const currentCombatPower = refreshR1CombatPower(unit, profile, rules)!;
  return {
    baseCombatPower,
    currentCombatPower,
    weightedLossRate: totals.weightedLossRate,
    weightedTotal: totals.weightedTotal,
    weightedLoss: totals.weightedLoss,
  };
}

export function refreshR1CombatPower(
  unit: OperationalUnit | undefined, profile: R1UnitState, rules: R1Rules,
): number | undefined {
  const base = profile.baseCombatPower ?? profile.initialCombatPower;
  if (base === undefined) return undefined;
  const morale = moraleModifier(rules, profile.morale ?? "high");
  const current = Math.max(0, base * (1 + morale) * (1 + (profile.temporaryModifiers?.supply ?? 0)));
  if (profile.temporaryModifiers?.morale !== undefined) profile.temporaryModifiers.morale = morale;
  profile.currentCombatPower = current;
  if (unit) unit.currentCombatPower = current;
  return current;
}

export interface R1CombatPowerReading {
  value: number;
  overrideSource?: string;
}

export function currentUnitCombatPower(
  state: CampaignState, unitId: string, rules: R1Rules, referee?: RefereeInput,
): R1CombatPowerReading {
  const profile = ensureR1UnitProfile(state, unitId, rules, referee);
  const current = refreshR1CombatPower(state.units[unitId], profile, rules);
  const explicit = rawProfileOverrides(referee, rules, unitId);
  if (explicit.currentCombatPower !== undefined && explicit.currentCombatPower !== current) {
    const basis = explicit.currentCombatPowerBasis;
    if (!Number.isFinite(explicit.currentCombatPower) || explicit.currentCombatPower < 0 ||
        typeof basis !== "string" || !basis.trim()) {
      throw new TrialError("NEEDS_RULING", "3B", "单位有效战力覆盖缺少有效数值或依据", {
        missing: [`units.${unitId}.currentCombatPowerBasis`],
      });
    }
    return { value: explicit.currentCombatPower, overrideSource: `units.${unitId}.currentCombatPower` };
  }
  if (current === undefined) {
    throw new TrialError("NEEDS_RULING", "3B", `单位 ${unitId} 缺少基础战斗力参数`, {
      missing: [`units.${unitId}.initialCombatPower`],
    });
  }
  return { value: current };
}

/** 同步士气并失效派生值；不在更正节点以默认规则预先重算。 */
export function invalidateR1MoralePower(state: CampaignState, unit: OperationalUnit, morale: MoraleLevel): void {
  unit.morale = morale;
  delete unit.currentCombatPower;
  const profile = state.r1?.units?.[unit.id];
  if (!profile) return;
  profile.morale = morale;
  delete profile.currentCombatPower;
  if (profile.temporaryModifiers) delete profile.temporaryModifiers.morale;
}
