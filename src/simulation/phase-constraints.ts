import type { CampaignState } from "../model/campaign.js";
import { IntelligenceError } from "../intelligence/types.js";
import { rangesOverlap, unitsRelated } from "../reconnaissance/resource-units.js";
import type { ReconUnitOccupancy } from "../reconnaissance/outcome-types.js";
import { TrialError } from "./errors.js";

export interface GroundPhaseConstraints {
  decisionEffectiveHour?: number;
  reconOccupancy?: ReconUnitOccupancy[];
}

export function isOngoing(input: { alreadyInProgress?: boolean; ongoing?: boolean }): boolean {
  return input.alreadyInProgress === true || input.ongoing === true;
}

export function assertDecisionTime(
  startHour: number,
  ongoing: boolean,
  constraints: GroundPhaseConstraints,
  phase: "3B" | "3C",
): void {
  if (
    constraints.decisionEffectiveHour !== undefined &&
    startHour < constraints.decisionEffectiveHour - 1e-9 &&
    !ongoing
  ) {
    throw new TrialError(
      "BEFORE_DECISION_EFFECTIVE",
      phase,
      "新命令不得早于侦察决策生效时刻",
    );
  }
}

export function assertReconOccupancy(
  state: CampaignState,
  unitIds: string[],
  startHour: number,
  endHour: number,
  constraints: GroundPhaseConstraints,
): void {
  for (const occupancy of constraints.reconOccupancy ?? []) {
    if (!rangesOverlap(startHour, endHour, occupancy.startHour, occupancy.endHour)) continue;
    for (const unitId of unitIds) {
      if (unitsRelated(state, unitId, occupancy.unitId)) {
        throw new TrialError(
          "RECON_RESOURCE_CONFLICT",
          "3B",
          "正式行动与前置侦察占用同一单位或父子建制时段",
          { conflictPhase: "recon" },
        );
      }
    }
  }
}

const INTEL_TRIAL_CODES = new Set([
  "INVALID_INTEL_ASSESSMENT",
  "INVALID_LEVEL",
  "INTEL_REPORT_UNAVAILABLE",
  "INTEL_REPORT_EXPIRED",
  "INTEL_REPORT_FALSE",
  "INTEL_REPORT_SUPERSEDED",
  "INTEL_REPORT_UNRELATED",
  "UNKNOWN_REPORT",
  "MISSING_INTEL_REPORTS",
  "INTEL_ADVANTAGE_REQUIRED",
  "ADVANTAGE_EFFECT_MISMATCH",
  "DUPLICATE_ADVANTAGE_EFFECT",
]);

export function toTrialIntelError(error: IntelligenceError): TrialError {
  const code = INTEL_TRIAL_CODES.has(error.code)
    ? (error.code as ConstructorParameters<typeof TrialError>[0])
    : "INVALID_INTEL_ASSESSMENT";
  return new TrialError(code, "3B", "交战情报裁定无效");
}

