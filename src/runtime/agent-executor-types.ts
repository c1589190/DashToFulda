import { createHash } from "node:crypto";
import type { SeatId } from "../model/types.js";
import type { DecisionRuntimeService } from "./service.js";
import type { AgentStage, SeatModel } from "./agent-model.js";
import type { SeatAgentConfig } from "./agent-config.js";

export interface DeliberationExecutorOptions {
  service: DecisionRuntimeService;
  seats: SeatAgentConfig[];
  model?: SeatModel;
  concurrency?: number;
  maxModelCallsPerSeat?: number;
  maxModelCalls?: number;
  maxStepsPerSeat?: number;
  waitTimeoutMs?: number;
  maxWaitTimeoutMs?: number;
  maxCycles?: number;
  logger?: import("../logging/logger.js").Logger;
}

export type SeatAgentStatus =
  | "completed"
  | "in_progress"
  | "paused"
  | "timed_out"
  | "human_controlled"
  | "human_takeover"
  | "unavailable"
  | "budget_exhausted"
  | "wait_timeout"
  | "inactive"
  | "error";

export interface SeatAgentResult {
  seat: SeatId;
  participantId?: string;
  appointmentId?: string;
  status: SeatAgentStatus;
  modelCalls: number;
  steps: number;
  sends: number;
  replies: number;
  chatSends: number;
  chatLatestSequence?: number;
  handled: number;
  waits: number;
  recorded: number;
  confirmed: number;
  completed: number;
  waitTimeouts: number;
  errorCode?: string;
}

export interface DeliberationRunResult {
  stage: AgentStage;
  openingHour?: number;
  results: SeatAgentResult[];
  metrics: {
    modelCalls: number;
    maxConcurrentModelCalls: number;
    waits: number;
    waitsReleased: number;
    chatWakes: number;
    chatMessages: number;
    budgetExhausted: boolean;
    cycles: number;
    durationMs: number;
  };
  counts: {
    seats: number;
    completed: number;
    pending: number;
    modelCalls: number;
    chatMessages: number;
  };
}

export class Semaphore {
  private active = 0;
  private maxActive = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  get activeCount(): number {
    return this.active;
  }

  get peak(): number {
    return this.maxActive;
  }

  async run<T>(task: () => Promise<T> | T): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export interface ExecutorCounters {
  totalCalls: number;
  waits: number;
  waitsReleased: number;
  chatWakes: number;
  budgetExhausted: boolean;
}

export function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

export function emptyResult(seat: SeatId): SeatAgentResult {
  return {
    seat,
    status: "in_progress",
    modelCalls: 0,
    steps: 0,
    sends: 0,
    replies: 0,
    chatSends: 0,
    handled: 0,
    waits: 0,
    recorded: 0,
    confirmed: 0,
    completed: 0,
    waitTimeouts: 0,
  };
}

export interface ActionSummary {
  intakeId: string;
  intentId?: string;
  intentVersion?: number;
  intentContentDigest?: string;
  status: string;
  version: number;
  contentDigest?: string;
}

export function currentAction(
  context: ReturnType<DecisionRuntimeService["getWorkContext"]>,
  seat: SeatId,
  stage: AgentStage,
): ActionSummary | undefined {
  const summary = context.seats.find((item) => item.seat === seat);
  if (!summary) return undefined;
  const bucket = summary[stage] as { records?: Array<Record<string, unknown>> } | undefined;
  const records = bucket?.records ?? [];
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const item = records[i]!;
    if (item.status === "withdrawn") continue;
    return {
      intakeId: String(item.intakeId),
      ...(typeof item.intentId === "string" ? { intentId: item.intentId } : {}),
      status: String(item.status),
      version: Number(item.version ?? 1),
      ...(typeof item.contentDigest === "string" ? { contentDigest: item.contentDigest } : {}),
    };
  }
  return undefined;
}

export function actionComplete(summary: ActionSummary | undefined): boolean {
  return summary?.status === "confirmed" || summary?.status === "frozen";
}
