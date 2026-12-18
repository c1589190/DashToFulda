import type { SeatId } from "../model/types.js";
import { SEAT_IDS, isSeatId, seatRegion, seatSide } from "../model/types.js";
import type { ActorSnapshot, IntakeStage } from "./types.js";
import type { AuthContext } from "./auth.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile, SeatLetterRecord } from "./work-types.js";
import { stageForRound } from "./deliberation.js";

export interface CommunicationSendInput {
  operationId: string;
  openingHour?: number;
  stage?: IntakeStage;
  seat?: SeatId;
  fromSeat?: SeatId;
  toSeat: SeatId;
  text: string;
  kind?: "letter" | "todo";
  replyTo?: string;
  requiresReply?: boolean;
}

export interface CommunicationReplyInput extends Omit<CommunicationSendInput, "toSeat" | "replyTo"> {
  letterId: string;
}

export interface CommunicationInboxInput {
  openingHour?: number;
  seat?: SeatId;
  status?: "pending" | "handled" | "all";
  afterSequence?: number;
  limit?: number;
  includeSent?: boolean;
}

export interface CommunicationHandleInput {
  operationId: string;
  openingHour?: number;
  letterId: string;
  expectedVersion?: number;
}

export interface CommunicationWaitInput {
  openingHour?: number;
  seat?: SeatId;
  afterSequence?: number;
  replyTo?: string;
  timeoutMs?: number;
}

export function requireSeat(value: unknown): SeatId {
  if (typeof value !== "string" || !isSeatId(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  }
  return value;
}

export function actorForSeat(ctx: RunContext, seat: SeatId): ActorSnapshot {
  return {
    participantId: ctx.auth.participant.id,
    actorId: ctx.auth.participant.id,
    role: ctx.auth.dmSeats.has(seat) ? "dm" : ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
    seat,
    ...(ctx.auth.dmSeats.has(seat)
      ? { appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId }
      : {}),
  };
}

export function nextLetterSequence(round: RoundWorkFile): number {
  round.nextSequence += 1;
  return round.nextSequence;
}

export function requireRecipientActive(ctx: RunContext, toSeat: SeatId): string | undefined {
  const active = ctx.auth.activeDmParticipantIds(toSeat);
  if (active.length === 0) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "收件席位没有在任 DM", { seat: toSeat });
  }
  return active[0];
}
