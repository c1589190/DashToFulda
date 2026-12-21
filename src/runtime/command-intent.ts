import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireRoundPhase } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import { writeIntakeAction } from "./intake-record.js";
import {
  commandIntentDecisionSource,
  resolveCommandIntentSubmitter,
} from "./command-intent-access.js";
import type { IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import type {
  CommandIntentQuestion,
  CommandIntentStatus,
  CommandInterpretation,
  CommandInterpretationVersion,
} from "./command-intent-types.js";
import type { ActionRecordInput, IntakeRecorder } from "./intake-record.js";
import {
  intentContentDigest,
  intentsOf,
  invalidateLinkedIntake,
  loadCommandIntent,
  nextIntentId,
  inferInputKind,
  normalizeQuestions,
  type CommandIntentResult,
  type CommandTranslationPrepared,
} from "./command-intent-model.js";

export * from "./command-intent-model.js";

export interface PersistIntentParams {
  intentId?: string;
  expectedVersion?: number;
  stage: IntakeStage;
  seat: SeatId;
  originalText: string | null;
  inputKind?: import("./command-intent-types.js").CommandIntentInputKind;
  prepared: CommandTranslationPrepared;
}

export function persistCommandIntent(
  ctx: RunContext,
  round: RoundWorkFile,
  params: PersistIntentParams,
): CommandIntentResult {
  const seat = requireSeatId(params.seat);
  const stage = params.stage;
  requireRoundPhase(round, stage);
  requireSeatControl(ctx, round, stage, seat);
  const originalText = params.originalText;
  if (!originalText && !params.prepared.candidate) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令意图必须包含原话或候选之一");
  }
  const now = ctx.deps.now();
  const intents = intentsOf(round);
  const existing = params.intentId ? loadCommandIntent(round, params.intentId) : undefined;
  if (existing) {
    if (existing.stage !== stage || existing.seat !== seat) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令意图与阶段或席位不一致");
    }
    if (existing.status === "frozen") {
      throw new RuntimeError("INVALID_INTENT_STATE", "已冻结的命令意图不能修改");
    }
    if (typeof params.expectedVersion !== "number") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "修改命令意图必须提供预期版本");
    }
    if (params.expectedVersion !== existing.currentVersion) {
      throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
        expectedVersion: params.expectedVersion,
        currentVersion: existing.currentVersion,
      });
    }
  } else if (params.expectedVersion !== undefined && params.expectedVersion !== 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "新建命令意图不能指定非零预期版本");
  }

  const submitter = resolveCommandIntentSubmitter(ctx, seat);
  const recorder: IntakeRecorder = submitter.recorder;
  const versionNumber = existing ? existing.currentVersion + 1 : 1;
  const inputCandidate = params.prepared.inputCandidate
    ? structuredClone(params.prepared.inputCandidate)
    : null;
  const inputKind =
    params.inputKind ?? inferInputKind(originalText, inputCandidate ?? params.prepared.candidate);
  const candidateSource =
    params.prepared.candidateSource ??
    (inputCandidate
      ? "submitted"
      : params.prepared.translation.status === "skipped"
        ? "submitted"
        : "translated");
  const activeDm = ctx.auth.activeDmParticipantIds(seat)[0];
  const decisionSource = commandIntentDecisionSource(submitter.submitter, activeDm);
  let candidate = params.prepared.candidate ? structuredClone(params.prepared.candidate) : null;
  let openQuestions = normalizeQuestions(
    params.prepared.openQuestions,
    params.prepared.translation.errorCode,
  );
  const linkedIntakeId = existing?.intakeId;
  const existingIntake = existing?.intakeId ? round.intake[existing.intakeId] : undefined;
  let status: CommandIntentStatus = "needs_clarification";
  let validationErrorCode: string | undefined;
  let intakeLink:
    | { intakeId: string; intakeVersion: number; intakeContentDigest: string }
    | undefined;

  const canValidate =
    !!candidate &&
    openQuestions.length === 0 &&
    params.prepared.translation.status !== "failed";
  if (canValidate && candidate) {
    try {
      const recordInput: ActionRecordInput = {
        operationId: `intent:${params.intentId ?? "new"}:v${versionNumber}`,
        openingHour: round.openingHour,
        stage,
        seat,
        ...(existingIntake
          ? { intakeId: existingIntake.intakeId, expectedVersion: existingIntake.currentVersion }
          : {}),
        candidate: candidate as never,
      };
      const recorded = writeIntakeAction(ctx, recordInput, round, recorder);
      candidate = structuredClone(recorded.candidate as Record<string, unknown>);
      intakeLink = {
        intakeId: recorded.intakeId,
        intakeVersion: recorded.version,
        intakeContentDigest: recorded.contentDigest,
      };
      status = "awaiting_confirmation";
      openQuestions = [];
    } catch (error) {
      const runtime = toRuntimeError(error, "INVALID_COMMAND_INTENT");
      validationErrorCode = runtime.code;
      status = "needs_clarification";
      openQuestions = [
        {
          code: validationErrorCode,
          text: `候选未通过命令校验（${validationErrorCode}），请修订后重新提交`,
          blocking: true,
        },
      ];
      invalidateLinkedIntake(
        ctx,
        round,
        existingIntake?.intakeId,
        versionNumber,
        submitter.submitter,
        now,
      );
    }
  } else {
    status = "needs_clarification";
    if (openQuestions.length === 0) {
      const code = validationErrorCode ?? params.prepared.translation.errorCode ?? "NO_CANDIDATE";
      openQuestions = [
        { code, text: "缺少可用的格式化候选，已保留原话等待补充", blocking: true },
      ];
    }
    invalidateLinkedIntake(
      ctx,
      round,
      existingIntake?.intakeId,
      versionNumber,
      submitter.submitter,
      now,
    );
  }

  const contentDigest = intentContentDigest({
    campaignId: ctx.campaign.campaignId,
    openingHour: round.openingHour,
    stage,
    seat,
    originalText,
    candidate,
    openQuestions,
  });
  const version: CommandInterpretationVersion = {
    version: versionNumber,
    inputKind,
    originalText,
    inputCandidate,
    candidate,
    candidateSource,
    decisionSource,
    openQuestions,
    contentDigest,
    status,
    source: submitter.submitter.source,
    submittedBy: submitter.submitter,
    ...(submitter.recorder.delegationId
      ? { delegationId: submitter.recorder.delegationId }
      : {}),
    ...(intakeLink
      ? {
          intakeId: intakeLink.intakeId,
          intakeVersion: intakeLink.intakeVersion,
          intakeContentDigest: intakeLink.intakeContentDigest,
        }
      : {}),
    ...(validationErrorCode ? { validationErrorCode } : {}),
    translation: params.prepared.translation,
    createdAt: now,
    ...(existing ? { basedOnVersion: existing.currentVersion } : {}),
  };
  const intentId = existing?.intentId ?? params.intentId?.trim() ?? nextIntentId(round, stage, seat);
  const historyEvent = existing ? "updated" : "submitted";
  const record: CommandInterpretation =
    existing ??
    {
      intentId,
      campaignId: ctx.campaign.campaignId,
      openingHour: round.openingHour,
      stage,
      seat,
      status,
      currentVersion: versionNumber,
      inputKind,
      originalText,
      inputCandidate,
      candidate,
      candidateSource,
      decisionSource,
      openQuestions,
      contentDigest,
      source: submitter.submitter.source,
      submittedBy: submitter.submitter,
      versions: [],
      ...(intakeLink ? { intakeId: intakeLink.intakeId } : {}),
      ...(linkedIntakeId ? { intakeId: linkedIntakeId } : {}),
      history: [],
      createdAt: now,
      updatedAt: now,
    };
  record.versions.push(version);
  record.status = status;
  record.currentVersion = versionNumber;
  record.inputKind = inputKind;
  record.originalText = originalText;
  record.inputCandidate = inputCandidate;
  record.candidate = candidate;
  record.candidateSource = candidateSource;
  record.decisionSource = decisionSource;
  record.openQuestions = openQuestions;
  record.contentDigest = contentDigest;
  record.source = submitter.submitter.source;
  record.submittedBy = submitter.submitter;
  if (submitter.recorder.delegationId) record.delegationId = submitter.recorder.delegationId;
  if (intakeLink) {
    record.intakeId = intakeLink.intakeId;
    record.intakeVersion = intakeLink.intakeVersion;
    record.intakeContentDigest = intakeLink.intakeContentDigest;
  } else if (linkedIntakeId) {
    record.intakeId = linkedIntakeId;
    delete record.intakeVersion;
    delete record.intakeContentDigest;
  }
  delete record.confirmation;
  delete record.returned;
  record.updatedAt = now;
  record.history.push({
    at: now,
    event: historyEvent,
    version: versionNumber,
    participantId: ctx.auth.participant.id,
    actor: { ...submitter.submitter.snapshot },
  });
  intents[intentId] = record;

  const counts: Record<string, number | boolean> = {
    versions: record.versions.length,
    awaiting: status === "awaiting_confirmation" ? 1 : 0,
    needsClarification: status === "needs_clarification" ? 1 : 0,
    openQuestions: openQuestions.length,
    officialStateChanged: false,
  };
  return {
    intentId: record.intentId,
    version: record.currentVersion,
    status: record.status,
    contentDigest,
    campaignId: record.campaignId,
    openingHour: record.openingHour,
    stage: record.stage,
    seat: record.seat,
    inputKind: record.inputKind,
    source: record.source,
    submittedBy: structuredClone(record.submittedBy),
    originalText: record.originalText,
    inputCandidate: record.inputCandidate ? structuredClone(record.inputCandidate) : null,
    candidate: record.candidate ? structuredClone(record.candidate) : null,
    candidateSource: record.candidateSource,
    decisionSource: structuredClone(record.decisionSource),
    openQuestions: structuredClone(record.openQuestions),
    ...(record.intakeId ? { intakeId: record.intakeId } : {}),
    ...(intakeLink
      ? {
          intakeVersion: intakeLink.intakeVersion,
          intakeContentDigest: intakeLink.intakeContentDigest,
        }
      : {}),
    ...(validationErrorCode ? { validationErrorCode } : {}),
    ...(params.prepared.translation.errorCode
      ? { translationErrorCode: params.prepared.translation.errorCode }
      : {}),
    translation: params.prepared.translation,
    counts,
  };
}

export function markCommandIntentsFrozen(
  round: RoundWorkFile,
  stage: IntakeStage,
  now: string,
): void {
  for (const intent of Object.values(round.commandInterpretations ?? {})) {
    if (intent.stage !== stage) continue;
    if (intent.status !== "confirmed" && intent.status !== "awaiting_confirmation") continue;
    if (!intent.intakeId) continue;
    if (round.intake[intent.intakeId]?.status === "frozen") {
      intent.status = "frozen";
      intent.updatedAt = now;
    }
  }
}
