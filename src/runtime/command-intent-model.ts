import type { SeatId } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import type {
  CommandIntentInputKind,
  CommandIntentQuestion,
  CommandIntentStatus,
  CommandIntentSubmitter,
  CommandIntentTranslationMeta,
  CommandInterpretation,
} from "./command-intent-types.js";

export interface CommandIntentSubmitInput {
  operationId: string;
  openingHour?: number;
  stage?: IntakeStage;
  seat: SeatId;
  originalText?: string | null;
  candidate?: Record<string, unknown>;
  openQuestions?: Array<string | CommandIntentQuestion | Record<string, unknown>>;
}

export interface CommandIntentUpdateInput {
  operationId: string;
  openingHour?: number;
  intentId: string;
  expectedVersion: number;
  originalText?: string | null;
  candidate?: Record<string, unknown>;
  openQuestions?: Array<string | CommandIntentQuestion | Record<string, unknown>>;
}

export interface CommandTranslationPrepared {
  candidate?: Record<string, unknown>;
  inputCandidate?: Record<string, unknown>;
  candidateSource?: import("./command-intent-types.js").CommandIntentCandidateSource;
  openQuestions: CommandIntentQuestion[];
  translation: CommandIntentTranslationMeta;
}

export interface CommandIntentResult {
  intentId: string;
  version: number;
  status: CommandIntentStatus;
  contentDigest: string;
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  inputKind: import("./command-intent-types.js").CommandIntentStoredInputKind;
  source: CommandIntentSubmitter["source"];
  submittedBy: CommandIntentSubmitter;
  originalText: string | null;
  inputCandidate: Record<string, unknown> | null;
  candidate: Record<string, unknown> | null;
  candidateSource: import("./command-intent-types.js").CommandIntentCandidateSource;
  decisionSource: import("./command-intent-types.js").CommandIntentDecisionSource;
  receiptOnly?: true;
  openQuestions: CommandIntentQuestion[];
  intakeId?: string;
  intakeVersion?: number;
  intakeContentDigest?: string;
  validationErrorCode?: string;
  translationErrorCode?: string;
  translation: CommandIntentTranslationMeta;
  counts: Record<string, number | boolean>;
}

export function intentsOf(round: RoundWorkFile): Record<string, CommandInterpretation> {
  if (!round.commandInterpretations) round.commandInterpretations = {};
  return round.commandInterpretations;
}

export function loadCommandIntent(round: RoundWorkFile, intentId: unknown): CommandInterpretation {
  if (typeof intentId !== "string" || !intentId.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少意图编号");
  }
  const record = intentsOf(round)[intentId];
  if (!record) throw new RuntimeError("UNKNOWN_INTENT", "命令意图不存在", { intentId });
  return record;
}

export function findIntentByIntake(
  round: RoundWorkFile,
  intakeId: string,
): CommandInterpretation | undefined {
  return Object.values(round.commandInterpretations ?? {}).find(
    (item) => item.intakeId === intakeId,
  );
}

export function findIntentsByIntake(
  round: RoundWorkFile,
  intakeId: string,
): CommandInterpretation[] {
  return Object.values(round.commandInterpretations ?? {}).filter(
    (item) => item.intakeId === intakeId,
  );
}

export function nextIntentId(round: RoundWorkFile, stage: IntakeStage, seat: SeatId): string {
  let sequence = round.nextSequence + 1;
  while (true) {
    const id = `intent-H${String(round.openingHour).padStart(3, "0")}-${stage}-${seat.replace(":", "-")}-${sequence}`;
    if (!round.commandInterpretations?.[id]) {
      round.nextSequence = sequence;
      return id;
    }
    sequence += 1;
  }
}

export function normalizeQuestions(input: unknown, fallbackCode?: string): CommandIntentQuestion[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "未决问题必须为数组");
  }
  const output: CommandIntentQuestion[] = [];
  for (const item of input) {
    if (typeof item === "string" && item.trim()) {
      output.push({ text: item.trim(), ...(fallbackCode ? { code: fallbackCode } : {}), blocking: true });
    } else if (
      item &&
      typeof item === "object" &&
      typeof (item as { text?: unknown }).text === "string" &&
      (item as { text: string }).text.trim()
    ) {
      const question = item as CommandIntentQuestion;
      output.push({
        text: question.text.trim(),
        ...(question.code ? { code: question.code } : {}),
        ...(question.blocking === false ? { blocking: false } : { blocking: true }),
      });
    } else {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "未决问题格式无效");
    }
  }
  return output;
}

export function normalizeOriginalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令原话必须为文本");
  }
  const text = value.trim();
  if (!text) return null;
  if (text.length > 8000) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令原话过长");
  }
  return text;
}

export function requireOriginalText(value: unknown): string {
  const text = normalizeOriginalText(value);
  if (!text) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令原话不能为空");
  }
  return text;
}

export function normalizeCandidateInput(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令候选必须为对象");
  }
  return structuredClone(value as Record<string, unknown>);
}

export function inferInputKind(
  originalText: string | null,
  candidate: Record<string, unknown> | null | undefined,
): CommandIntentInputKind {
  if (originalText && candidate) return "combined";
  if (candidate) return "structured";
  return "natural";
}

export function intentContentDigest(input: {
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  originalText: string | null;
  candidate: Record<string, unknown> | null;
  openQuestions: CommandIntentQuestion[];
}): string {
  return digestOf({
    campaignId: input.campaignId,
    openingHour: input.openingHour,
    stage: input.stage,
    seat: input.seat,
    originalText: input.originalText,
    candidate: input.candidate,
    openQuestions: input.openQuestions,
  });
}

export function invalidateLinkedIntake(
  ctx: RunContext,
  round: RoundWorkFile,
  intakeId: string | undefined,
  version: number,
  submitter: CommandIntentSubmitter,
  now: string,
): void {
  if (!intakeId) return;
  const intake = round.intake[intakeId];
  if (!intake || intake.status === "frozen" || intake.status === "withdrawn") return;
  delete intake.confirmation;
  intake.status = "returned";
  intake.returned = {
    returnedBy: { ...submitter.snapshot },
    returnedAt: now,
    reason: "命令意图更新待澄清",
    version: intake.currentVersion,
  };
  intake.updatedAt = now;
  intake.history.push({
    at: now,
    event: "intent_invalidated",
    version: intake.currentVersion,
    participantId: submitter.participantId,
    actor: { ...submitter.snapshot },
    note: `意图版本 ${version} 待澄清`,
  });
}
