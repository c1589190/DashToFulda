import type { SeatId } from "../model/types.js";
import { SEAT_IDS, isSeatId, seatSide } from "../model/types.js";
import type { Appointment, CampaignWorkFile, IntakeStage } from "./types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import { actorSnapshot } from "./intake-build.js";
import type {
  DeliberationRecord,
  DeliberationStageControl,
  RoundWorkFile,
} from "./work-types.js";

export type DeliberationControlAction =
  | "pause"
  | "resume"
  | "timeout"
  | "takeover"
  | "complete";

export interface ActivityCompleteInput {
  operationId: string;
  openingHour?: number;
  stage?: IntakeStage;
  memo?: string;
}

export interface ActivityControlInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  stage?: IntakeStage;
  action: DeliberationControlAction;
  seat?: SeatId;
  reason?: string;
  memo?: string;
}

export interface ActiveAppointment {
  appointment: Appointment;
  participantId: string;
}

function requireRoundVersion(round: RoundWorkFile, expected: unknown): void {
  if (expected === undefined) return;
  if (typeof expected !== "number" || expected !== round.version) {
    throw new RuntimeError("VERSION_CONFLICT", "回合工作版本已改变", {
      expectedVersion: expected,
      currentVersion: round.version,
    });
  }
}

export function activeAppointmentForSeat(
  campaign: CampaignWorkFile,
  seat: SeatId,
): ActiveAppointment | undefined {
  const appointment = campaign.appointments.find(
    (item) =>
      item.role === "dm" &&
      item.seat === seat &&
      item.status === "active" &&
      campaign.participants[item.participantId]?.status === "active",
  );
  return appointment ? { appointment, participantId: appointment.participantId } : undefined;
}

export function stageForRound(round: RoundWorkFile, requested?: IntakeStage): IntakeStage {
  if (requested !== undefined) {
    if (requested !== "recon" && requested !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "研判阶段无效");
    }
    return requested;
  }
  if (round.phase === "recon_intake" || round.phase === "recon_frozen") return "recon";
  return "orders";
}

function clampMemo(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "研判备忘必须是文本");
  }
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > 4000) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "研判备忘过长");
  }
  return text;
}

export function findDeliberation(
  round: RoundWorkFile,
  stage: IntakeStage,
  seat: SeatId,
  appointmentId: string | undefined,
): DeliberationRecord | undefined {
  const list = round.deliberations ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const record = list[i]!;
    if (
      record.stage === stage &&
      record.seat === seat &&
      record.appointmentId === appointmentId
    ) {
      return record;
    }
  }
  return undefined;
}

export function ensureDeliberationRecord(
  ctx: RunContext,
  round: RoundWorkFile,
  stage: IntakeStage,
  seat: SeatId,
  appointment: Appointment,
): DeliberationRecord {
  round.deliberations ??= [];
  const existing = findDeliberation(round, stage, seat, appointment.appointmentId);
  if (existing) return existing;
  const now = ctx.deps.now();
  const record: DeliberationRecord = {
    deliberationId: `deliberation-${stage}-${seat.replace(":", "-")}-${appointment.appointmentId}`,
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    stage,
    seat,
    appointmentId: appointment.appointmentId,
    participantId: appointment.participantId,
    status: "in_progress",
    controller: "seat",
    version: 1,
    startedAt: now,
    updatedAt: now,
    history: [
      {
        at: now,
        event: "started",
        actor: actorSnapshot(ctx, "dm", seat),
        version: 1,
      },
    ],
  };
  round.deliberations.push(record);
  return record;
}

export function stageControl(
  round: RoundWorkFile,
  stage: IntakeStage,
): DeliberationStageControl {
  round.deliberationControl ??= {};
  const control = round.deliberationControl[stage];
  if (control) return control;
  const created: DeliberationStageControl = { paused: false };
  round.deliberationControl[stage] = created;
  return created;
}

export function readStageControl(
  round: RoundWorkFile,
  stage: IntakeStage,
): DeliberationStageControl {
  return round.deliberationControl?.[stage] ?? { paused: false };
}

export function completeDeliberation(
  ctx: RunContext,
  input: ActivityCompleteInput,
  round: RoundWorkFile,
) {
  const stage = stageForRound(round, input.stage);
  if (round.phase !== `${stage}_intake`) {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前不在该阶段收单期");
  }
  if (!ctx.auth.dmSeats.size) {
    throw new RuntimeError("PERMISSION_DENIED", "只有本席 DM 可以登记研判完成");
  }
  const seats = [...ctx.auth.dmSeats];
  if (seats.length !== 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时需在席位上下文内操作");
  }
  const seat = seats[0]!;
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) throw new RuntimeError("PERMISSION_DENIED", "DM 任职无效");
  const control = readStageControl(round, stage);
  if (control.paused) {
    throw new RuntimeError("DELIBERATION_PAUSED", "主推已暂停本阶段研判");
  }
  const record = ensureDeliberationRecord(ctx, round, stage, seat, appointment);
  if (record.status === "completed") {
    throw new RuntimeError("DELIBERATION_ALREADY_COMPLETED", "本席已完成该阶段研判");
  }
  if (record.status === "timed_out") {
    throw new RuntimeError("DELIBERATION_TIMED_OUT", "本席该阶段研判已超时");
  }
  if (record.controller === "host") {
    throw new RuntimeError("PERMISSION_DENIED", "本席研判已由主推接管");
  }
  const memo = clampMemo(input.memo);
  const now = ctx.deps.now();
  record.status = "completed";
  record.completionKind = "deliberated";
  record.updatedAt = now;
  record.completedAt = now;
  record.version += 1;
  if (memo !== undefined) record.memo = memo;
  record.history.push({
    at: now,
    event: "completed",
    actor: actorSnapshot(ctx, "dm", seat),
    version: record.version,
  });
  return {
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    stage,
    seat,
    appointmentId: appointment.appointmentId,
    status: record.status,
    version: record.version,
    completedAt: now,
    hasMemo: memo !== undefined,
    counts: { completed: 1, memo: memo ? 1 : 0 },
  };
}

/** DM 未经 activity_complete 直接确认提交时，将进度记为隐式完成，避免卡在待办。 */
export function recordImplicitSubmission(
  ctx: RunContext,
  round: RoundWorkFile,
  stage: IntakeStage,
  seat: SeatId,
): DeliberationRecord | undefined {
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) return undefined;
  const existing = findDeliberation(round, stage, seat, appointment.appointmentId);
  if (existing?.status === "completed") return existing;
  const record = existing ?? ensureDeliberationRecord(ctx, round, stage, seat, appointment);
  const now = ctx.deps.now();
  record.status = "completed";
  record.completionKind = "implicit_submission";
  record.updatedAt = now;
  record.completedAt = now;
  record.version += 1;
  record.history.push({
    at: now,
    event: "implicit_submission",
    actor: actorSnapshot(ctx, "dm", seat),
    version: record.version,
  });
  return record;
}

export function controlDeliberationActivity(
  ctx: RunContext,
  input: ActivityControlInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("round.control");
  requireRoundVersion(round, input.expectedVersion);
  const stage = stageForRound(round, input.stage);
  if (round.phase !== `${stage}_intake`) {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前不在该阶段收单期");
  }
  const now = ctx.deps.now();
  const actor = actorSnapshot(ctx, "host");
  if (input.action === "pause") {
    const control = stageControl(round, stage);
    if (!control.paused) {
      control.paused = true;
      control.pausedAt = now;
      control.pausedBy = actor;
      if (input.reason) control.reason = input.reason;
    }
    return {
      stage,
      action: "pause",
      paused: true,
      pausedAt: control.pausedAt,
      counts: { paused: 1 },
    };
  }
  if (input.action === "resume") {
    const control = stageControl(round, stage);
    if (control.paused) {
      const pausedAtMs = control.pausedAt ? Date.parse(control.pausedAt) : NaN;
      const nowMs = Date.parse(now);
      if (Number.isFinite(pausedAtMs) && Number.isFinite(nowMs) && nowMs > pausedAtMs) {
        control.pausedMs = (control.pausedMs ?? 0) + (nowMs - pausedAtMs);
      }
      control.paused = false;
      delete control.pausedAt;
      delete control.pausedBy;
      delete control.reason;
    }
    return {
      stage,
      action: "resume",
      paused: false,
      pausedMs: control.pausedMs ?? 0,
      counts: { resumed: 1 },
    };
  }
  if (input.action === "timeout") {
    const targets: SeatId[] = input.seat
      ? [requireSeat(input.seat)]
      : SEAT_IDS.filter((seat) => activeAppointmentForSeat(ctx.campaign, seat));
    const timedOut: string[] = [];
    for (const seat of targets) {
      const active = activeAppointmentForSeat(ctx.campaign, seat);
      if (!active) continue;
      const existing = findDeliberation(round, stage, seat, active.appointment.appointmentId);
      if (existing?.status === "completed") continue;
      const record =
        existing ?? ensureDeliberationRecord(ctx, round, stage, seat, active.appointment);
      record.status = "timed_out";
      record.timedOutAt = now;
      record.updatedAt = now;
      record.version += 1;
      record.history.push({
        at: now,
        event: "timed_out",
        actor,
        version: record.version,
        ...(input.reason ? { note: input.reason.slice(0, 240) } : {}),
      });
      timedOut.push(seat);
    }
    return {
      stage,
      action: "timeout",
      timedOut,
      counts: { timedOut: timedOut.length },
    };
  }
  if (input.action === "takeover" || input.action === "complete") {
    if (!input.seat) throw new RuntimeError("INVALID_RUNTIME_INPUT", "接管需要指定席位");
    const seat = requireSeat(input.seat);
    const active = activeAppointmentForSeat(ctx.campaign, seat);
    if (!active) throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "该席位没有在任 DM");
    const record = ensureDeliberationRecord(ctx, round, stage, seat, active.appointment);
    const complete = input.action === "complete";
    if (record.status === "completed" && complete) {
      throw new RuntimeError("DELIBERATION_ALREADY_COMPLETED", "本席已完成该阶段研判");
    }
    record.controller = "host";
    record.takeover = {
      by: actor,
      at: now,
      ...(input.reason ? { reason: input.reason } : {}),
    };
    record.updatedAt = now;
    record.version += 1;
    const memo = clampMemo(input.memo);
    if (memo !== undefined) record.memo = memo;
    record.history.push({
      at: now,
      event: complete ? "host_completed" : "takeover",
      actor,
      version: record.version,
    });
    if (complete) {
      record.status = "completed";
      record.completionKind = "host_takeover";
      record.completedAt = now;
    }
    return {
      stage,
      action: input.action,
      seat,
      appointmentId: active.appointment.appointmentId,
      controller: record.controller,
      status: record.status,
      version: record.version,
      counts: { takeover: 1, completed: complete ? 1 : 0 },
    };
  }
  throw new RuntimeError("INVALID_RUNTIME_INPUT", "未知研判控制操作");
}

function requireSeat(value: unknown): SeatId {
  if (typeof value !== "string" || !isSeatId(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  }
  return value;
}

export function seatDeliberationSummary(
  round: RoundWorkFile | null,
  stage: IntakeStage,
  seat: SeatId,
  appointmentId?: string,
) {
  if (!round) {
    return { seat, stage, status: "not_started" as const, version: 0, appointmentId };
  }
  const record = findDeliberation(round, stage, seat, appointmentId);
  return {
    seat,
    stage,
    appointmentId: appointmentId ?? record?.appointmentId,
    status: record?.status ?? ("not_started" as const),
    version: record?.version ?? 0,
    ...(record?.memo ? { memo: record.memo } : {}),
    ...(record?.completionKind ? { completionKind: record.completionKind } : {}),
    ...(record?.completedAt ? { completedAt: record.completedAt } : {}),
    ...(record?.timedOutAt ? { timedOutAt: record.timedOutAt } : {}),
    ...(record?.controller === "host" ? { controller: record.controller } : {}),
    updatedAt: record?.updatedAt,
    side: seatSide(seat),
    sameSide: true,
  };
}
