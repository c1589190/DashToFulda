import type { Side } from "../model/types.js";
import type { EngagementIntelEffectInput, EngagementIntelligenceOutcome, IntelLevel } from "./types.js";

export function projectEngagementIntelligenceForSide(
  outcome: EngagementIntelligenceOutcome,
  side: Side,
): {
  own: {
    level: IntelLevel;
    reportIds: string[];
    assessedAtHour: number;
    effects: EngagementIntelEffectInput[];
  };
  relative: "advantaged" | "disadvantaged" | "none";
  advantageEffectApplied: boolean;
} {
  const [visibleSide, hiddenSide] = side === "red" ? (["red", "blue"] as const) : (["blue", "red"] as const);
  void hiddenSide;
  const own = outcome.sides[visibleSide];
  return {
    own: {
      level: own.level,
      reportIds: [...own.reportIds],
      assessedAtHour: own.assessedAtHour,
      effects: outcome.effects
        .filter((effect) => effect.side === side)
        .map((effect) => ({ ...effect })),
    },
    relative:
      outcome.advantage.side === null
        ? "none"
        : outcome.advantage.side === side
          ? "advantaged"
          : "disadvantaged",
    advantageEffectApplied: outcome.effects.some((effect) => effect.side === side),
  };
}
