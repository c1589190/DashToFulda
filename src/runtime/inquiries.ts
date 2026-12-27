import { seatSide, type SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { RuntimeError } from "./errors.js";
import {
  activeDmForSeat, communicationHour, directRecipient,
  findInquiry,
  nextSeq,
  snapshot,
} from "./communications-shared.js";
import type { EscalationRecord, InquiryRecord, RoundWorkFile } from "./work-types.js";

export interface InquiryRecordInput {
  operationId: string;
  openingHour?: number;
  seat: SeatId;
  target?: 'gm';
  fromParticipantId?: string;
  atHour?: number;
  text: string;
}

export function recordInquiry(ctx: RunContext, input: InquiryRecordInput, round: RoundWorkFile) {
  const seat = requireSeatId(input.seat);
  ctx.auth.require("inquiry.record", { seat });
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "询问内容不能为空");
  }
  if (input.text.length > 20_000) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "询问内容过长");
  }
  const atHour = input.atHour ?? round.openingHour;
  if (typeof atHour !== "number" || !Number.isFinite(atHour) || atHour < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "询问时点无效");
  }
  if (input.target !== undefined && (input.target !== 'gm' || input.fromParticipantId !== undefined ||
      !ctx.auth.dmSeats.has(seat) || directRecipient(ctx, seat).participantId !== ctx.auth.participant.id ||
      atHour > communicationHour(round))) throw new RuntimeError('PERMISSION_DENIED', '请由当前 DM 本人按已发布时刻直询');
  const activeDms = activeDmForSeat(ctx, seat);
  if (activeDms.length === 0) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "该席位没有在任 DM");
  }
  let fromParticipantId: string;
  if (ctx.auth.dmSeats.has(seat)) {
    fromParticipantId = ctx.auth.participant.id;
  } else if (input.fromParticipantId) {
    if (!activeDms.includes(input.fromParticipantId)) {
      throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "询问来源玩家不是该席位在任 DM");
    }
    fromParticipantId = input.fromParticipantId;
  } else {
    fromParticipantId = activeDms[0]!;
  }
  const now = ctx.deps.now();
  const id = `inquiry-${nextSeq(ctx, round)}`;
  const inquiry: InquiryRecord = {
    inquiryId: id,
    ...(input.target ? {target: input.target} : {}),
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    seat,
    side: seatSide(seat),
    fromParticipantId,
    createdBy: snapshot(
      ctx,
      ctx.auth.dmSeats.has(seat) ? "dm" : ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
      seat,
    ),
    atHour,
    text: input.text,
    status: "open",
    createdAt: now,
    updatedAt: now,
  };
  round.inquiries.push(inquiry);
  return {
    inquiryId: id,
    seat,
    side: inquiry.side,
    fromParticipantId,
    atHour,
    status: inquiry.status,
    createdAt: now,
    counts: { inquiries: round.inquiries.filter(i => i.seat === seat && i.target === input.target).length },
  };
}

export interface InquiryEscalateInput {
  operationId: string;
  openingHour?: number;
  inquiryId: string;
  reason?: string;
}

export function escalateInquiry(ctx: RunContext, input: InquiryEscalateInput, round: RoundWorkFile) {
  const inquiry = findInquiry(round, input.inquiryId);
  ctx.auth.require("inquiry.escalate", { seat: inquiry.seat });
  if (inquiry.target && !ctx.auth.gm) throw new RuntimeError('PERMISSION_DENIED', '直询已交主持端');
  if (inquiry.status === "delivered") {
    throw new RuntimeError("INQUIRY_ALREADY_DELIVERED", "已送达询问不能再转交");
  }
  const now = ctx.deps.now();
  const escalation: EscalationRecord = {
    escalationId: `escalation-${nextSeq(ctx, round)}`,
    inquiryId: inquiry.inquiryId,
    seat: inquiry.seat,
    raisedBy: snapshot(
      ctx,
      ctx.auth.dmSeats.has(inquiry.seat) ? "dm" : ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
      inquiry.seat,
    ),
    ...(input.reason ? { reason: input.reason } : {}),
    status: "open",
    createdAt: now,
  };
  round.escalations.push(escalation);
  inquiry.status = "escalated";
  inquiry.updatedAt = now;
  return {
    escalationId: escalation.escalationId,
    inquiryId: inquiry.inquiryId,
    status: escalation.status,
    counts: { escalations: round.escalations.length },
  };
}
