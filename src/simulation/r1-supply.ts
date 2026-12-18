import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { TrialError } from "./errors.js";
import { ensureR1UnitProfile, moraleModifier } from "./r1-units.js";
import type { R1AirSituation, R1Rules } from "./r1-types.js";
import type { RefereeInput, TimeWindow } from "./types.js";

export interface AirSupplyEffect {
  enemySuperiority: boolean;
  radiusFactor: number;
  speedFactor: number;
}

function mapSideLevel(side: Side, airSituation: R1AirSituation | undefined, theater?: string): string | undefined {
  if (!airSituation?.theaters) return undefined;
  const enemy = side === "red" ? "blue" : "red";
  const tiers = theater
    ? [airSituation.theaters[theater as "fulda" | "northag"]]
    : [airSituation.theaters.fulda, airSituation.theaters.northag];
  for (const item of tiers) {
    if (!item) continue;
    const tier = enemy === "red" ? item.redTier : item.blueTier;
    if (tier === "advantage" || tier === "absolute") return tier;
  }
  return undefined;
}

export function airSupplyEffects(
  airSituation: R1AirSituation | undefined,
  side: Side,
  rules: R1Rules,
  theater?: string,
): AirSupplyEffect {
  const level = mapSideLevel(side, airSituation, theater);
  const enemySuperiority = level !== undefined;
  return {
    enemySuperiority,
    radiusFactor: enemySuperiority ? rules.supply?.superiorityRadiusFactor ?? 0.7 : 1,
    speedFactor: enemySuperiority ? rules.supply?.superioritySpeedFactor ?? 0.85 : 1,
  };
}

export function marchSpeedFactorBySide(
  airSituation: R1AirSituation | undefined,
  rules: R1Rules,
): Record<Side, number> {
  return {
    red: airSupplyEffects(airSituation, "red", rules).speedFactor,
    blue: airSupplyEffects(airSituation, "blue", rules).speedFactor,
  };
}

interface SupplyEntry {
  unitId: string;
  roadKmToNode?: number;
  radiusAllowedKm?: number;
  radiusKm?: number | [number, number];
  ammoPerDay?: number;
  fuelPerDay?: number;
  ammoDaysRemaining?: number;
  fuelDaysRemaining?: number;
  initialAmmoDays?: number;
  initialFuelDays?: number;
  nodeId?: string;
  nodeAvailable?: boolean;
  available?: boolean;
  theater?: "fulda" | "northag";
  basis?: string;
  [key: string]: unknown;
}

function extractSupplyEntries(referee: RefereeInput, state: CampaignState): SupplyEntry[] {
  const raw = referee.r1?.supply;
  const entries: SupplyEntry[] = [];
  const add = (entry: SupplyEntry): void => {
    if (typeof entry.unitId !== "string" || !entry.unitId) {
      throw new TrialError("NEEDS_RULING", "summary", "补给记录缺少单位编号", {
        missing: ["supply.unitId"],
      });
    }
    entries.push(entry);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) add(item as SupplyEntry);
  } else if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (Array.isArray(record.units)) {
      for (const item of record.units) add(item as SupplyEntry);
    } else if (typeof record.unitId === "string") {
      add(record as unknown as SupplyEntry);
    } else {
      for (const [unitId, value] of Object.entries(record)) {
        if (value && typeof value === "object") {
          add({ unitId, ...(value as Record<string, unknown>) } as SupplyEntry);
        }
      }
    }
  }
  const seen = new Set(entries.map((entry) => entry.unitId));
  for (const unitId of Object.keys(state.r1?.units ?? {}).sort()) {
    if (seen.has(unitId)) continue;
    const supply = state.r1!.units![unitId]?.supply;
    if (!supply || typeof supply !== "object") continue;
    if (
      supply.roadKmToNode !== undefined ||
      supply.nodeId !== undefined ||
      supply.basis !== undefined ||
      supply.ammoDaysRemaining !== undefined ||
      supply.cutOffHours !== undefined
    ) {
      entries.push({ unitId, ...(structuredClone(supply) as Record<string, unknown>) } as SupplyEntry);
    }
  }
  return entries;
}

interface SupplyRates {
  ammoPerDay: number;
  fuelPerDay: number;
  baseRadiusKm: number;
}

function ratesFor(entry: SupplyEntry, side: Side, rules: R1Rules): SupplyRates {
  const base =
    side === "red"
      ? rules.supply?.soviet ?? { ammoPerDay: 0.5, fuelPerDay: 0.3, radiusKm: [100, 150] as [number, number] }
      : rules.supply?.us ?? { ammoPerDay: 1, fuelPerDay: 0.5, radiusKm: 200 };
  const radiusRaw = entry.radiusAllowedKm ?? entry.radiusKm ?? base.radiusKm;
  const baseRadiusKm = Array.isArray(radiusRaw)
    ? radiusRaw[1] ?? radiusRaw[0] ?? 0
    : typeof radiusRaw === "number"
      ? radiusRaw
      : 0;
  return {
    ammoPerDay: entry.ammoPerDay ?? base.ammoPerDay ?? 0,
    fuelPerDay: entry.fuelPerDay ?? base.fuelPerDay ?? 0,
    baseRadiusKm,
  };
}

function cutoffPenalty(side: Side, hours: number, rules: R1Rules): number {
  const thresholds =
    rules.supply?.cutoffHours?.[side] ?? (side === "red" ? [48, 96] : [72, 120]);
  const penalties =
    rules.supply?.cutoffPenalties?.[side] ?? (side === "red" ? [0.2, 0.5] : [0.15, 0.4]);
  let penalty = 0;
  for (let index = 0; index < thresholds.length; index += 1) {
    if (hours >= thresholds[index]! - 1e-9) {
      penalty = Math.max(penalty, penalties[index] ?? 0);
    }
  }
  return penalty;
}

export function settleSupply(
  state: CampaignState,
  referee: RefereeInput,
  rules: R1Rules,
  window: TimeWindow,
  airSituation?: R1AirSituation,
): Array<Record<string, unknown>> {
  const entries = extractSupplyEntries(referee, state);
  if (entries.length === 0) return [];
  const hours = Math.max(0, window.endHour - window.startHour);
  const outcomes: Array<Record<string, unknown>> = [];
  for (const entry of entries) {
    const unit = state.units[entry.unitId];
    if (!unit) {
      throw new TrialError("UNKNOWN_UNIT", "summary", `补给记录引用未知单位：${entry.unitId}`);
    }
    const profile = ensureR1UnitProfile(state, entry.unitId, rules, referee);
    const rates = ratesFor(entry, unit.side, rules);
    const air = airSupplyEffects(airSituation ?? state.r1?.airSituation, unit.side, rules, entry.theater);
    const effectiveRadiusKm = rates.baseRadiusKm * air.radiusFactor;
    let roadKm = entry.roadKmToNode;
    if (roadKm === undefined) {
      const road = (entry as Record<string, unknown>).roadKm;
      if (typeof road === "number") roadKm = road;
    }
    if (roadKm === undefined && !entry.basis?.trim()) {
      throw new TrialError("NEEDS_RULING", "summary", `补给 ${entry.unitId} 缺少道路资料或 GM 依据`, {
        missing: [`supply.${entry.unitId}.roadKmToNode`],
      });
    }
    const nodeAvailable = entry.nodeAvailable !== false && entry.available !== false;
    const accessible =
      nodeAvailable && (roadKm === undefined ? true : roadKm <= effectiveRadiusKm + 1e-9);
    const previous = profile.supply ?? {};
    const prevCutoff = previous.cutOffHours ?? 0;
    const ammoStart =
      previous.ammoDaysRemaining ??
      entry.ammoDaysRemaining ??
      entry.initialAmmoDays;
    const fuelStart =
      previous.fuelDaysRemaining ??
      entry.fuelDaysRemaining ??
      entry.initialFuelDays;
    const ammoUsedDays = accessible ? rates.ammoPerDay * (hours / 24) : 0;
    const fuelUsedDays = accessible ? rates.fuelPerDay * (hours / 24) : 0;
    let ammoRemaining: number | undefined = ammoStart;
    let fuelRemaining: number | undefined = fuelStart;
    let shortage = false;
    if (accessible) {
      if (typeof ammoRemaining === "number") {
        ammoRemaining -= ammoUsedDays;
        if (ammoRemaining < -1e-9) shortage = true;
        ammoRemaining = Math.max(0, ammoRemaining);
      }
      if (typeof fuelRemaining === "number") {
        fuelRemaining -= fuelUsedDays;
        if (fuelRemaining < -1e-9) shortage = true;
        fuelRemaining = Math.max(0, fuelRemaining);
      }
    }
    const cutOffHours = accessible && !shortage ? 0 : prevCutoff + hours;
    const penalty = cutoffPenalty(unit.side, cutOffHours, rules);
    profile.supply = {
      ...previous,
      ammoDaysRemaining: ammoRemaining,
      fuelDaysRemaining: fuelRemaining,
      ammoConsumedDays: ammoUsedDays,
      fuelConsumedDays: fuelUsedDays,
      cutOffHours,
      lastCheckedHour: window.endHour,
      ...(roadKm !== undefined ? { roadKmToNode: roadKm } : {}),
      radiusAllowedKm: effectiveRadiusKm,
      ...(entry.nodeId ? { nodeId: entry.nodeId } : {}),
      ...(entry.theater ? { theater: entry.theater } : {}),
      accessible,
      ...(entry.basis ? { basis: entry.basis.slice(0, 200) } : {}),
    };
    profile.temporaryModifiers = {
      ...(profile.temporaryModifiers ?? {}),
      supply: -penalty,
    };
    const base = profile.baseCombatPower ?? profile.initialCombatPower;
    if (base !== undefined) {
      profile.currentCombatPower = Math.max(
        0,
        base *
          (1 + moraleModifier(rules, profile.morale ?? "high")) *
          (1 - penalty),
      );
      (unit as unknown as Record<string, unknown>).currentCombatPower =
        profile.currentCombatPower;
    }
    state.r1!.units![entry.unitId] = profile;
    outcomes.push({
      unitId: entry.unitId,
      side: unit.side,
      accessible,
      ...(roadKm !== undefined ? { roadKmToNode: roadKm } : {}),
      baseRadiusKm: rates.baseRadiusKm,
      effectiveRadiusKm,
      radiusFactor: air.radiusFactor,
      speedFactor: air.speedFactor,
      enemyAirSuperiority: air.enemySuperiority,
      ammoPerDay: rates.ammoPerDay,
      fuelPerDay: rates.fuelPerDay,
      hours,
      ammoUsedDays,
      fuelUsedDays,
      ammoDaysRemaining: ammoRemaining,
      fuelDaysRemaining: fuelRemaining,
      cutOffHours,
      penalty,
      ...(entry.basis ? { basis: entry.basis.slice(0, 200) } : {}),
    });
  }
  return outcomes;
}
