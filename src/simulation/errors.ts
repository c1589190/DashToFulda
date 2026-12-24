import type { AnyTrialPhase, TrialPhase } from "./types.js";

export type TrialErrorCode =
  | "CAMPAIGN_ENDED"
  | "RECON_VERSION_MISMATCH"
  | "RECON_RESOURCE_CONFLICT"
  | "BEFORE_DECISION_EFFECTIVE"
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
  | "INVALID_INTEL_ASSESSMENT"
  | "INVALID_LEVEL"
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
  | "UNKNOWN_DEPOT"
  | "INVALID_LOSS"
  | "INVALID_ORDER"
  | "DUPLICATE_MOVEMENT"
  | "DUPLICATE_STRIKE"
  | "INVALID_STRIKE"
  | "NEEDS_RULING"
  | "INVALID_RULING"
  | "UNSUPPORTED_RULES_VERSION"
  | "RULES_REQUIRED"
  | "RULES_NOT_READY"
  | "RULE_RESOURCE_MISSING"
  | "RULES_DIGEST_MISMATCH"
  | "ORIGINAL_DICE_MISMATCH"
  | "INVALID_DICE"
  | "DUPLICATE_ACTION_ID"
  | "DUPLICATE_EVENT"
  | "INVALID_EVENT"
  | "UNKNOWN_DEPENDENCY"
  | "INVALID_DEPENDENCY"
  | "CIRCULAR_DEPENDENCY"
  | "DUPLICATE_EFFECT"
  | "RESOURCE_CONFLICT"
  | "STALE_DEPENDENCY"
  | "MISSING_ONGOING_EVIDENCE"
  | "UNKNOWN_TASK"
  | "INVALID_ROUTE"
  | "INVALID_DEPLOYMENT"
  | "INVALID_SUPPORT"
  | "INVALID_FACILITY";

export class TrialError extends Error {
  readonly code: TrialErrorCode;
  readonly phase: AnyTrialPhase;
  readonly shareId?: string;
  readonly conflictPhase?: TrialPhase | "recon";
  readonly missing?: string[];
  readonly details?: Record<string, unknown>;

  constructor(
    code: TrialErrorCode,
    phase: AnyTrialPhase,
    message: string,
    details: {
      shareId?: string;
      conflictPhase?: TrialPhase | "recon";
      missing?: string[];
      details?: Record<string, unknown>;
    } & Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "TrialError";
    this.code = code;
    this.phase = phase;
    this.shareId = details.shareId;
    this.conflictPhase = details.conflictPhase;
    if (details.missing) this.missing = [...details.missing];
    const { shareId: _shareId, conflictPhase: _conflictPhase, missing: _missing, details: nested, ...rest } = details;
    const merged: Record<string, unknown> = { ...(nested ?? {}), ...rest };
    if (Object.keys(merged).length > 0) this.details = merged;
  }
}
