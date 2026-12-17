import type { AnyTrialPhase, TrialPhase } from "./types.js";

export type TrialErrorCode =
  | "CAMPAIGN_ENDED"
  | "RECON_VERSION_MISMATCH"
  | "RECON_RESOURCE_CONFLICT"
  | "BEFORE_DECISION_EFFECTIVE"
  | "INVALID_INTEL_ASSESSMENT"
  | "INVALID_LEVEL"
  | "INTEL_REPORT_UNAVAILABLE"
  | "INTEL_REPORT_EXPIRED"
  | "INTEL_REPORT_FALSE"
  | "INTEL_REPORT_SUPERSEDED"
  | "INTEL_REPORT_UNRELATED"
  | "UNKNOWN_REPORT"
  | "MISSING_INTEL_REPORTS"
  | "INTEL_ADVANTAGE_REQUIRED"
  | "ADVANTAGE_EFFECT_MISMATCH"
  | "DUPLICATE_ADVANTAGE_EFFECT"
  | "INVALID_REFEREE_INPUT"
  | "MISSING_AIR_ADJUDICATION"
  | "STALE_OPENING"
  | "INVALID_ORDERS"
  | "INVALID_TIME_WINDOW"
  | "OUTSIDE_TIME_WINDOW"
  | "DUPLICATE_SHARE_ID"
  | "UNKNOWN_SHARE"
  | "DUPLICATE_ALLOCATION"
  | "SHARE_MISSION_MISMATCH"
  | "SORTIE_CAPACITY_EXCEEDED"
  | "DUPLICATE_ENGAGEMENT"
  | "UNKNOWN_UNIT"
  | "UNKNOWN_AIRBASE"
  | "INVALID_LOSS"
  | "DUPLICATE_MOVEMENT"
  | "DUPLICATE_STRIKE"
  | "INVALID_STRIKE";

export class TrialError extends Error {
  readonly code: TrialErrorCode;
  readonly phase: AnyTrialPhase;
  readonly shareId?: string;
  readonly conflictPhase?: TrialPhase | "recon";

  constructor(
    code: TrialErrorCode,
    phase: AnyTrialPhase,
    message: string,
    details: { shareId?: string; conflictPhase?: TrialPhase | "recon" } = {},
  ) {
    super(message);
    this.name = "TrialError";
    this.code = code;
    this.phase = phase;
    this.shareId = details.shareId;
    this.conflictPhase = details.conflictPhase;
  }
}
