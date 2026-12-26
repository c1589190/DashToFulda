import { validateSingleOrder } from "../orders/freeze.js";
import { loadOfficialState } from "./core.js";
import type { Actor, OrderCandidate } from "../orders/index.js";
import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import { assertCurrentOrderTactics } from "./order-tactics.js";
import { actorSnapshot } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import { recordImplicitSubmission } from "./deliberation.js";
import {
  assertIntakeLinkForFreeze,
  precheckOldActionConfirm,
  syncIntentFromIntakeConfirm,
  syncIntentFromIntakeReturn,
  syncIntentFromIntakeWithdraw,
} from "./command-intent-link.js";
import type {
  ActorSnapshot,
  IntakeRecord,
  IntakeStage,
} from "./types.js";
import type { CampaignWorkFile } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";

export function hasCurrentConfirmation(campaign: CampaignWorkFile, record: IntakeRecord): boolean {
  const confirmation = record.confirmation;
  return !!confirmation && campaign.appointments.some((item) =>
    item.appointmentId === confirmation.appointmentId && item.status === "active" &&
    item.role === "dm" && item.seat === record.seat && item.participantId === confirmation.confirmedBy.id &&
    campaign.participants[item.participantId]?.status === "active",
  );
}

export * from "./intake-build.js";
export * from "./intake-record.js";
function loadIntake(round: RoundWorkFile, intakeId: unknown): IntakeRecord {
  if (typeof intakeId !== "string" || !round.intake[intakeId]) {
    throw new RuntimeError("UNKNOWN_INTAKE", "行动记录不存在");
  }
  return round.intake[intakeId]!;
}

function requireEntityVersion(record: IntakeRecord, expectedVersion: unknown): void {
  if (typeof expectedVersion !== "number") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "必须提供预期版本");
  }
  if (expectedVersion !== record.currentVersion) {
    throw new RuntimeError("VERSION_CONFLICT", "行动版本已改变", {
      expectedVersion,
      currentVersion: record.currentVersion,
    });
  }
}

export interface ActionConfirmInput {
  operationId: string;
  openingHour?: number;
  intakeId: string;
  expectedVersion: number;
  candidateVersion?: number;
  contentDigest?: string;
}

export function confirmIntakeActionCore(ctx: RunContext, input: ActionConfirmInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  const seat = record.seat;
  if (!ctx.auth.dmSeats.has(seat)) {
    if (ctx.auth.roles.has("ga") || ctx.auth.delegationFor("action.record", seat)) {
      throw new RuntimeError("GA_CANNOT_CONFIRM", "GA 无权确认玩家行动");
    }
    throw new RuntimeError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以确认行动");
  }
  requireSeatControl(ctx, round, record.stage, seat);
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) throw new RuntimeError("UNAUTHORIZED_CONFIRMATION", "DM 任职无效");
  const takeover = record.status === "confirmed" && record.confirmation?.appointmentId !== appointment.appointmentId;
  if (record.status !== "awaiting_confirmation" && !takeover) {
    throw new RuntimeError("INVALID_INTAKE_STATE", "当前行动状态不能确认", {
      status: record.status,
    });
  }
  requireEntityVersion(record, input.expectedVersion);
  const current = record.versions.find((item) => item.version === record.currentVersion);
  if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "行动当前版本缺失");
  if (input.candidateVersion !== undefined && input.candidateVersion !== record.currentVersion) {
    throw new RuntimeError("STALE_CONFIRMATION", "确认引用的行动版本已过期");
  }
  if (input.contentDigest !== undefined && input.contentDigest !== current.contentDigest) {
    throw new RuntimeError("STALE_CONFIRMATION", "确认绑定的行动内容摘要不一致");
  }
  const now = ctx.deps.now();
  const actor: Actor = { id: ctx.auth.participant.id, role: "dm", seat };
  if (record.stage === "orders") {
    const candidate = current.candidate as unknown as OrderCandidate;
    const state = loadOfficialState(ctx.deps.saveDir);
    validateSingleOrder(candidate, state);
    assertCurrentOrderTactics(ctx, state, candidate);
  }
  record.confirmation = {
    candidateId: record.candidateId,
    confirmedBy: { ...actor },
    decision: "confirm",
    confirmedAt: now,
    candidateVersion: record.currentVersion,
    contentDigest: current.contentDigest,
    participantId: ctx.auth.participant.id,
    appointmentId: appointment.appointmentId,
  };
  record.status = "confirmed";
  delete record.returned;
  record.updatedAt = now;
  record.history.push({
    at: now,
    event: "confirmed",
    version: record.currentVersion,
    participantId: ctx.auth.participant.id,
    actor: actorSnapshot(ctx, "dm", seat, undefined),
  });
  recordImplicitSubmission(ctx, round, record.stage, seat);
  return {
    intakeId: record.intakeId,
    seat,
    status: record.status,
    version: record.currentVersion,
    contentDigest: current.contentDigest,
    confirmedAt: now,
    confirmedBy: actor.id,
    counts: { confirmed: 1 },
  };
}

export function confirmIntakeAction(ctx: RunContext, input: ActionConfirmInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  precheckOldActionConfirm(round, record);
  const result = confirmIntakeActionCore(ctx, input, round);
  syncIntentFromIntakeConfirm(ctx, round, record);
  return result;
}

export interface ActionReturnInput {
  operationId: string;
  openingHour?: number;
  intakeId: string;
  expectedVersion: number;
  reason?: string;
}

export function returnIntakeActionCore(ctx: RunContext, input: ActionReturnInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  ctx.auth.require("action.return", { seat: record.seat });
  if (record.status !== "awaiting_confirmation" && record.status !== "confirmed") {
    throw new RuntimeError("INVALID_INTAKE_STATE", "当前行动状态不能退回", {
      status: record.status,
    });
  }
  requireEntityVersion(record, input.expectedVersion);
  const now = ctx.deps.now();
  record.status = "returned";
  delete record.confirmation;
  record.returned = {
    returnedBy: {
      participantId: ctx.auth.participant.id,
      actorId: ctx.auth.participant.id,
      role: ctx.auth.roles.has("host") ? "host" : "gm",
    },
    returnedAt: now,
    ...(input.reason ? { reason: input.reason } : {}),
    version: record.currentVersion,
  };
  record.updatedAt = now;
  record.history.push({
    at: now,
    event: "returned",
    version: record.currentVersion,
    participantId: ctx.auth.participant.id,
    ...(input.reason ? { note: input.reason } : {}),
  });
  return {
    intakeId: record.intakeId,
    seat: record.seat,
    status: record.status,
    version: record.currentVersion,
    returnedAt: now,
    counts: { returned: 1 },
  };
}

export function returnIntakeAction(ctx: RunContext, input: ActionReturnInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  const result = returnIntakeActionCore(ctx, input, round);
  syncIntentFromIntakeReturn(ctx, round, record);
  return result;
}

export interface ActionWithdrawInput {
  operationId: string;
  openingHour?: number;
  intakeId: string;
  expectedVersion: number;
  reason?: string;
}

export function withdrawIntakeActionCore(ctx: RunContext, input: ActionWithdrawInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  ctx.auth.require("action.withdraw", { seat: record.seat });
  if (!ctx.auth.host) requireSeatControl(ctx, round, record.stage, record.seat);
  if (
    record.status === "frozen" ||
    record.status === "withdrawn"
  ) {
    throw new RuntimeError("INVALID_INTAKE_STATE", "当前行动状态不能撤回", {
      status: record.status,
    });
  }
  requireEntityVersion(record, input.expectedVersion);
  const now = ctx.deps.now();
  record.status = "withdrawn";
  delete record.confirmation;
  record.withdrawal = {
    withdrawnBy: actorSnapshot(
      ctx,
      ctx.auth.host ? "host" : ctx.auth.dmSeats.has(record.seat) ? "dm" : "ga",
      record.seat,
      ctx.auth.delegationFor("action.withdraw", record.seat)?.delegationId,
    ),
    withdrawnAt: now,
    ...(input.reason ? { reason: input.reason } : {}),
    version: record.currentVersion,
  };
  record.updatedAt = now;
  record.history.push({
    at: now,
    event: "withdrawn",
    version: record.currentVersion,
    participantId: ctx.auth.participant.id,
    ...(input.reason ? { note: input.reason } : {}),
  });
  return {
    intakeId: record.intakeId,
    seat: record.seat,
    status: record.status,
    version: record.currentVersion,
    withdrawnAt: now,
    counts: { withdrawn: 1 },
  };
}

export function withdrawIntakeAction(ctx: RunContext, input: ActionWithdrawInput, round: RoundWorkFile) {
  const record = loadIntake(round, input.intakeId);
  const result = withdrawIntakeActionCore(ctx, input, round);
  syncIntentFromIntakeWithdraw(ctx, round, record);
  return result;
}

export function intakeCandidates(
  ctx: RunContext,
  round: RoundWorkFile,
  stage: IntakeStage,
): {
  candidates: Array<Record<string, unknown>>;
  confirmations: Array<{
    candidateId: string;
    confirmedBy: Actor;
    decision: "confirm";
    confirmedAt: string;
    candidateVersion: number;
    contentDigest: string;
  }>;
} {
  const candidates: Array<Record<string, unknown>> = [];
  const confirmations: Array<{
    candidateId: string;
    confirmedBy: Actor;
    decision: "confirm";
    confirmedAt: string;
    candidateVersion: number;
    contentDigest: string;
  }> = [];
  const records = Object.values(round.intake).filter((item) => item.stage === stage);
  for (const seat of ctx.auth.roster) {
    const active = records.filter((item) => item.seat === seat && item.status !== "withdrawn");
    if (active.length === 0) {
      throw new RuntimeError(
        stage === "recon" ? "MISSING_SEAT_DECISION" : "MISSING_SEAT_DECISION",
        "存在尚未提交决定的指挥席",
        { seat },
      );
    }
    for (const record of active) {
      if (record.status === "confirmed" || record.status === "frozen") {
        assertIntakeLinkForFreeze(round, record);
      }
      if (record.status !== "confirmed" && record.status !== "frozen") {
        throw new RuntimeError("INTAKE_NOT_CONFIRMED", "存在尚未确认或已退回的行动", {
          seat,
          intakeId: record.intakeId,
          status: record.status,
        });
      }
      const current = record.versions.find((item) => item.version === record.currentVersion);
      if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "行动当前版本缺失");
      const confirmation = record.confirmation;
      if (!confirmation) {
        throw new RuntimeError("INTAKE_NOT_CONFIRMED", "行动缺少确认记录", { intakeId: record.intakeId });
      }
      if (!hasCurrentConfirmation(ctx.campaign, record)) {
        throw new RuntimeError("STALE_CONFIRMATION", "确认人任职已失效，请在任 DM 重新确认", {
          seat, intakeId: record.intakeId,
        });
      }
      if (
        confirmation.candidateVersion !== current.version ||
        confirmation.contentDigest !== current.contentDigest
      ) {
        throw new RuntimeError("STALE_CONFIRMATION", "行动确认与当前版本不一致", {
          intakeId: record.intakeId,
        });
      }
      if (stage === "recon" && seatSide(seat) === undefined) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
      }
      candidates.push(structuredClone(current.candidate));
      confirmations.push({
        candidateId: record.candidateId,
        confirmedBy: { ...confirmation.confirmedBy },
        decision: "confirm",
        confirmedAt: confirmation.confirmedAt,
        candidateVersion: confirmation.candidateVersion,
        contentDigest: confirmation.contentDigest,
      });
    }
  }
  return { candidates, confirmations };
}

export function markIntakeFrozen(
  round: RoundWorkFile,
  stage: IntakeStage,
  digest: string,
  now: string,
): void {
  for (const record of Object.values(round.intake)) {
    if (record.stage !== stage) continue;
    if (record.status !== "confirmed" && record.status !== "frozen") continue;
    record.status = "frozen";
    record.frozen = {
      candidateId: record.candidateId,
      version: record.currentVersion,
      contentDigest:
        record.versions.find((item) => item.version === record.currentVersion)?.contentDigest ?? "",
      frozenDigest: digest,
    };
    record.updatedAt = now;
  }
}
