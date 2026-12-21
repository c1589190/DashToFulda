export type RuntimeErrorCode =
  | "AUTH_REQUIRED"
  | "INVALID_CREDENTIAL"
  | "PARTICIPANT_REVOKED"
  | "NO_ACTIVE_APPOINTMENT"
  | "PERMISSION_DENIED"
  | "WORK_NOT_INITIALIZED"
  | "WORK_ALREADY_INITIALIZED"
  | "WORK_STORAGE_ERROR"
  | "INVALID_RUNTIME_INPUT"
  | "VERSION_CONFLICT"
  | "OPERATION_CONFLICT"
  | "INVALID_ROUND_STATE"
  | "ROUND_ALREADY_OPEN"
  | "ROUND_ALREADY_PUBLISHED"
  | "INVALID_INTAKE_STATE"
  | "INTAKE_NOT_CONFIRMED"
  | "UNAUTHORIZED_CONFIRMATION"
  | "UNAUTHORIZED_RECIPIENT"
  | "GA_CANNOT_CONFIRM"
  | "STALE_CONFIRMATION"
  | "DELIBERATION_PAUSED"
  | "DELIBERATION_ALREADY_COMPLETED"
  | "DELIBERATION_TIMED_OUT"
  | "CROSS_SIDE_COMMUNICATION_DENIED"
  | "CHAT_READ_ONLY"
  | "UNKNOWN_CHAT_MESSAGE"
  | "UNKNOWN_LETTER"
  | "INVALID_LETTER_STATE"
  | "RECON_NOT_PUBLISHED"
  | "UNKNOWN_INTAKE"
  | "UNKNOWN_INQUIRY"
  | "UNKNOWN_RESPONSE"
  | "UNKNOWN_TASK"
  | "UNKNOWN_DRAFT"
  | "UNKNOWN_TRIAL"
  | "UNKNOWN_RECEIPT"
  | "INQUIRY_ALREADY_DELIVERED"
  | "REPORT_NOT_VISIBLE"
  | "REPORT_NOT_FOUND"
  | "REPORT_ALREADY_DELIVERED"
  | "SYNTHETIC_SIGNER_FORBIDDEN"
  | "SIGNER_NOT_AUTHORIZED"
  | "ROUND_NOT_SIGNED"
  | "ROUND_NOT_PUBLISHED"
  | "TRIAL_NOT_COMPLETED"
  | "TRIAL_DIGEST_MISMATCH"
  | "TASK_NOT_ASSIGNED"
  | "UNKNOWN_ACTION"
  | "INVALID_TASK_STATE"
  | "SIGNATURE_INVALID"
  | "CONFLICT"
  | "UNKNOWN_INTENT"
  | "INVALID_INTENT_STATE"
  | "STALE_PREVIEW_VERSION"
  | "PREVIEW_BASELINE_MISMATCH"
  | "PREVIEW_BASELINE_UNAVAILABLE"
  | "PREVIEW_RULES_MISMATCH"
  | "STALE_PREVIEW_SELECTION"
  | "COMMAND_TRANSLATION_FAILED";

export class RuntimeError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: RuntimeErrorCode | string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
    if (details && Object.keys(details).length > 0) {
      this.details = details;
    }
  }
}

export function toRuntimeError(error: unknown, fallbackCode = "CONFLICT"): RuntimeError {
  if (error instanceof RuntimeError) return error;
  if (error && typeof error === "object") {
    const candidate = error as {
      code?: unknown;
      message?: unknown;
      phase?: unknown;
      missing?: unknown;
      details?: unknown;
      seat?: unknown;
      candidateId?: unknown;
    };
    if (typeof candidate.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(candidate.code)) {
      const details: Record<string, unknown> = {};
      if (typeof candidate.phase === "string") details.phase = candidate.phase;
      if (Array.isArray(candidate.missing)) details.missing = candidate.missing;
      if (typeof candidate.seat === "string") details.seat = candidate.seat;
      if (typeof candidate.candidateId === "string") details.candidateId = candidate.candidateId;
      if (candidate.details && typeof candidate.details === "object") {
        for (const [key, value] of Object.entries(candidate.details as Record<string, unknown>)) {
          if (key !== "orderText" && key !== "privateGuidance" && key !== "text") {
            details[key] = value;
          }
        }
      }
      return new RuntimeError(
        candidate.code,
        typeof candidate.message === "string" ? candidate.message : "操作失败",
        details,
      );
    }
    if (typeof candidate.message === "string") {
      return new RuntimeError(fallbackCode, candidate.message);
    }
  }
  return new RuntimeError(fallbackCode, "操作失败");
}
