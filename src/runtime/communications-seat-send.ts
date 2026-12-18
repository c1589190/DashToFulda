import type { SeatId } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile, SeatLetterRecord } from "./work-types.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import { stageForRound } from "./deliberation.js";
import type {
  CommunicationHandleInput,
  CommunicationReplyInput,
  CommunicationSendInput,
} from "./communications-seat-shared.js";
import {
  actorForSeat,
  nextLetterSequence,
  requireRecipientActive,
  requireSeat,
} from "./communications-seat-shared.js";

export function ownSeatForWrite(ctx: RunContext, requested?: SeatId): {
  seat: SeatId;
  appointmentId?: string;
} {
  if (!ctx.auth.dmSeats.size) {
    if (ctx.auth.roles.has("ga") || ctx.auth.delegationFor("context.read", requested)) {
      throw new RuntimeError("PERMISSION_DENIED", "GA 不能代替 DM 发送或处理席间信件");
    }
    throw new RuntimeError("PERMISSION_DENIED", "只有本席 DM 可以操作席间通信");
  }
  if (requested !== undefined) {
    const seat = requireSeat(requested);
    if (!ctx.auth.dmSeats.has(seat)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权代表该席位通信", { seat });
    }
    return { seat, appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId };
  }
  const seats = [...ctx.auth.dmSeats];
  if (seats.length !== 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时必须明确指定席位");
  }
  const seat = seats[0]!;
  return { seat, appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId };
}

export function sendSeatLetter(
  ctx: RunContext,
  input: CommunicationSendInput,
  round: RoundWorkFile,
) {
  const { seat: fromSeat, appointmentId } = ownSeatForWrite(ctx, input.fromSeat ?? input.seat);
  const toSeat = requireSeat(input.toSeat);
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "信件正文不能为空");
  }
  if (input.text.length > 20_000) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "信件正文过长");
  }
  if (fromSeat === toSeat) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "不能向本席发送信件");
  }
  if (seatSide(fromSeat) !== seatSide(toSeat)) {
    throw new RuntimeError("CROSS_SIDE_COMMUNICATION_DENIED", "敌对阵营之间默认通信隔离", {
      fromSeat,
      toSeat,
    });
  }
  const toParticipantId = requireRecipientActive(ctx, toSeat);
  round.letters ??= [];
  const kind = input.kind ?? "letter";
  if (kind !== "letter" && kind !== "todo") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "信件类型无效");
  }
  let parent: SeatLetterRecord | undefined;
  if (input.replyTo !== undefined) {
    parent = round.letters.find((item) => item.letterId === input.replyTo);
    if (!parent) throw new RuntimeError("UNKNOWN_LETTER", "回复的原信件不存在");
    if (parent.toSeat !== fromSeat) {
      throw new RuntimeError("PERMISSION_DENIED", "只能回复送达本席的信件");
    }
    if (seatSide(parent.fromSeat) !== seatSide(fromSeat)) {
      throw new RuntimeError("CROSS_SIDE_COMMUNICATION_DENIED", "敌对阵营之间默认通信隔离");
    }
  }
  const now = ctx.deps.now();
  const sequence = nextLetterSequence(round);
  const stage = stageForRound(round, input.stage);
  requireSeatControl(ctx, round, stage, fromSeat);
  const letter: SeatLetterRecord = {
    letterId: `letter-${sequence}`,
    sequence,
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    stage,
    threadId: parent?.threadId ?? `letter-${sequence}`,
    fromSeat,
    fromParticipantId: ctx.auth.participant.id,
    ...(appointmentId ? { fromAppointmentId: appointmentId } : {}),
    toSeat,
    ...(toParticipantId ? { toParticipantId } : {}),
    ...(parent ? { replyTo: parent.letterId } : {}),
    kind,
    text: input.text,
    requiresReply: input.requiresReply ?? kind === "todo",
    status: "pending",
    version: 1,
    createdAt: now,
    deliveredAt: now,
    history: [
      {
        at: now,
        event: parent ? "replied" : "sent",
        actor: actorForSeat(ctx, fromSeat),
        version: 1,
      },
    ],
  };
  round.letters.push(letter);
  if (parent) {
    parent.status = "handled";
    parent.handledAt = now;
    parent.handledBy = actorForSeat(ctx, fromSeat);
    parent.repliedByLetterId = letter.letterId;
    parent.version += 1;
    parent.history.push({
      at: now,
      event: "replied",
      actor: actorForSeat(ctx, fromSeat),
      version: parent.version,
    });
  }
  return {
    letterId: letter.letterId,
    sequence: letter.sequence,
    threadId: letter.threadId,
    fromSeat,
    toSeat,
    kind: letter.kind,
    requiresReply: letter.requiresReply,
    status: letter.status,
    ...(letter.replyTo ? { replyTo: letter.replyTo } : {}),
    deliveredAt: now,
    counts: {
      letters: round.letters.length,
      sent: 1,
      ...(parent ? { replies: 1 } : {}),
    },
  };
}

export function replyToSeatLetter(
  ctx: RunContext,
  input: CommunicationReplyInput,
  round: RoundWorkFile,
) {
  const parent = (round.letters ?? []).find((item) => item.letterId === input.letterId);
  if (!parent) throw new RuntimeError("UNKNOWN_LETTER", "原信件不存在");
  return sendSeatLetter(
    ctx,
    {
      ...input,
      toSeat: parent.fromSeat,
      replyTo: parent.letterId,
      kind: input.kind ?? "letter",
    },
    round,
  );
}

export function handleSeatLetter(
  ctx: RunContext,
  input: CommunicationHandleInput,
  round: RoundWorkFile,
) {
  const { seat } = ownSeatForWrite(ctx);
  const letter = (round.letters ?? []).find((item) => item.letterId === input.letterId);
  if (!letter) throw new RuntimeError("UNKNOWN_LETTER", "信件不存在");
  if (letter.toSeat !== seat) {
    throw new RuntimeError("PERMISSION_DENIED", "只能处理送达本席的信件");
  }
  if (letter.status === "handled") {
    throw new RuntimeError("INVALID_LETTER_STATE", "信件已处理");
  }
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== letter.version
  ) {
    throw new RuntimeError("VERSION_CONFLICT", "信件版本已改变", {
      expectedVersion: input.expectedVersion,
      currentVersion: letter.version,
    });
  }
  const now = ctx.deps.now();
  letter.status = "handled";
  letter.handledAt = now;
  letter.handledBy = actorForSeat(ctx, seat);
  letter.version += 1;
  letter.history.push({
    at: now,
    event: "handled",
    actor: actorForSeat(ctx, seat),
    version: letter.version,
  });
  return {
    letterId: letter.letterId,
    status: letter.status,
    version: letter.version,
    handledAt: now,
    counts: { handled: 1 },
  };
}
