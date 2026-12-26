export type SigningErrorCode =
  | "ONLY_GM_CAN_SIGN"
  | "MISSING_SIGNATURE"
  | "SIGNATURE_SCOPE_MISMATCH"
  | "SIGNATURE_DIGEST_MISMATCH";

export class SigningError extends Error {
  readonly code: SigningErrorCode;

  constructor(code: SigningErrorCode, message: string) {
    super(message);
    this.name = "SigningError";
    this.code = code;
  }
}

export type CommitErrorCode =
  | "STALE_OPENING"
  | "OPENING_STATE_MISMATCH"
  | "ROUND_ALREADY_COMMITTED"
  | "INPUT_MISMATCH"
  | "RECON_NOT_PUBLISHED"
  | "STORAGE_READ_ERROR"
  | "INVALID_POINTER"
  | "FORMAL_LINE_LOCKED"
  | "COMMIT_INTERRUPTED";

export class CommitError extends Error {
  readonly code: CommitErrorCode;

  constructor(code: CommitErrorCode, message: string) {
    super(message);
    this.name = "CommitError";
    this.code = code;
  }
}
