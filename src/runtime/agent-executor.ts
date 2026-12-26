import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { SeatId } from "../model/types.js";
import type { DecisionRuntimeService } from "./service.js";
import { RuntimeError } from "./errors.js";
import type { SeatModel, AgentStage } from "./agent-model.js";
import { createOfflineSeatModel } from "./agent-model.js";
import type { SeatAgentConfig } from "./agent-config.js";
import {
  Semaphore,
  emptyResult,
  type DeliberationExecutorOptions,
  type DeliberationRunResult,
  type ExecutorCounters,
  type SeatAgentResult,
} from "./agent-executor-types.js";
import { jobSeat } from './agent-job-fence.js';
import { runAgentSeat } from "./agent-seat.js";

export type {
  DeliberationExecutorOptions,
  DeliberationRunResult,
  SeatAgentResult,
  SeatAgentStatus,
} from "./agent-executor-types.js";

export class DeliberationExecutor {
  private readonly service: DecisionRuntimeService;
  private readonly seats: SeatAgentConfig[];
  private readonly model: SeatModel;
  private readonly concurrency: number;
  private readonly maxCallsPerSeat: number;
  private readonly maxTotalCalls: number;
  private readonly maxSteps: number;
  private readonly waitTimeoutMs: number;
  private readonly maxWaitTimeoutMs: number;
  private readonly maxCycles: number;
  private readonly logger?: Logger;

  constructor(options: DeliberationExecutorOptions) {
    if (!options.seats.length) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "执行器至少需要一个席位配置");
    }
    if (new Set(options.seats.map((item) => item.seat)).size !== options.seats.length) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "执行器席位配置不可重复");
    }
    this.service = options.service;
    this.seats = options.seats;
    this.model = options.model ?? createOfflineSeatModel();
    this.concurrency = Math.max(1, options.concurrency ?? 2);
    this.maxCallsPerSeat = Math.max(1, options.maxModelCallsPerSeat ?? Infinity);
    this.maxTotalCalls = Math.max(1, options.maxModelCalls ?? Infinity);
    this.maxSteps = Math.max(1, options.maxStepsPerSeat ?? Infinity);
    this.waitTimeoutMs = Math.max(0, options.waitTimeoutMs ?? 500);
    this.maxWaitTimeoutMs = Math.max(0, options.maxWaitTimeoutMs ?? 30_000);
    this.maxCycles = Math.max(1, options.maxCycles ?? 6);
    this.logger = options.logger ?? this.service.deps.logger;
  }

  async runStage(input: {
    stage: AgentStage;
    openingHour?: number;
    seats?: SeatId[];
  }): Promise<DeliberationRunResult> {
    const started = performance.now();
    if (input.stage !== "recon" && input.stage !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "执行阶段无效");
    }
    const targets = input.seats
      ? this.seats.filter((item) => input.seats!.includes(item.seat))
      : this.seats;
    const semaphore = new Semaphore(this.concurrency);
    const counters: ExecutorCounters = {
      totalCalls: 0,
      waits: 0,
      waitsReleased: 0,
      chatWakes: 0,
      budgetExhausted: false,
    };
    const results = new Map<SeatId, SeatAgentResult>();
    const seenPending = new Map<SeatId, Set<string>>();
    const needsChatWake = (config: SeatAgentConfig) => {
      const { principal } = this.service.authenticateDetail(config.token);
      return this.service.getSeatChatContext(principal, {
        openingHour: input.openingHour, seat: config.seat, stage: input.stage,
      }).mentioned;
    };
    type Scheduled = { config: SeatAgentConfig; chatWake: boolean };
    let runSeats: Scheduled[] = targets.map((config) => {
      try {
        return { config, chatWake: needsChatWake(config) };
      } catch {
        return { config, chatWake: false };
      }
    });
    let cycles = 0;
    while (runSeats.length > 0 && cycles < this.maxCycles) {
      cycles += 1;
      await Promise.all(
        runSeats.map(async ({ config, chatWake }) => {
          if (chatWake) counters.chatWakes += 1;
          const result = await jobSeat.run(config.seat,runAgentSeat,{
            service: this.service,
            config,
            model: this.model,
            stage: input.stage,
            ...(input.openingHour !== undefined ? { openingHour: input.openingHour } : {}),
            semaphore,
            maxCallsPerSeat: this.maxCallsPerSeat,
            maxTotalCalls: this.maxTotalCalls,
            maxSteps: this.maxSteps,
            waitTimeoutMs: this.waitTimeoutMs,
            maxWaitTimeoutMs: this.maxWaitTimeoutMs,
            counters,
            logger: this.logger,
            ...(results.get(config.seat) ? { previous: results.get(config.seat)! } : {}),
            chatWake,
          });
          results.set(config.seat, result);
        }),
      );
      const next: Scheduled[] = [];
      const queued = new Set<SeatId>();
      for (const config of targets) {
        const previous = results.get(config.seat);
        if (
          !previous ||
          ["paused", "timed_out", "human_controlled", "human_takeover", "unavailable", "inactive", "error", "budget_exhausted"].includes(
            previous.status,
          )
        ) {
          continue;
        }
        if (previous.steps >= this.maxSteps) continue;
        if (previous.status === "in_progress" && previous.completed > 0) {
          next.push({ config, chatWake: false });
          queued.add(config.seat);
          continue;
        }
        let detail;
        try {
          detail = this.service.authenticateDetail(config.token);
        } catch {
          continue;
        }
        if (detail.auth.participant.kind === "human" || !detail.auth.dmSeats.has(config.seat)) {
          continue;
        }
        let inbox;
        try {
          inbox = this.service.communicationInbox(detail.principal, {
            ...(input.openingHour !== undefined ? { openingHour: input.openingHour } : {}),
            seat: config.seat,
            status: "pending",
            includeSent: false,
          });
        } catch {
          continue;
        }
        const pendingIds = inbox.received.map((item) => item.letterId).sort();
        const seen = seenPending.get(config.seat) ?? new Set<string>();
        const fresh = pendingIds.filter((id) => !seen.has(id));
        if (fresh.length > 0) {
          for (const id of fresh) seen.add(id);
          seenPending.set(config.seat, seen);
          next.push({ config, chatWake: false });
          queued.add(config.seat);
          continue;
        }
        try {
          if (needsChatWake(config) && !queued.has(config.seat)) {
            next.push({ config, chatWake: true });
            queued.add(config.seat);
          }
        } catch {
          continue;
        }
      }
      runSeats = next;
    }
    const ordered = targets.map((item) => results.get(item.seat) ?? emptyResult(item.seat));
    const summary: DeliberationRunResult = {
      stage: input.stage,
      ...(input.openingHour !== undefined ? { openingHour: input.openingHour } : {}),
      results: ordered,
      metrics: {
        modelCalls: counters.totalCalls,
        maxConcurrentModelCalls: semaphore.peak,
        waits: counters.waits,
        waitsReleased: counters.waitsReleased,
        chatWakes: counters.chatWakes,
        chatMessages: ordered.reduce((sum, item) => sum + item.chatSends, 0),
        budgetExhausted: counters.budgetExhausted,
        cycles,
        durationMs: performance.now() - started,
      },
      counts: {
        seats: ordered.length,
        completed: ordered.filter((item) => item.status === "completed").length,
        pending: ordered.filter((item) => item.status !== "completed").length,
        modelCalls: counters.totalCalls,
        chatMessages: ordered.reduce((sum, item) => sum + item.chatSends, 0),
      },
    };
    this.logger?.info("agent.stage.completed", {
      operation: "runtime",
      result: summary.counts.pending ? 'failed' : 'completed',
      ...(summary.counts.pending ? {errorCode:'AGENT_STAGE_INCOMPLETE'} : {}),
      campaignId: this.service.store.readCampaign()?.campaignId,
      ...(input.openingHour !== undefined ? { gameHour: input.openingHour } : {}),
      phase: input.stage,
      durationMs: performance.now() - started,
      counts: {
        seats: summary.counts.seats,
        completed: summary.counts.completed,
        pending: summary.counts.pending,
        modelCalls: summary.counts.modelCalls,
        chatMessages: summary.counts.chatMessages,
        chatWakes: counters.chatWakes,
        cycles,
        waits: counters.waits,
      },
    });
    return summary;
  }
}
