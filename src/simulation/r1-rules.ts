import { digestOf } from "../storage/digest.js";
import { TrialError } from "./errors.js";
import type { Side } from "../model/types.js";
import type { Theater } from "./types.js";
import type { R1Rules } from "./r1-types.js";

export const R1_RULES_DEFAULTS: R1Rules = {
  version: "R1",
  roundMinutes: 240,
  rounding: "half-even",
  weather: "good",
  air: {
    baseRate: { red: 0.6, blue: 0.7 },
    weatherBadMultiplier: 0.8,
    idleSupportFactor: 0.7,
    closeSupportStepSorties: 10,
    closeSupportStepBonus: 0.1,
    closeSupportCap: 0.3,
    lowAltitudeLossMultiplier: 1.5,
    repairLightHours: 4,
    repairHeavyHours: 8,
    mainBaseFloor: 0.1,
  },
  ground: {
    contactKm: 30,
    slopeHalfThresholdPercent: 15,
    segmentRounding: "ceil-seconds",
    riverWorkMinutes: {
      major: 180,
      wideMajor: 270,
      medium: 60,
      narrowMedium: 45,
      small: 0,
    },
    forcedCrossingMinutes: {
      mechanized: 60,
      motorized: 120,
      infantry: 180,
    },
    speedRangeKmPerHour: {
      red: {
        paved: [35, 40],
        dryDirt: [25, 30],
        open: [15, 20],
        hills: [10, 15],
        forest: [5, 10],
        urban: [5, 8],
      },
      blue: {
        paved: [40, 50],
        dryDirt: [25, 30],
        open: [15, 20],
        hills: [12, 18],
        forest: [8, 12],
        urban: [6, 10],
      },
    },
    modifiers: {
      encounter: 0.5,
      preparedDefenseMin: 0.2,
      preparedDefenseMax: 0.3,
      pursuit: 1.2,
      night: 0.6,
      nightSovietTrained: 0.8,
      rainMud: 0.7,
      slopeHalf: 0.5,
      congestionSpeed: 0.7,
      congestionDeploy: 1.5,
    },
    deploymentHours: {
      red: {
        regiment: [1, 2],
        divisionFirst: [2, 4],
        divisionSecond: [4, 6],
        corps: [8, 12],
      },
      blue: {
        regiment: [1.5, 3],
        divisionFirst: [6, 8],
        divisionSecond: [8, 12],
        corps: [12, 24],
      },
    },
    terrainDefense: { urban: 0.5, forest: 0.5, river: 0.5, hills: 0.3 },
    lossRates: {
      encounter: [0.1, 0.25],
      urban: [0.1, 0.25],
      position: { attacker: [0.15, 0.3], defender: [0.05, 0.15] },
      river: [0.15, 0.35],
      ambush: [0.15, 0.4],
    },
    equipmentWeights: { default: 1, main: 3, fires: 2 },
  },
  supply: {
    soviet: { ammoPerDay: 0.5, fuelPerDay: 0.3, radiusKm: [100, 150] },
    us: { ammoPerDay: 1, fuelPerDay: 0.5, radiusKm: 200 },
    superiorityRadiusFactor: 0.7,
    superioritySpeedFactor: 0.85,
    cutoffHours: {
      red: [48, 96],
      blue: [72, 120],
    },
    cutoffPenalties: {
      red: [0.2, 0.5],
      blue: [0.15, 0.4],
    },
  },
  morale: {
    levels: ["collapse", "very-low", "low", "medium", "high", "very-high"],
    thresholdCaps: [
      { strictAbove: 0.5, cap: "collapse" },
      { strictAbove: 0.3, cap: "low" },
      { strictAbove: 0.15, cap: "medium" },
    ],
    modifiers: {
      "very-high": 0.1,
      high: 0,
      medium: -0.05,
      low: -0.15,
      "very-low": -0.25,
      collapse: -0.25,
    },
  },
  objectives: { mode: "scenario" },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = output[key];
    if (isPlainObject(value) && isPlainObject(current)) {
      output[key] = deepMerge(current, value);
    } else {
      output[key] = structuredClone(value);
    }
  }
  return output;
}

export interface ResolvedR1Rules {
  version: string;
  digest: string;
  contentDigest: string;
  rules: R1Rules;
}

export function computeR1RulesContentDigest(rules: R1Rules | undefined): string {
  return digestOf(rules ?? {});
}

export function resolveR1Rules(referee: {
  rulesVersion?: string;
  rulesDigest?: string;
  rules?: R1Rules;
}): ResolvedR1Rules {
  const version = referee.rulesVersion;
  if (!version || typeof version !== "string") {
    throw new TrialError("NEEDS_RULING", "summary", "缺少规则版本", {
      missing: ["rulesVersion"],
    });
  }
  if (version !== "R1") {
    throw new TrialError("UNSUPPORTED_RULES_VERSION", "summary", `不支持的规则版本：${version}`);
  }
  if (!referee.rulesDigest || typeof referee.rulesDigest !== "string") {
    throw new TrialError("NEEDS_RULING", "summary", "缺少规则摘要 rulesDigest", {
      missing: ["rulesDigest"],
    });
  }
  const rawRules = referee.rules;
  if (rawRules !== undefined && !isPlainObject(rawRules)) {
    throw new TrialError("INVALID_RULING", "summary", "规则内容必须为对象");
  }
  if (rawRules?.version !== undefined && rawRules.version !== version) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "规则内容版本与 rulesVersion 不一致");
  }
  const merged = deepMerge(
    R1_RULES_DEFAULTS as unknown as Record<string, unknown>,
    (rawRules ?? {}) as Record<string, unknown>,
  ) as unknown as R1Rules;
  merged.version = version;
  return {
    version,
    digest: referee.rulesDigest,
    contentDigest: computeR1RulesContentDigest(rawRules),
    rules: merged,
  };
}

export function needsRuling(
  phase: import("./types.js").AnyTrialPhase | "natural",
  missing: string[],
  message = "缺少必需裁定参数",
): never {
  throw new TrialError("NEEDS_RULING", phase as import("./types.js").AnyTrialPhase, message, {
    missing: [...new Set(missing)],
  });
}

export function airBaseRate(rules: R1Rules, side: Side): number {
  return rules.air?.baseRate?.[side] ?? (side === "red" ? 0.6 : 0.7);
}

export function idleSupportFactor(rules: R1Rules): number {
  return rules.air?.idleSupportFactor ?? 0.7;
}

export function roundMinutes(rules: R1Rules): number {
  return rules.roundMinutes ?? 240;
}

export function theaterInitialValue<T>(
  value: Partial<Record<Theater, T>> | Record<string, T> | undefined,
  theater: Theater,
): T | undefined {
  if (!value) return undefined;
  return (value as Record<string, T>)[theater];
}
