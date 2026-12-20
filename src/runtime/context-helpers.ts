import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import type { AuthContext } from "./auth.js";
import type { CampaignWorkFile, IntakeRecord, IntakeStage, Principal } from "./types.js";
import type {
  AdjudicationDraft,
  AdjudicationTask,
  RoundWorkFile,
  WorkContext,
  WorkContextSeatSummary,
  WorkContextTodo,
} from "./work-types.js";
import { buildReviewSummary } from "./trial-diff.js";
import { activeAppointmentForSeat, findDeliberation } from "./deliberation.js";
import { memoryRecordForSeat } from "./memory.js";

export function viewerSeats(auth: AuthContext): SeatId[] {
  if (auth.host || auth.roles.has("gm")) return [...auth.roster];
  const seats = new Set<SeatId>();
  for (const seat of auth.dmSeats) seats.add(seat);
  for (const delegation of auth.delegations) {
    if (delegation.permissions.includes("context.read")) {
      for (const seat of delegation.seats) seats.add(seat);
    }
  }
  return [...seats].sort();
}

function intakeSummary(round: RoundWorkFile, record: IntakeRecord) {
  const current = record.versions.find((item) => item.version === record.currentVersion);
  const intent = Object.values(round.commandInterpretations ?? {}).find(
    (item) => item.intakeId === record.intakeId,
  );
  const candidate = (current?.candidate ?? {}) as Record<string, unknown>;
  return {
    intakeId: record.intakeId,
    candidateId: record.candidateId,
    stage: record.stage,
    seat: record.seat,
    status: record.status,
    version: record.currentVersion,
    contentDigest: current?.contentDigest,
    preparedByParticipantId: record.preparedByParticipantId,
    ...(intent ? { intentId: intent.intentId } : {}),
    delegationId: record.delegationId,
    activeDmParticipantIds: record.activeDmParticipantIds,
    updatedAt: record.updatedAt,
    ...(record.returned?.reason ? { returnReason: record.returned.reason } : {}),
    ...(record.withdrawal?.reason ? { withdrawalReason: record.withdrawal.reason } : {}),
    summary: {
      kind: candidate.kind,
      actionCount: Array.isArray(candidate.actions) ? candidate.actions.length : undefined,
      unitCount: Array.isArray(candidate.units) ? candidate.units.length : undefined,
    },
  };
}

export function seatSummary(round: RoundWorkFile | null, seat: SeatId): WorkContextSeatSummary {
  if (!round) {
    return { seat, recon: {}, orders: {}, confirmed: 0, awaiting: 0, returned: 0, missing: true };
  }
  const records = Object.values(round.intake).filter(
    (record) => record.seat === seat && record.status !== "withdrawn",
  );
  const byStage = (stage: IntakeStage) => {
    const list = records.filter((record) => record.stage === stage);
    return {
      count: list.length,
      confirmed: list.filter((item) => item.status === "confirmed" || item.status === "frozen").length,
      awaiting: list.filter((item) => item.status === "awaiting_confirmation").length,
      returned: list.filter((item) => item.status === "returned").length,
      withdrawn: Object.values(round.intake).filter(
        (item) => item.seat === seat && item.stage === stage && item.status === "withdrawn",
      ).length,
      missing: list.length === 0,
      records: list.map((item) => intakeSummary(round, item)),
    };
  };
  const recon = byStage("recon");
  const orders = byStage("orders");
  return {
    seat,
    recon,
    orders,
    confirmed: recon.confirmed + orders.confirmed,
    awaiting: recon.awaiting + orders.awaiting,
    returned: recon.returned + orders.returned,
    missing: recon.missing || orders.missing,
  };
}

export function todosFor(
  auth: AuthContext,
  round: RoundWorkFile | null,
  seats: SeatId[],
): WorkContextTodo[] {
  if (!round) return [];
  const todos: WorkContextTodo[] = [];
  const allSeatsVisible = auth.host || auth.roles.has("gm");
  for (const seat of seats) {
    for (const record of Object.values(round.intake)) {
      if (record.seat !== seat) continue;
      if (record.status === "awaiting_confirmation") {
        todos.push({
          kind: "action_confirm",
          id: record.intakeId,
          seat,
          status: record.status,
          version: record.currentVersion,
          summary: `${record.stage} 行动等待本席 DM 确认`,
        });
      } else if (record.status === "returned") {
        todos.push({
          kind: "action_revise",
          id: record.intakeId,
          seat,
          status: record.status,
          version: record.currentVersion,
          summary: `${record.stage} 行动已退回，等待修订并重新确认`,
        });
      }
    }
    const reconRecords = Object.values(round.intake).filter(
      (item) => item.seat === seat && item.stage === "recon" && item.status !== "withdrawn",
    );
    const orderRecords = Object.values(round.intake).filter(
      (item) => item.seat === seat && item.stage === "orders" && item.status !== "withdrawn",
    );
    if (round.phase === "recon_intake" && reconRecords.length === 0) {
      todos.push({
        kind: "missing_intake",
        id: `${round.openingHour}:recon:${seat}`,
        seat,
        status: "missing",
        summary: "缺少侦察决定",
      });
    }
    if (round.phase === "orders_intake" && orderRecords.length === 0) {
      todos.push({
        kind: "missing_intake",
        id: `${round.openingHour}:orders:${seat}`,
        seat,
        status: "missing",
        summary: "缺少正式命令",
      });
    }
    if (allSeatsVisible) {
      for (const inquiry of round.inquiries) {
        if (inquiry.seat === seat && inquiry.status !== "delivered") {
          todos.push({
            kind: "inquiry_open",
            id: inquiry.inquiryId,
            seat,
            status: inquiry.status,
            summary: "玩家询问等待答复或转交裁定",
          });
        }
      }
    } else if (auth.dmSeats.has(seat)) {
      for (const inquiry of round.inquiries) {
        if (inquiry.seat === seat && inquiry.status === "delivered") {
          todos.push({
            kind: "response_delivered",
            id: inquiry.inquiryId,
            seat,
            status: inquiry.status,
            summary: "答复已送达",
          });
        }
      }
    }
  }
  // 席间未处理信件、未完成研判与个人未办事项进入待办，跨重启按任职恢复。
  for (const seat of seats) {
    for (const letter of round.letters ?? []) {
      if (letter.toSeat !== seat || letter.status !== "pending") continue;
      todos.push({
        kind: letter.requiresReply ? "letter_reply" : "letter_pending",
        id: letter.letterId,
        seat,
        status: letter.status,
        version: letter.version,
        summary: letter.requiresReply ? "席间来信等待回复" : "席间来信等待处理",
      });
    }
    const stage =
      round.phase === "recon_intake" || round.phase === "recon_frozen"
        ? "recon"
        : round.phase === "orders_intake" || round.phase === "orders_frozen" || round.phase === "signed"
          ? "orders"
          : null;
    const active = activeAppointmentForSeat(auth.campaign, seat);
    if (stage && active) {
      const record = findDeliberation(round, stage, seat, active.appointment.appointmentId);
      const control = round.deliberationControl?.[stage];
      if (record?.status !== "completed") {
        todos.push({
          kind: "deliberation",
          id: `${round.openingHour}:deliberation:${stage}:${seat}:${active.appointment.appointmentId}`,
          seat,
          status: control?.paused ? "paused" : record?.status ?? "pending",
          version: record?.version ?? 0,
          summary: control?.paused ? "本阶段研判已暂停" : "等待本席完成阶段研判",
        });
      }
    }
    if (active && auth.dmSeats.has(seat) && active.participantId === auth.participant.id) {
      const memory = memoryRecordForSeat(
        auth.campaign,
        seat,
        active.participantId,
        active.appointment.appointmentId,
      );
      for (let i = 0; i < (memory?.openItems.length ?? 0); i += 1) {
        todos.push({
          kind: "open_item",
          id: `${memory!.memoryId}:open:${i}`,
          seat,
          status: "open",
          summary: memory!.openItems[i]!.slice(0, 200),
        });
      }
    }
  }
  if (allSeatsVisible) {
    const visibleTasks = auth.host
      ? round.tasks
      : round.tasks.filter((task) => task.assignedToParticipantId === auth.participant.id);
    for (const task of visibleTasks) {
      if (task.status === "open" || task.status === "in_progress") {
        todos.push({
          kind: "adjudication_task",
          id: task.taskId,
          status: task.status,
          summary: task.openQuestions.length > 0 ? "裁判任务有未决问题" : "裁判任务待完成",
          assignedToParticipantId: task.assignedToParticipantId,
        });
      }
    }
    for (const escalation of round.escalations) {
      if (escalation.status === "open") {
        todos.push({
          kind: "escalation",
          id: escalation.escalationId,
          seat: escalation.seat,
          status: escalation.status,
          summary: "询问等待 GM 裁定",
        });
      }
    }
    const completed = round.trials.filter((item) => item.status === "completed");
    if (round.phase === "orders_frozen" && completed.length > 0) {
      todos.push({
        kind: "trial_sign",
        id: completed[completed.length - 1]!.trialId,
        status: "completed",
        summary: "试算已完成，等待授权签署",
      });
    }
    if (round.phase === "signed") {
      todos.push({
        kind: "round_publish",
        id: round.signed?.trialId ?? "signed",
        status: "signed",
        summary: "已签署，等待主推正式发布",
      });
    }
    if (round.phase === "published") {
      for (const seat of seats) {
        const hasDelivery = round.reportDeliveries.some((item) => item.seat === seat);
        if (!hasDelivery) {
          todos.push({
            kind: "report_deliver",
            id: `${round.openingHour}:report:${seat}`,
            seat,
            status: "pending",
            summary: "战报尚未登记送达",
          });
        }
      }
    }
  }
  return todos;
}

export function visibleTask(task: AdjudicationTask) {
  return {
    taskId: task.taskId,
    phase: task.phase,
    theater: task.theater,
    assignedToParticipantId: task.assignedToParticipantId,
    allowedMaterials: [...task.allowedMaterials],
    relatedActionIds: [...task.relatedActionIds],
    dependsOn: [...task.dependsOn],
    openQuestions: [...task.openQuestions],
    status: task.status,
    version: task.version,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

export function visibleDraft(draft: AdjudicationDraft) {
  return {
    draftId: draft.draftId,
    taskId: draft.taskId,
    status: draft.status,
    currentVersion: draft.currentVersion,
    frozenOrdersDigest: draft.frozenOrdersDigest,
    actionIds: [...draft.actionIds],
    versions: draft.versions.map((item) => ({
      version: item.version,
      contentDigest: item.contentDigest,
      hasRefereeInput: Boolean(item.refereeInput),
      actionIds: [...item.actionIds],
      ...(item.revisionReason ? { revisionReason: item.revisionReason } : {}),
      createdAt: item.createdAt,
    })),
    updatedAt: draft.updatedAt,
  };
}
