import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { IntakeRecord } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import type {
  CommandIntentDecisionSource,
  CommandIntentSource,
  CommandIntentSubmitter,
  CommandInterpretation,
  CommandInterpretationVersion,
} from "./command-intent-types.js";
import {
  findIntentsByIntake,
  intentContentDigest,
  inferInputKind,
} from "./command-intent-model.js";
import type { IntakeRecorder } from "./intake-record.js";

export interface IntentIntakeLinkState {
  state: "none" | "valid" | "conflict";
  intent?: CommandInterpretation;
  intake?: IntakeRecord;
  reason?: string;
}

function intakeCurrentDigest(intake: IntakeRecord): string | undefined {
  return intake.versions.find((item) => item.version === intake.currentVersion)?.contentDigest;
}

export function inspectIntentIntakeLink(
  round: RoundWorkFile,
  intent: CommandInterpretation,
): IntentIntakeLinkState {
  if (!intent.intakeId) return { state: "none", intent };
  const linkedIntents = findIntentsByIntake(round, intent.intakeId);
  if (linkedIntents.length > 1) {
    return { state: "conflict", intent, reason: "AMBIGUOUS_INTENT_LINK" };
  }
  const intake = round.intake[intent.intakeId];
  if (!intake) return { state: "conflict", intent, reason: "MISSING_INTAKE_LINK" };
  const current = intent.versions.find((item) => item.version === intent.currentVersion);
  if (!current) return { state: "conflict", intent, intake, reason: "MISSING_CURRENT_VERSION" };
  if (
    current.intakeId !== intake.intakeId ||
    current.intakeVersion !== intake.currentVersion ||
    current.intakeContentDigest !== intakeCurrentDigest(intake)
  ) {
    return { state: "conflict", intent, intake, reason: "STALE_INTENT_INTAKE_LINK" };
  }
  const statusPair: Record<string, readonly string[]> = {
    awaiting_confirmation: ["awaiting_confirmation"],
    confirmed: ["confirmed"],
    frozen: ["frozen"],
    returned: ["returned", "needs_clarification"],
    withdrawn: ["withdrawn"],
    needs_clarification: ["returned", "needs_clarification"],
  };
  if (!statusPair[intake.status]?.includes(intent.status)) {
    return { state: "conflict", intent, intake, reason: "INTENT_INTAKE_STATUS_MISMATCH" };
  }
  if (intake.status === "confirmed" || intake.status === "frozen") {
    const confirmation = intent.confirmation;
    const intakeConfirmation = intake.confirmation;
    if (
      !confirmation ||
      !intakeConfirmation ||
      confirmation.intentVersion !== current.version ||
      confirmation.contentDigest !== current.contentDigest ||
      confirmation.intakeVersion !== intake.currentVersion ||
      confirmation.intakeContentDigest !== intakeConfirmation.contentDigest ||
      confirmation.appointmentId !== intakeConfirmation.appointmentId
    ) {
      return { state: "conflict", intent, intake, reason: "CONFIRMATION_MISMATCH" };
    }
  }
  return { state: "valid", intent, intake };
}

export function assertSingleIntentForIntakeLink(
  round: RoundWorkFile,
  intakeId: string,
): CommandInterpretation | undefined {
  const linked = findIntentsByIntake(round, intakeId);
  if (linked.length > 1) {
    throw new RuntimeError("AMBIGUOUS_INTENT_LINK", "同一行动关联了多个命令意图", {
      intakeId,
    });
  }
  return linked[0];
}

export function precheckOldActionConfirm(
  round: RoundWorkFile,
  intake: IntakeRecord,
): CommandInterpretation | undefined {
  const intent = assertSingleIntentForIntakeLink(round, intake.intakeId);
  if (!intent) return undefined;
  const link = inspectIntentIntakeLink(round, intent);
  if (link.state !== "valid") {
    throw new RuntimeError("STALE_CONFIRMATION", "命令意图与关联行动版本或摘要不一致", {
      intakeId: intake.intakeId,
      intentId: intent.intentId,
      reason: link.reason,
    });
  }
  if (intent.status !== "awaiting_confirmation" && intent.status !== "confirmed") {
    throw new RuntimeError("INVALID_INTENT_STATE", "当前命令意图状态不能确认", {
      status: intent.status,
    });
  }
  return intent;
}

export function assertIntakeLinkForFreeze(round: RoundWorkFile, intake: IntakeRecord): void {
  const intent = assertSingleIntentForIntakeLink(round, intake.intakeId);
  if (!intent) return;
  const link = inspectIntentIntakeLink(round, intent);
  if (link.state !== "valid") {
    throw new RuntimeError("INTENT_INTAKE_CONFLICT", "命令意图与关联行动状态冲突，禁止冻结", {
      intakeId: intake.intakeId,
      intentId: intent.intentId,
      reason: link.reason,
    });
  }
  if (intake.status === "confirmed" && intent.status !== "confirmed") {
    throw new RuntimeError("INTENT_INTAKE_CONFLICT", "命令意图尚未确认，禁止冻结关联行动", {
      intakeId: intake.intakeId,
      intentId: intent.intentId,
    });
  }
  if (intake.status === "frozen" && intent.status !== "frozen") {
    throw new RuntimeError("INTENT_INTAKE_CONFLICT", "命令意图冻结状态不一致", {
      intakeId: intake.intakeId,
      intentId: intent.intentId,
    });
  }
}

function recorderSubmitter(
  ctx: RunContext,
  seat: SeatId,
  recorder: IntakeRecorder,
): { submitter: CommandIntentSubmitter; decisionSource: CommandIntentDecisionSource } {
  const now = ctx.deps.now();
  const kind = ctx.auth.participant.kind;
  const role = recorder.actor.role === "dm" ? "dm" : "ga";
  const source: CommandIntentSource =
    role === "dm" ? (kind === "agent" ? "dm_agent" : "dm") : "ga";
  const snapshot = { ...recorder.snapshot };
  if (!snapshot.sourceParticipantId) {
    const activeDm = ctx.auth.activeDmParticipantIds(seat)[0];
    if (activeDm) snapshot.sourceParticipantId = activeDm;
  }
  const submitter: CommandIntentSubmitter = {
    participantId: ctx.auth.participant.id,
    participantKind: kind,
    role,
    seat,
    ...(recorder.delegationId ? { delegationId: recorder.delegationId } : {}),
    source,
    recordedAt: now,
    snapshot,
  };
  const decisionSource: CommandIntentDecisionSource =
    role === "dm"
      ? { source, verified: true, participantId: ctx.auth.participant.id }
      : {
          source: "unknown",
          verified: false,
          ...(snapshot.sourceParticipantId
            ? { participantId: snapshot.sourceParticipantId }
            : {}),
        };
  return { submitter, decisionSource };
}

/** 旧 action_record 修改关联行动时，同步生成新的意图版本并清除旧确认。 */
export function syncIntentFromIntakeMutation(
  ctx: RunContext,
  round: RoundWorkFile,
  intake: IntakeRecord,
  recorder: IntakeRecorder,
  rawCandidate: Record<string, unknown>,
): void {
  const intent = assertSingleIntentForIntakeLink(round, intake.intakeId);
  if (!intent) return;
  if (intent.status === "frozen" || intake.status === "frozen") {
    throw new RuntimeError("INVALID_INTENT_STATE", "已冻结的命令意图不能修改");
  }
  const current = intake.versions.find((item) => item.version === intake.currentVersion);
  if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "行动当前版本缺失");
  const now = ctx.deps.now();
  const { submitter, decisionSource } = recorderSubmitter(ctx, intake.seat, recorder);
  const versionNumber = intent.currentVersion + 1;
  const originalText = intent.originalText ?? null;
  const inputCandidate = structuredClone(rawCandidate);
  const candidate = structuredClone(current.candidate);
  const inputKind = inferInputKind(originalText, inputCandidate);
  const contentDigest = intentContentDigest({
    campaignId: intent.campaignId,
    openingHour: intent.openingHour,
    stage: intent.stage,
    seat: intent.seat,
    originalText,
    candidate,
    openQuestions: [],
  });
  const version: CommandInterpretationVersion = {
    version: versionNumber,
    inputKind,
    originalText,
    inputCandidate,
    candidate,
    candidateSource: "manual_revision",
    decisionSource,
    openQuestions: [],
    contentDigest,
    status: "awaiting_confirmation",
    source: submitter.source,
    submittedBy: submitter,
    ...(submitter.delegationId ? { delegationId: submitter.delegationId } : {}),
    intakeId: intake.intakeId,
    intakeVersion: intake.currentVersion,
    intakeContentDigest: current.contentDigest,
    translation: { status: "skipped" },
    createdAt: now,
    basedOnVersion: intent.currentVersion,
  };
  intent.versions.push(version);
  intent.currentVersion = versionNumber;
  intent.inputKind = inputKind;
  intent.originalText = originalText;
  intent.inputCandidate = inputCandidate;
  intent.candidate = candidate;
  intent.candidateSource = "manual_revision";
  intent.decisionSource = decisionSource;
  intent.openQuestions = [];
  intent.contentDigest = contentDigest;
  intent.status = "awaiting_confirmation";
  intent.source = submitter.source;
  intent.submittedBy = submitter;
  if (submitter.delegationId) intent.delegationId = submitter.delegationId;
  intent.intakeId = intake.intakeId;
  intent.intakeVersion = intake.currentVersion;
  intent.intakeContentDigest = current.contentDigest;
  delete intent.confirmation;
  delete intent.returned;
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "revised_via_action",
    version: versionNumber,
    participantId: ctx.auth.participant.id,
    actor: { ...recorder.snapshot },
  });
}

export function syncIntentFromIntakeConfirm(
  ctx: RunContext,
  round: RoundWorkFile,
  intake: IntakeRecord,
): void {
  const intent = assertSingleIntentForIntakeLink(round, intake.intakeId);
  if (!intent) return;
  const current = intake.versions.find((item) => item.version === intake.currentVersion);
  const confirmation = intake.confirmation;
  if (!current || !confirmation) return;
  const now = ctx.deps.now();
  intent.confirmation = {
    intentVersion: intent.currentVersion,
    contentDigest: intent.contentDigest,
    confirmedBy: { id: confirmation.confirmedBy.id, role: "dm", seat: intake.seat },
    confirmedAt: confirmation.confirmedAt,
    participantId: confirmation.participantId,
    appointmentId: confirmation.appointmentId,
    intakeId: intake.intakeId,
    intakeVersion: intake.currentVersion,
    intakeContentDigest: current.contentDigest,
  };
  intent.status = "confirmed";
  delete intent.returned;
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "confirmed_via_action",
    version: intent.currentVersion,
    participantId: confirmation.participantId,
    actor: { ...confirmation.confirmedBy, participantId: confirmation.participantId },
  });
}

export function syncIntentFromIntakeReturn(
  ctx: RunContext,
  round: RoundWorkFile,
  intake: IntakeRecord,
): void {
  const intent = assertSingleIntentForIntakeLink(round, intake.intakeId);
  if (!intent) return;
  if (intent.status === "frozen" || intent.status === "withdrawn") return;
  const now = ctx.deps.now();
  delete intent.confirmation;
  intent.status = "returned";
  intent.returned = {
    returnedBy: { ...(intake.returned?.returnedBy ?? { participantId: ctx.auth.participant.id, role: ctx.auth.host ? "host" : "gm" }) },
    returnedAt: intake.returned?.returnedAt ?? now,
    ...(intake.returned?.reason ? { reason: intake.returned.reason } : {}),
    version: intent.currentVersion,
  };
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "returned_via_action",
    version: intent.currentVersion,
    participantId: ctx.auth.participant.id,
    ...(intake.returned?.reason ? { note: intake.returned.reason } : {}),
  });
}

export function syncIntentFromIntakeWithdraw(
  ctx: RunContext,
  round: RoundWorkFile,
  intake: IntakeRecord,
): void {
  const intents = findIntentsByIntake(round, intake.intakeId);
  if (intents.length > 1) {
    throw new RuntimeError("AMBIGUOUS_INTENT_LINK", "同一行动关联了多个命令意图", {
      intakeId: intake.intakeId,
    });
  }
  const intent = intents[0];
  if (!intent) return;
  if (intent.status === "frozen" || intent.status === "withdrawn") return;
  const now = ctx.deps.now();
  intent.status = "withdrawn";
  delete intent.confirmation;
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "withdrawn_via_action",
    version: intent.currentVersion,
    participantId: ctx.auth.participant.id,
    ...(intake.withdrawal?.reason ? { note: intake.withdrawal.reason } : {}),
  });
}
