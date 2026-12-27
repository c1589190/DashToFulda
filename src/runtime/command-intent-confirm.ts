import { requireApproval } from './external-review.js';
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import { actorSnapshot } from "./intake-build.js";
import {
  confirmIntakeActionCore,
  returnIntakeActionCore,
} from "./intake.js";
import { requireRoundPhase } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import {
  assertSingleIntentForIntakeLink,
  inspectIntentIntakeLink,
} from "./command-intent-link.js";
import { loadCommandIntent } from "./command-intent.js";
import type { RoundWorkFile } from "./work-types.js";
import type { CommandIntentConfirmation } from "./command-intent-types.js";

export interface CommandIntentConfirmInput {
  operationId: string;
  openingHour?: number;
  intentId: string;
  expectedVersion: number;
  intentVersion?: number;
  contentDigest?: string;
}

export function confirmCommandIntent(
  ctx: RunContext,
  input: CommandIntentConfirmInput,
  round: RoundWorkFile,
) {
  const intent = loadCommandIntent(round, input.intentId);
  const seat = intent.seat;
  if (!ctx.auth.dmSeats.has(seat)) {
    if (
      ctx.auth.roles.has("ga") ||
      ctx.auth.delegationFor("action.record", seat) !== undefined
    ) {
      throw new RuntimeError("GA_CANNOT_CONFIRM", "GA 无权确认玩家命令意图");
    }
    throw new RuntimeError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以确认命令意图");
  }
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) throw new RuntimeError("UNAUTHORIZED_CONFIRMATION", "DM 任职无效");
  requireRoundPhase(round, intent.stage);
  requireSeatControl(ctx, round, intent.stage, seat);
  if (typeof input.expectedVersion !== "number") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "确认命令意图必须提供预期版本");
  }
  if (input.expectedVersion !== intent.currentVersion) {
    throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
      expectedVersion: input.expectedVersion,
      currentVersion: intent.currentVersion,
    });
  }
  const current = intent.versions.find((item) => item.version === intent.currentVersion);
  if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "命令意图当前版本缺失");
  if (input.intentVersion !== undefined && input.intentVersion !== current.version) {
    throw new RuntimeError("STALE_CONFIRMATION", "确认引用的意图版本已过期", {
      intentVersion: input.intentVersion,
      currentVersion: current.version,
    });
  }
  let assessmentId:string|undefined;
  if(ctx.campaign.externalCommand) {
    if(input.contentDigest!==current.contentDigest || input.intentVersion!==current.version) throw new RuntimeError('VERSION_CONFLICT','请确认当前版本及摘要');
    assessmentId=requireApproval(ctx,round,intent).assessmentId;
  }
  if (input.contentDigest !== undefined && input.contentDigest !== current.contentDigest) {
    throw new RuntimeError("STALE_CONFIRMATION", "确认绑定的意图摘要不一致");
  }
  const takeover =
    intent.status === "confirmed" &&
    intent.confirmation?.appointmentId !== appointment.appointmentId;
  if (intent.status !== "awaiting_confirmation" && !takeover) {
    throw new RuntimeError("INVALID_INTENT_STATE", "当前命令意图状态不能确认", {
      status: intent.status,
    });
  }
  if (!current.intakeId || !current.intakeVersion || !current.intakeContentDigest) {
    throw new RuntimeError("INVALID_INTENT_STATE", "命令意图尚未关联有效行动候选", {
      status: intent.status,
    });
  }
  if (intent.intakeId) {
    const linkedIntent = assertSingleIntentForIntakeLink(round, intent.intakeId);
    if (linkedIntent && linkedIntent.intentId !== intent.intentId) {
      throw new RuntimeError("AMBIGUOUS_INTENT_LINK", "同一行动关联了多个命令意图", {
        intakeId: intent.intakeId,
      });
    }
    const link = inspectIntentIntakeLink(round, intent);
    if (link.state !== "valid") {
      throw new RuntimeError("STALE_CONFIRMATION", "命令意图与关联行动状态不一致", {
        intentId: intent.intentId,
        reason: link.reason,
      });
    }
  }
  const linked = round.intake[current.intakeId];
  if (!linked || linked.currentVersion !== current.intakeVersion) {
    throw new RuntimeError("STALE_CONFIRMATION", "关联行动候选版本已改变");
  }
  if (
    linked.status !== "awaiting_confirmation" &&
    !(linked.status === "confirmed" && takeover)
  ) {
    throw new RuntimeError("STALE_CONFIRMATION", "关联行动候选状态不能确认");
  }
  if (
    linked.versions.find((item) => item.version === linked.currentVersion)?.contentDigest !==
    current.intakeContentDigest
  ) {
    throw new RuntimeError("STALE_CONFIRMATION", "关联行动候选摘要与意图版本不一致");
  }
  const confirmed = confirmIntakeActionCore(
    ctx,
    {
      operationId: input.operationId,
      openingHour: round.openingHour,
      intakeId: linked.intakeId,
      expectedVersion: linked.currentVersion,
      candidateVersion: linked.currentVersion,
      contentDigest: current.intakeContentDigest,
    },
    round,
  );
  const now = ctx.deps.now();
  const confirmation: CommandIntentConfirmation = {
    intentVersion: current.version,
    contentDigest: current.contentDigest,
    ...(assessmentId ? {assessmentId}:{}),
    confirmedBy: { id: ctx.auth.participant.id, role: "dm", seat },
    confirmedAt: now,
    participantId: ctx.auth.participant.id,
    appointmentId: appointment.appointmentId,
    intakeId: linked.intakeId,
    intakeVersion: confirmed.version,
    intakeContentDigest: confirmed.contentDigest,
  };
  intent.confirmation = confirmation;
  intent.status = "confirmed";
  delete intent.returned;
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "confirmed",
    version: current.version,
    participantId: ctx.auth.participant.id,
    actor: actorSnapshot(ctx, "dm", seat),
  });
  return {
    intentId: intent.intentId,
    seat,
    stage: intent.stage,
    status: intent.status,
    version: current.version,
    contentDigest: current.contentDigest,
    intentVersion: current.version,
    intakeId: linked.intakeId,
    intakeVersion: confirmed.version,
    intakeContentDigest: confirmed.contentDigest,
    confirmedAt: now,
    confirmedBy: ctx.auth.participant.id,
    counts: { confirmed: 1, versions: intent.versions.length },
  };
}

export interface CommandIntentReturnInput {
  operationId: string;
  openingHour?: number;
  intentId: string;
  expectedVersion: number;
  reason?: string;
}

export function returnCommandIntent(
  ctx: RunContext,
  input: CommandIntentReturnInput,
  round: RoundWorkFile,
) {
  const intent = loadCommandIntent(round, input.intentId);
  ctx.auth.require("action.return", { seat: intent.seat });
  if (intent.status === "frozen" || intent.status === "withdrawn") {
    throw new RuntimeError("INVALID_INTENT_STATE", "当前命令意图状态不能退回", {
      status: intent.status,
    });
  }
  if (typeof input.expectedVersion !== "number") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "退回命令意图必须提供预期版本");
  }
  if (input.expectedVersion !== intent.currentVersion) {
    throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
      expectedVersion: input.expectedVersion,
      currentVersion: intent.currentVersion,
    });
  }
  if (intent.intakeId) {
    assertSingleIntentForIntakeLink(round, intent.intakeId);
    const linked = round.intake[intent.intakeId];
    if (linked && (linked.status === "awaiting_confirmation" || linked.status === "confirmed")) {
      returnIntakeActionCore(
        ctx,
        {
          operationId: input.operationId,
          openingHour: round.openingHour,
          intakeId: linked.intakeId,
          expectedVersion: linked.currentVersion,
          ...(input.reason ? { reason: input.reason } : {}),
        },
        round,
      );
    }
  }
  const now = ctx.deps.now();
  const role = ctx.auth.host ? "host" : "gm";
  delete intent.confirmation;
  intent.status = "returned";
  intent.returned = {
    returnedBy: actorSnapshot(ctx, role, intent.seat),
    returnedAt: now,
    ...(input.reason ? { reason: input.reason } : {}),
    version: intent.currentVersion,
  };
  intent.updatedAt = now;
  intent.history.push({
    at: now,
    event: "returned",
    version: intent.currentVersion,
    participantId: ctx.auth.participant.id,
    actor: actorSnapshot(ctx, role, intent.seat),
    ...(input.reason ? { note: input.reason } : {}),
  });
  return {
    intentId: intent.intentId,
    seat: intent.seat,
    stage: intent.stage,
    status: intent.status,
    version: intent.currentVersion,
    returnedAt: now,
    counts: { returned: 1 },
  };
}
