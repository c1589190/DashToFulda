import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { queryIntelligence } from "../intelligence/query.js";
import type { RunContext } from "./core.js";
import { loadOfficialState } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { ActorSnapshot } from "./types.js";
import type { InquiryRecord, RoundWorkFile } from "./work-types.js";

export function snapshot(ctx: RunContext, role: ActorSnapshot["role"], seat?: SeatId): ActorSnapshot {
  return {
    participantId: ctx.auth.participant.id,
    actorId: ctx.auth.participant.id,
    role,
    ...(seat ? { seat } : {}),
    ...(role === "dm" ? { appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId } : {}),
    ...(ctx.auth.delegationFor("inquiry.record", seat)
      ? { delegationId: ctx.auth.delegationFor("inquiry.record", seat)!.delegationId }
      : {}),
  };
}

export function findInquiry(round: RoundWorkFile, inquiryId: unknown): InquiryRecord {
  if (typeof inquiryId !== "string") {
    throw new RuntimeError("UNKNOWN_INQUIRY", "询问记录不存在");
  }
  const inquiry = round.inquiries.find((item) => item.inquiryId === inquiryId);
  if (!inquiry) throw new RuntimeError("UNKNOWN_INQUIRY", "询问记录不存在");
  return inquiry;
}

export function communicationHour(round: RoundWorkFile) {
  if (round.phase === 'published') return round.targetHour;
  return round.reconPublication ? round.reconConfig.deadlineHour ?? round.openingHour : round.openingHour;
}

export function directRecipient(ctx: RunContext, seat: SeatId) {
  const recipients = ctx.campaign.appointments.filter(a => a.role === 'dm' && a.seat === seat &&
    a.status === 'active' && activeDmForSeat(ctx, seat).includes(a.participantId));
  if (recipients.length !== 1) throw new RuntimeError('UNAUTHORIZED_RECIPIENT', '请刷新名册并核实唯一在任 DM');
  return recipients[0]!;
}

export function guardDirect(ctx: RunContext, round: RoundWorkFile, inquiry: InquiryRecord, hour: number, recipient?: string) {
  if (!inquiry.target) return;
  if (!ctx.auth.gm) throw new RuntimeError('PERMISSION_DENIED', '直询仅由主持端答复');
  if (directRecipient(ctx, inquiry.seat).appointmentId !== inquiry.createdBy.appointmentId ||
      (recipient !== undefined && recipient !== inquiry.fromParticipantId)) {
    throw new RuntimeError('UNAUTHORIZED_RECIPIENT', '直询任职已变或收件人不符');
  }
  if (hour < inquiry.atHour || hour > communicationHour(round)) throw new RuntimeError('INVALID_RUNTIME_INPUT', '超出当前可见时刻');
}

export function activeDmForSeat(ctx: RunContext, seat: SeatId): string[] {
  return ctx.auth.activeDmParticipantIds(seat);
}

export function nextSeq(ctx: RunContext, round: RoundWorkFile): number {
  const sequence = round.nextSequence + 1;
  round.nextSequence = sequence;
  return sequence;
}

export function validateCitedReports(
  state: ReturnType<typeof loadOfficialState>,
  seat: SeatId,
  atHour: number,
  citedReportVersions: string[] | undefined,
): string[] {
  const cited = [...new Set((citedReportVersions ?? []).map((item) => String(item)))];
  if (cited.length === 0) return cited;
  const query = queryIntelligence(state, { side: seatSide(seat), seat, atHour });
  const visible = new Map(query.reports.map((report) => [report.id, report]));
  for (const reportVersionId of cited) {
    const report = visible.get(reportVersionId);
    if (!report) {
      throw new RuntimeError("REPORT_NOT_VISIBLE", "引用报告在该席位和时点不可知或尚未送达", {
        reportVersionId,
        seat,
        atHour,
      });
    }
    if (report.deliveredAtHour === null || report.deliveredAtHour > atHour) {
      throw new RuntimeError("REPORT_NOT_VISIBLE", "引用报告尚未送达该席位", {
        reportVersionId,
        seat,
        atHour,
      });
    }
  }
  return cited;
}
