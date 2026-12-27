import type { SeatId } from "../model/types.js";
import type { AuthContext } from "./auth.js";
import type { CampaignWorkFile, Principal } from "./types.js";
import type { RoundWorkFile, WorkContext } from "./work-types.js";
import { hasCurrentConfirmation } from "./intake.js";
import { buildReviewSummary } from "./trial-diff.js";
import {
  activeAppointmentForSeat,
  findDeliberation,
  readStageControl,
  stageForRound,
} from "./deliberation.js";
import {
  seatSummary,
  todosFor,
  viewerSeats,
  visibleDraft,
  visibleTask,
} from "./context-helpers.js";

export function buildWorkContext(
  campaign: CampaignWorkFile,
  auth: AuthContext,
  officialHour: number,
  round: RoundWorkFile | null,
): WorkContext {
  if (round) {
    // 只投影任职变更后的待办，原确认仍供历史核对。
    const intake = { ...round.intake };
    for (const [id, record] of Object.entries(intake)) {
      if (record.status === "confirmed" && !hasCurrentConfirmation(campaign, record)) {
        intake[id] = { ...record, status: "awaiting_confirmation" };
      }
    }
    const inquiries = round.inquiries.filter(i => !i.target || auth.gm ||
      (auth.dmSeats.has(i.seat) && auth.appointmentFor('dm', i.seat)?.appointmentId === i.createdBy.appointmentId));
    const visible = new Map(inquiries.map(i => [i.inquiryId, i]));
    round = { ...round, intake, inquiries,
      responses: round.responses.filter(r => visible.has(r.inquiryId) &&
        (!visible.get(r.inquiryId)?.target || auth.gm || r.status === 'delivered')),
      disclosures: round.disclosures.filter(d => visible.has(d.inquiryId)),
      escalations: round.escalations.filter(e => visible.has(e.inquiryId) && (!visible.get(e.inquiryId)?.target || auth.gm)),
    };
  }
  const seats = viewerSeats(auth);
  const seatSummaries = seats.map((seat) => seatSummary(round, seat));
  const todos = todosFor(auth, round, seats);
  if (round && auth.gm) {
    const mail = round.gmMail ?? [];
    for (const m of mail) {
      if (m.kind === 'reply_required') {
        if(mail.some(r=>r.replyTo===m.messageId)||round.mailReviews?.some(r=>r.messageId===m.messageId))continue;
        if(!campaign.appointments.some(a=>a.appointmentId===m.appointmentId&&a.status==='active')){
          todos.push({kind:'ruling_required',id:m.messageId,seat:m.seat,status:'open',summary:'催复对象任职已变，请复核关闭或重发'});
          continue;
        }
      }
      if (m.kind === 'reply' && m.readBy.includes(auth.participant.id)) continue;
      todos.push({kind: `gm_${m.kind}`, id:m.messageId, seat:m.seat,
        status:m.kind === 'reply_required' ? 'pending' : 'delivered',
        summary:m.kind === 'reply_required' ? '等待本席答复' : m.kind === 'reply' ? '收到本席回复' : '通知已送达'});
    }
    for (const e of round.supplements ?? []) if(e.status==='pending') {
      todos.push({kind:'ruling_required',id:e.id,seat:e.seat,status:'open',summary:'冻结后追加决定待裁'});
    }
    for (const e of round.escalations.filter(e=>e.status === 'open')) {
      todos.push({kind:'ruling_required', id:e.escalationId,seat:e.seat,status:'open',summary:'主持待裁'});
    }
  }
  const seatSet = new Set(seats);
  const isHostOrGm = auth.host || auth.roles.has("gm");
  const canSeeAllInquiries = auth.host || auth.roles.has("gm");
  const context: WorkContext = {
    campaignId: campaign.campaignId,
    officialHour,
    viewer: {
      participantId: auth.participant.id,
      displayName: auth.participant.displayName,
      roles: [...auth.roles].sort(),
      seats: [...auth.dmSeats].sort(),
    },
    round: round
      ? {
          openingHour: round.openingHour,
          targetHour: round.targetHour,
          phase: round.phase,
          ...(round.reconPublication ? { reconPublication: round.reconPublication } : {}),
          ...(round.signed ? { signedTrialId: round.signed.trialId } : {}),
          ...(round.published
            ? {
                published: {
                  digest: round.published.digest,
                  closingHour: round.published.closingHour,
                  status: round.published.status,
                },
              }
            : {}),
        }
      : null,
    counts: {
      visibleSeats: seats.length,
      awaiting: todos.filter((item) => item.kind === "action_confirm").length,
      returned: todos.filter((item) => item.kind === "action_revise").length,
      inquiries: round ? round.inquiries.length : 0,
      tasks: round ? round.tasks.length : 0,
      trials: round ? round.trials.length : 0,
      disclosures: round ? round.disclosures.length : 0,
    },
    seats: seatSummaries,
    todos,
  };
  if (round) {
    context.inquiries = round.inquiries
      .filter((item) => canSeeAllInquiries || seatSet.has(item.seat))
      .map((item) => ({
        inquiryId: item.inquiryId,
        seat: item.seat,
        side: item.side,
        ...(item.target ? {target: item.target} : {}),
        fromParticipantId: item.fromParticipantId,
        atHour: item.atHour,
        status: item.status,
        createdAt: item.createdAt,
        ...(canSeeAllInquiries || seatSet.has(item.seat) ? { text: item.text } : {}),
      }));
    const canSeeDraftResponse = (seat: SeatId): boolean =>
      auth.host ||
      auth.roles.has("gm") ||
      auth.delegations.some(
        (delegation) =>
          delegation.permissions.includes("context.read") && delegation.seats.includes(seat),
      );
    context.responses = round.responses
      .filter((item) => canSeeAllInquiries || seatSet.has(item.seat))
      .map((item) => ({
        responseId: item.responseId,
        inquiryId: item.inquiryId,
        seat: item.seat,
        status: item.status,
        currentVersion: item.currentVersion,
        ...(item.delivered ? { delivered: item.delivered } : {}),
        ...(item.status === "delivered"
          ? auth.dmSeats.has(item.seat) || canSeeDraftResponse(item.seat)
            ? { text: item.versions[item.versions.length - 1]?.text }
            : {}
          : canSeeDraftResponse(item.seat) && seatSet.has(item.seat)
            ? { text: item.versions[item.versions.length - 1]?.text }
            : {}),
      }));
    context.escalations = round.escalations
      .filter((item) => canSeeAllInquiries || seatSet.has(item.seat))
      .map((item) => ({ ...item }));
    context.disclosures = round.disclosures
      .filter((item) => isHostOrGm || seatSet.has(item.seat))
      .map((item) => ({ ...item }));
    const visibleTasks = auth.host
      ? round.tasks
      : auth.roles.has("gm")
        ? round.tasks.filter((task) => task.assignedToParticipantId === auth.participant.id)
        : [];
    if (visibleTasks.length > 0) context.tasks = visibleTasks.map(visibleTask);
    const visibleDrafts = round.drafts.filter((draft) =>
      auth.host
        ? true
        : auth.roles.has("gm") &&
          draft.taskId !== undefined &&
          visibleTasks.some((task) => task.taskId === draft.taskId),
    );
    if (visibleDrafts.length > 0) context.drafts = visibleDrafts.map(visibleDraft);
    if (isHostOrGm) {
      context.trials = round.trials.map((item) => ({
        trialId: item.trialId,
        status: item.status,
        taskId: item.taskId,
        draftId: item.draftId,
        draftVersion: item.draftVersion,
        resultDigest: item.resultDigest,
        summary: item.summary,
        diff: item.diff,
        errorCode: item.errorCode,
        errorPhase: item.errorPhase,
        createdAt: item.createdAt,
      }));
    }
    context.reportDeliveries = round.reportDeliveries
      .filter((item) => isHostOrGm || seatSet.has(item.seat))
      .map((item) => ({ ...item }));
    const deliberationStage = stageForRound(round);
    const control = readStageControl(round, deliberationStage);
    const deliberationSeats = seats.map((seat) => {
      const active = activeAppointmentForSeat(campaign, seat);
      const record = findDeliberation(
        round,
        deliberationStage,
        seat,
        active?.appointment.appointmentId,
      );
      return {
        seat,
        appointmentId: active?.appointment.appointmentId,
        participantId: active?.participantId,
        status: record?.status ?? "not_started",
        version: record?.version ?? 0,
        ...(record?.completionKind ? { completionKind: record.completionKind } : {}),
        ...((isHostOrGm || auth.dmSeats.has(seat)) && record?.memo ? { memo: record.memo } : {}),
      };
    });
    context.deliberation = {
      stage: deliberationStage,
      paused: Boolean(control.paused),
      ...(control.reason ? { reason: control.reason } : {}),
      seats: deliberationSeats,
      counts: {
        seats: deliberationSeats.length,
        completed: deliberationSeats.filter((item) => item.status === "completed").length,
        timedOut: deliberationSeats.filter((item) => item.status === "timed_out").length,
      },
    };
    const visibleLetters = (round.letters ?? []).filter(
      (item) =>
        (item.toSeat && seatSet.has(item.toSeat)) || (item.fromSeat && seatSet.has(item.fromSeat)),
    );
    context.communications = {
      sameSideOnly: true,
      enemyIsolated: true,
      pending: visibleLetters.filter(
        (item) => item.status === "pending" && seatSet.has(item.toSeat),
      ).length,
      letters: visibleLetters.length,
    };
    context.counts.inquiries = context.inquiries.length;
    context.counts.tasks = visibleTasks.length;
    context.counts.trials = context.trials?.length ?? 0;
    context.counts.disclosures = context.disclosures.length;
    const rawReview = buildReviewSummary(round);
    if (auth.host) {
      context.review = rawReview;
    } else if (auth.roles.has("gm")) {
      const visibleIds = new Set(visibleTasks.map((task) => task.taskId));
      context.review = {
        ...rawReview,
        openTasks: rawReview.openTasks.filter((task) => visibleIds.has(task.taskId)),
        openQuestions: rawReview.openQuestions.filter((item) => visibleIds.has(item.taskId)),
      };
    } else {
      delete context.review;
    }
  }
  return context;
}

export function buildRoundStatus(
  campaign: CampaignWorkFile,
  auth: AuthContext,
  officialHour: number,
  round: RoundWorkFile | null,
) {
  const context = buildWorkContext(campaign, auth, officialHour, round);
  const activeSeats = viewerSeats(auth);
  const seatSummaryList = context.seats.filter((item) => activeSeats.includes(item.seat));
  const blockers: string[] = [];
  if (!round) {
    blockers.push("ROUND_NOT_OPEN");
  } else {
    if (round.phase === "recon_intake") {
      for (const seat of activeSeats) {
        const records = Object.values(round.intake).filter(
          (item) => item.seat === seat && item.stage === "recon" && item.status !== "withdrawn",
        );
        if (records.length === 0) blockers.push(`MISSING_RECON_DECISION:${seat}`);
        else if (records.some((item) => item.status !== "confirmed" || !hasCurrentConfirmation(campaign, item))) {
          blockers.push(`RECON_UNCONFIRMED:${seat}`);
        }
      }
    } else if (round.phase === "recon_frozen") {
      blockers.push("RECON_NOT_PUBLISHED");
    } else if (round.phase === "orders_intake") {
      for (const seat of activeSeats) {
        const records = Object.values(round.intake).filter(
          (item) => item.seat === seat && item.stage === "orders" && item.status !== "withdrawn",
        );
        if (records.length === 0) blockers.push(`MISSING_ORDERS:${seat}`);
        else if (records.some((item) => item.status !== "confirmed" || !hasCurrentConfirmation(campaign, item))) {
          blockers.push(`ORDERS_UNCONFIRMED:${seat}`);
        }
      }
    } else if (round.phase === "orders_frozen") {
      const review = buildReviewSummary(round);
      const visibleTasks = auth.host
        ? round.tasks
        : auth.roles.has("gm")
          ? round.tasks.filter((task) => task.assignedToParticipantId === auth.participant.id)
          : [];
      for (const task of visibleTasks) {
        if (task.status !== "completed" && task.status !== "cancelled") {
          blockers.push(`TASK_OPEN:${task.taskId}`);
        }
      }
      const visibleIds = new Set(visibleTasks.map((task) => task.taskId));
      for (const question of review.openQuestions) {
        if (!auth.host && !visibleIds.has(question.taskId)) continue;
        blockers.push(`OPEN_QUESTION:${question.taskId}`);
      }
    } else if (round.phase === "signed") {
      blockers.push("AWAITING_PUBLISH");
    } else if (round.phase === "published") {
      for (const seat of activeSeats) {
        if (!round.reportDeliveries.some((item) => item.seat === seat)) {
          blockers.push(`REPORT_NOT_DELIVERED:${seat}`);
        }
      }
    }
  }
  return {
    campaignId: campaign.campaignId,
    officialHour,
    round: context.round,
    phase: round?.phase ?? null,
    version: round?.version ?? null,
    counts: context.counts,
    seats: seatSummaryList,
    blockers,
    todos: context.todos,
    review: context.review,
  };
}
