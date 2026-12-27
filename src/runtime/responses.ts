import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { loadStateForRoundTime } from "./intel-state.js";
import { RuntimeError } from "./errors.js";
import {
  activeDmForSeat, guardDirect,
  findInquiry,
  nextSeq,
  snapshot,
  validateCitedReports,
} from "./communications-shared.js";
import type { DisclosureRecord, ResponseVersion, RoundWorkFile } from "./work-types.js";

export interface ResponseRecordInput {
  operationId: string;
  openingHour?: number;
  inquiryId: string;
  text: string;
  citedReportVersions?: string[];
  atHour?: number;
  expectedVersion?: number;
  note?: string;
}

export function recordResponseDraft(ctx: RunContext, input: ResponseRecordInput, round: RoundWorkFile) {
  const inquiry = findInquiry(round, input.inquiryId);
  ctx.auth.require("inquiry.answer", { seat: inquiry.seat });
  guardDirect(ctx, round, inquiry, input.atHour ?? inquiry.atHour);
  if (inquiry.status === "delivered") {
    throw new RuntimeError("INQUIRY_ALREADY_DELIVERED", "询问已送达，不能修改答复");
  }
  if (activeDmForSeat(ctx, inquiry.seat).length === 0) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "接收席位没有在任 DM");
  }
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "答复内容不能为空");
  }
  if (input.text.length > 20_000) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "答复内容过长");
  }
  const atHour = input.atHour ?? inquiry.atHour;
  if (typeof atHour !== "number" || !Number.isFinite(atHour) || atHour < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "答复时点无效");
  }
  const state = loadStateForRoundTime(ctx.deps, round, atHour);
  const cited = validateCitedReports(state, inquiry.seat, atHour, input.citedReportVersions);
  const now = ctx.deps.now();
  let response = round.responses.find((item) => item.inquiryId === inquiry.inquiryId);
  if (response) {
    if (response.status === "delivered") {
      throw new RuntimeError("INQUIRY_ALREADY_DELIVERED", "询问已送达，不能修改答复");
    }
    if (input.expectedVersion === undefined) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "修改答复必须提供预期版本");
    }
    if (input.expectedVersion !== response.currentVersion) {
      throw new RuntimeError("VERSION_CONFLICT", "答复版本已改变", {
        expectedVersion: input.expectedVersion,
        currentVersion: response.currentVersion,
      });
    }
  } else if (input.expectedVersion !== undefined && input.expectedVersion !== 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "新建答复不能指定非零预期版本");
  }
  if (!response) {
    response = {
      responseId: `response-${nextSeq(ctx, round)}`,
      inquiryId: inquiry.inquiryId,
      seat: inquiry.seat,
      side: inquiry.side,
      status: "draft",
      currentVersion: 0,
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    round.responses.push(response);
  }
  const version = response.currentVersion + 1;
  const createdBy = snapshot(
    ctx,
    ctx.auth.dmSeats.has(inquiry.seat) ? "dm" : ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
    inquiry.seat,
  );
  const versionRecord: ResponseVersion = {
    version,
    text: input.text,
    citedReportVersions: cited,
    atHour,
    contentDigest: digestOf({
      text: input.text,
      citedReportVersions: cited,
      atHour,
    }),
    createdBy,
    createdAt: now,
    ...(input.note ? { note: input.note } : {}),
  };
  response.versions.push(versionRecord);
  response.currentVersion = version;
  response.updatedAt = now;
  inquiry.status = "answered";
  inquiry.updatedAt = now;
  return {
    responseId: response.responseId,
    inquiryId: inquiry.inquiryId,
    status: response.status,
    version,
    contentDigest: versionRecord.contentDigest,
    citedReports: cited,
    counts: { responses: round.responses.filter(r => r.seat === inquiry.seat && (ctx.auth.gm || !findInquiry(round, r.inquiryId).target)).length, citedReports: cited.length },
  };
}

export interface ResponseDeliverInput {
  operationId: string;
  openingHour?: number;
  inquiryId: string;
  responseVersion?: number;
  recipientParticipantId?: string;
  deliveredAtHour?: number;
  channel?: string;
}

export function deliverResponse(ctx: RunContext, input: ResponseDeliverInput, round: RoundWorkFile) {
  const inquiry = findInquiry(round, input.inquiryId);
  ctx.auth.require("inquiry.answer", { seat: inquiry.seat });
  guardDirect(ctx, round, inquiry, input.deliveredAtHour ?? inquiry.atHour, input.recipientParticipantId);
  const response = round.responses.find((item) => item.inquiryId === inquiry.inquiryId);
  if (!response) throw new RuntimeError("UNKNOWN_RESPONSE", "答复草稿不存在");
  if (response.status === "delivered") {
    throw new RuntimeError("INQUIRY_ALREADY_DELIVERED", "询问已送达");
  }
  const versionNumber = input.responseVersion ?? response.currentVersion;
  const version = response.versions.find((item) => item.version === versionNumber);
  if (!version) throw new RuntimeError("UNKNOWN_RESPONSE", "答复版本不存在");
  if (versionNumber !== response.currentVersion) {
    throw new RuntimeError("VERSION_CONFLICT", "只能送达当前答复版本", {
      responseVersion: versionNumber,
      currentVersion: response.currentVersion,
    });
  }
  const activeDms = activeDmForSeat(ctx, inquiry.seat);
  const recipientParticipantId = input.recipientParticipantId ?? inquiry.fromParticipantId;
  if (!activeDms.includes(recipientParticipantId)) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "接收玩家不是该席位在任 DM");
  }
  const deliveredAtHour = input.deliveredAtHour ?? version.atHour;
  if (
    typeof deliveredAtHour !== "number" ||
    !Number.isFinite(deliveredAtHour) ||
    deliveredAtHour < 0
  ) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "送达时点无效");
  }
  const state = loadStateForRoundTime(ctx.deps, round, deliveredAtHour);
  const cited = validateCitedReports(
    state,
    inquiry.seat,
    deliveredAtHour,
    version.citedReportVersions,
  );
  const now = ctx.deps.now();
  const disclosedBy = snapshot(
    ctx,
    ctx.auth.dmSeats.has(inquiry.seat) ? "dm" : ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
    inquiry.seat,
  );
  const disclosures: DisclosureRecord[] = cited.map((reportVersionId) => ({
    disclosureId: `disclosure-${nextSeq(ctx, round)}`,
    inquiryId: inquiry.inquiryId,
    responseId: response.responseId,
    responseVersion: version.version,
    seat: inquiry.seat,
    recipientParticipantId,
    reportVersionId,
    disclosedAt: now,
    gameHour: deliveredAtHour,
    ...(input.channel ? { channel: input.channel } : {}),
  }));
  round.disclosures.push(...disclosures);
  response.status = "delivered";
  response.delivered = {
    deliveredBy: disclosedBy,
    deliveredAt: now,
    deliveredAtHour,
    recipientParticipantId,
    ...(input.channel ? { channel: input.channel } : {}),
  };
  response.updatedAt = now;
  inquiry.status = "delivered";
  inquiry.updatedAt = now;
  for (const escalation of round.escalations) {
    if (escalation.inquiryId === inquiry.inquiryId && escalation.status === "open") {
      escalation.status = "resolved";
      escalation.resolvedAt = now;
      escalation.resolvedBy = disclosedBy;
    }
  }
  return {
    inquiryId: inquiry.inquiryId,
    responseId: response.responseId,
    responseVersion: version.version,
    status: response.status,
    recipientParticipantId,
    deliveredAt: now,
    deliveredAtHour,
    disclosedReports: cited.length,
    counts: { disclosures: disclosures.length },
  };
}
