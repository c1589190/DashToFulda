import { digestOf } from "../storage/digest.js";
import type { SeatId } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import {
  orderCandidateContentDigest,
  prepareCandidate,
  type Actor,
  type OrderAction,
  type OrderCandidate,
  type OrderKind,
  type PublicIntent,
  type ReportCitation,
  type TransferInstruction,
} from "../orders/index.js";
import {
  prepareReconCandidate,
  reconCandidateContentDigest,
  type ReconAreaRequest,
  type ReconConstraintsInput,
  type ReconForceInput,
  type ReconMethod,
} from "../reconnaissance/index.js";
import type { RunContext } from "./core.js";
import {
  actorSnapshot,
  buildOrderCandidate,
  buildReconCandidate,
  nextIntakeId,
  resolveRecorder,
  versionDigest,
  type OrderActionCandidateInput,
  type ReconActionCandidateInput,
} from "./intake-build.js";
import { loadOfficialState, requireSeatId } from "./core.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import { syncIntentFromIntakeMutation } from "./command-intent-link.js";
import { RuntimeError } from "./errors.js";
import type {
  ActorSnapshot,
  IntakeHistoryEntry,
  IntakeRecord,
  IntakeStage,
  IntakeVersion,
} from "./types.js";
import type { RoundWorkFile } from "./work-types.js";

export interface ActionRecordInput {
  operationId: string;
  openingHour?: number;
  stage: IntakeStage;
  seat: SeatId;
  intakeId?: string;
  expectedVersion?: number;
  candidate: OrderActionCandidateInput | ReconActionCandidateInput;
}

export interface IntakeRecorder {
  actor: Actor;
  snapshot: ActorSnapshot;
  delegationId?: string;
}

export function recordIntakeAction(ctx: RunContext, input: ActionRecordInput, round: RoundWorkFile) {
  const seat = requireSeatId(input.seat);
  if (input.stage !== "recon" && input.stage !== "orders") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "行动阶段无效");
  }
  requireSeatControl(ctx, round, input.stage, seat);
  const recorder = resolveRecorder(ctx, seat);
  const written = writeIntakeAction(ctx, input, round, recorder);
  const record = round.intake[written.intakeId];
  if (record) {
    syncIntentFromIntakeMutation(
      ctx,
      round,
      record,
      recorder,
      input.candidate as unknown as Record<string, unknown>,
    );
  }
  return written;
}

/** 供命令意图链路使用：提交来源已由上层校验并记录，不改变正式行动格式。 */
export function writeIntakeAction(
  ctx: RunContext,
  input: ActionRecordInput,
  round: RoundWorkFile,
  recorder: IntakeRecorder,
) {
  const seat = requireSeatId(input.seat);
  if (input.stage !== "recon" && input.stage !== "orders") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "行动阶段无效");
  }
  const now = ctx.deps.now();
  const existing = input.intakeId ? round.intake[input.intakeId] : undefined;
  if (existing) {
    if (existing.stage !== input.stage || existing.seat !== seat) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "行动记录与阶段或席位不一致");
    }
    if (existing.status === "frozen") {
      throw new RuntimeError("INVALID_INTAKE_STATE", "已冻结的行动不能修改");
    }
    if (input.expectedVersion === undefined) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "修改行动必须提供预期版本");
    }
    if (input.expectedVersion !== existing.currentVersion) {
      throw new RuntimeError("VERSION_CONFLICT", "行动版本已改变", {
        expectedVersion: input.expectedVersion,
        currentVersion: existing.currentVersion,
      });
    }
  } else if (input.intakeId && round.intake[input.intakeId]) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "行动编号已被占用");
  } else if (input.expectedVersion !== undefined && input.expectedVersion !== 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "新建行动不能指定非零预期版本");
  }
  const version = existing ? existing.currentVersion + 1 : 1;
  const candidate =
    input.stage === "orders"
      ? (buildOrderCandidate(
          ctx,
          round,
          seat,
          existing,
          input.candidate as OrderActionCandidateInput,
          recorder.actor,
          version,
        ) as unknown as Record<string, unknown>)
      : buildReconCandidate(
          ctx,
          round,
          seat,
          existing,
          input.candidate as ReconActionCandidateInput,
          recorder.actor,
          version,
        );
  const contentDigest = versionDigest(input.stage, candidate);
  const intakeId = existing?.intakeId ?? input.intakeId?.trim() ?? nextIntakeId(round, input.stage, seat);
  const record: IntakeRecord =
    existing ??
    {
      intakeId,
      campaignId: ctx.campaign.campaignId,
      openingHour: round.openingHour,
      stage: input.stage,
      seat,
      status: "awaiting_confirmation",
      currentVersion: 0,
      candidateId: String(candidate.id),
      versions: [],
      preparedByParticipantId: ctx.auth.participant.id,
      ...(recorder.delegationId ? { delegationId: recorder.delegationId } : {}),
      activeDmParticipantIds: ctx.auth.activeDmParticipantIds(seat),
      history: [],
      createdAt: now,
      updatedAt: now,
    };
  const entry: IntakeVersion = {
    version,
    contentDigest,
    candidate,
    createdAt: now,
    actor: { ...recorder.actor },
    actorSnapshot: { ...recorder.snapshot },
    ...(existing ? { basedOnVersion: existing.currentVersion } : {}),
  };
  record.versions.push(entry);
  record.currentVersion = version;
  record.candidateId = String(candidate.id);
  record.status = "awaiting_confirmation";
  delete record.confirmation;
  delete record.returned;
  delete record.withdrawal;
  delete record.frozen;
  record.preparedByParticipantId = ctx.auth.participant.id;
  if (recorder.delegationId) record.delegationId = recorder.delegationId;
  record.activeDmParticipantIds = ctx.auth.activeDmParticipantIds(seat);
  record.updatedAt = now;
  const historyEntry: IntakeHistoryEntry = {
    at: now,
    event: "recorded",
    version,
    participantId: ctx.auth.participant.id,
    actor: { ...recorder.snapshot },
    ...(recorder.delegationId ? { delegationId: recorder.delegationId } : {}),
  };
  record.history.push(historyEntry);
  round.intake[intakeId] = record;
  return {
    intakeId,
    candidateId: record.candidateId,
    stage: record.stage,
    seat: record.seat,
    status: record.status,
    version: record.currentVersion,
    contentDigest,
    candidate,
    counts: { versions: record.versions.length, reconItems: input.stage === "recon" ? 1 : 0 },
  };
}
