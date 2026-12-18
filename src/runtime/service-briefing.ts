import { performance } from "node:perf_hooks";
import type { SeatId } from "../model/types.js";
import { SEAT_IDS, isSeatId } from "../model/types.js";
import { RuntimeError } from "./errors.js";
import { resolveAuth } from "./core.js";
import type { Principal } from "./types.js";
import { buildWorkContext } from "./context.js";
import { viewerSeats } from "./context-helpers.js";
import { DecisionRuntimeAdjudicationService } from "./service-adjudication.js";
import { buildSeatBriefing, type BriefingInput } from "./briefing.js";
import { buildReconReceipt } from "./recon-receipt.js";
import { currentRoundForHour } from "./intel-state.js";
import {
  activeAppointmentForSeat,
  completeDeliberation,
  controlDeliberationActivity,
  readStageControl,
  seatDeliberationSummary,
  stageForRound,
  type ActivityCompleteInput,
  type ActivityControlInput,
} from "./deliberation.js";
import { listSeatLetters } from "./communications-seat.js";
import type { IntakeStage } from "./types.js";
import type { ActivitySeatStatus, ActivityStatusResult } from "./work-types.js";

export function requireSeatInput(value: unknown): SeatId {
  if (typeof value !== "string" || !isSeatId(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  }
  return value;
}

export class DecisionRuntimeBriefingService extends DecisionRuntimeAdjudicationService {
  protected seatContext(principal: Principal) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = resolveAuth(this.deps, campaign, principal);
    return { campaign, auth, officialHour: this.officialHour() };
  }

  private resolveBriefingSeat(auth: ReturnType<typeof resolveAuth>, requested?: SeatId): SeatId {
    if (requested !== undefined) {
      const seat = requireSeatInput(requested);
      auth.require("context.read", { seat });
      return seat;
    }
    if (auth.dmSeats.size === 1) return [...auth.dmSeats][0]!;
    if (auth.dmSeats.size > 1) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时必须指定席位");
    }
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "查询简报必须指定席位");
  }

  getSeatBriefing(principal: Principal, input: BriefingInput = {}) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const seat = this.resolveBriefingSeat(auth, input.seat);
    const selected = currentRoundForHour(this.store, officialHour, input.openingHour);
    // 正式发布后、下一轮开启前，简报读取 H+4 正式状态与上轮正式回执，不回到旧轮侦察节点。
    const round =
      selected && selected.phase === "published" && input.openingHour === undefined
        ? null
        : selected;
    if (input.stage !== undefined && input.stage !== "recon" && input.stage !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "研判阶段无效");
    }
    const context = buildWorkContext(campaign, auth, officialHour, round);
    const briefing = buildSeatBriefing(
      { deps: this.deps, auth, campaign },
      round,
      officialHour,
      seat,
      input,
      context.todos as unknown as Array<Record<string, unknown>>,
    );
    this.deps.logger?.info("runtime.seat_briefing", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: briefing.atHour,
      durationMs: performance.now() - started,
      counts: briefing.counts,
    });
    return briefing;
  }

  seatBriefing(principal: Principal, input: BriefingInput = {}) {
    return this.getSeatBriefing(principal, input);
  }

  getReconReceipt(
    principal: Principal,
    input: { openingHour?: number; seat?: SeatId; atHour?: number } = {},
  ) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const seat = this.resolveBriefingSeat(auth, input.seat);
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    if (!round) throw new RuntimeError("RECON_NOT_PUBLISHED", "本轮侦察结果尚未发布");
    const result = buildReconReceipt({ deps: this.deps, auth, campaign }, round, seat, input.atHour);
    this.deps.logger?.info("runtime.recon_receipt", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: result.atHour,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  reconReceipt(
    principal: Principal,
    input: { openingHour?: number; seat?: SeatId; atHour?: number } = {},
  ) {
    return this.getReconReceipt(principal, input);
  }

  getActivityStatus(
    principal: Principal,
    input: { openingHour?: number; stage?: IntakeStage; seat?: SeatId } = {},
  ) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    const stage: IntakeStage = round
      ? stageForRound(round, input.stage)
      : (input.stage ?? "recon");
    if (stage !== "recon" && stage !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "研判阶段无效");
    }
    if (input.seat !== undefined) {
      const seat = requireSeatInput(input.seat);
      auth.require("context.read", { seat });
    }
    const allowedSeats = new Set<SeatId>(
      auth.host || auth.roles.has("gm") ? [...SEAT_IDS] : viewerSeats(auth),
    );
    if (input.seat) {
      for (const seat of [...allowedSeats]) {
        if (seat !== input.seat) allowedSeats.delete(seat);
      }
    }
    const control = round ? readStageControl(round, stage) : { paused: false };
    const seats: ActivitySeatStatus[] = [...allowedSeats]
      .sort()
      .map((seat): ActivitySeatStatus => {
        const active = activeAppointmentForSeat(campaign, seat);
        const summary = seatDeliberationSummary(
          round,
          stage,
          seat,
          active?.appointment.appointmentId,
        );
        const participant = active
          ? campaign.participants[active.participantId]
          : undefined;
        const letters = round
          ? listSeatLetters(
              { deps: this.deps, auth, campaign },
              round,
              { status: "pending", seat, includeSent: false },
              seat,
            )
          : null;
        return {
          ...summary,
          status: summary.status === "not_started" ? ("pending" as const) : summary.status,
          recordStatus: summary.status,
          appointmentId: active?.appointment.appointmentId,
          participantId: active?.participantId,
          participantDisplayName: participant?.displayName,
          participantKind: participant?.kind,
          incomplete: summary.status !== "completed",
          pendingLetters: letters?.pending ?? 0,
        };
      });
    const completed = seats.filter((item) => item.recordStatus === "completed").length;
    const timedOut = seats.filter((item) => item.recordStatus === "timed_out").length;
    const inProgress = seats.filter(
      (item) => item.recordStatus === "in_progress",
    ).length;
    const pending = seats.length - completed - timedOut;
    let self: Record<string, unknown> | null = null;
    if (auth.dmSeats.size > 0) {
      const selfSeats = [...auth.dmSeats].filter((seat) => allowedSeats.has(seat));
      self = {
        seats: selfSeats.sort(),
        progress: seats.filter((item) => auth.dmSeats.has(item.seat)),
      };
    }
    const result: ActivityStatusResult = {
      campaignId: campaign.campaignId,
      officialHour,
      openingHour: round?.openingHour ?? officialHour,
      targetHour: round?.targetHour ?? officialHour + 4,
      phase: round?.phase ?? null,
      stage,
      active: round?.phase === `${stage}_intake`,
      status: control.paused
        ? "paused"
        : seats.length > 0 && completed === seats.length
          ? "completed"
          : "in_progress",
      control: {
        paused: Boolean(control.paused),
        ...(control.pausedAt ? { pausedAt: control.pausedAt } : {}),
        ...(control.reason ? { reason: control.reason } : {}),
        pausedMs: control.pausedMs ?? 0,
      },
      seats,
      ...(self ? { self } : {}),
      counts: {
        seats: seats.length,
        completed,
        timedOut,
        inProgress,
        pending,
        pendingLetters: seats.reduce((sum, item) => sum + item.pendingLetters, 0),
      },
    };
    this.deps.logger?.info("runtime.activity_status", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: officialHour,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  activityStatus(
    principal: Principal,
    input: { openingHour?: number; stage?: IntakeStage; seat?: SeatId } = {},
  ) {
    return this.getActivityStatus(principal, input);
  }

  completeActivity(principal: Principal, input: ActivityCompleteInput) {
    return this.roundOp(principal, this.roundFor(input), "activity_complete", input, (ctx) =>
      completeDeliberation(ctx, input, ctx.round),
    );
  }

  activityComplete(principal: Principal, input: ActivityCompleteInput) {
    return this.completeActivity(principal, input);
  }

  controlActivity(principal: Principal, input: ActivityControlInput) {
    return this.roundOp(principal, this.roundFor(input), "activity_control", input, (ctx) =>
      controlDeliberationActivity(ctx, input, ctx.round),
    );
  }

  activityControl(principal: Principal, input: ActivityControlInput) {
    return this.controlActivity(principal, input);
  }

  controlDeliberation(principal: Principal, input: ActivityControlInput) {
    return this.controlActivity(principal, input);
  }
}
