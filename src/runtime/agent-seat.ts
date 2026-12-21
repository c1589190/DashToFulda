import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { Principal } from "./types.js";
import type { DecisionRuntimeService } from "./service.js";
import { toRuntimeError } from "./errors.js";
import type { SeatAgentConfig } from "./agent-config.js";
import type { AgentStage, SeatModelContext } from "./agent-model.js";
import {
  actionComplete,
  currentAction,
  emptyResult,
  type ExecutorCounters,
  type SeatAgentResult,
  type Semaphore,
} from "./agent-executor-types.js";
import { stoppedSeat } from "./agent-seat-guard.js";
import { applySeatReply } from "./agent-seat-actions.js";

export interface RunAgentSeatOptions {
  service: DecisionRuntimeService;
  config: SeatAgentConfig;
  model: import("./agent-model.js").SeatModel;
  stage: AgentStage;
  openingHour?: number;
  semaphore: Semaphore;
  maxCallsPerSeat: number;
  maxTotalCalls: number;
  maxSteps: number;
  waitTimeoutMs: number;
  maxWaitTimeoutMs: number;
  counters: ExecutorCounters;
  logger?: Logger;
  previous?: SeatAgentResult;
  chatWake?: boolean;
}

function identify(service: DecisionRuntimeService, config: SeatAgentConfig): {
  principal?: Principal;
  detail?: ReturnType<DecisionRuntimeService["authenticateDetail"]>;
  result?: SeatAgentResult;
} {
  let detail: ReturnType<DecisionRuntimeService["authenticateDetail"]>;
  try {
    detail = service.authenticateDetail(config.token);
  } catch (error) {
    const runtime = toRuntimeError(error);
    return {
      result: { ...emptyResult(config.seat), status: "unavailable", errorCode: runtime.code },
    };
  }
  const auth = detail.auth;
  if (!auth.dmSeats.has(config.seat) || (auth.participant.kind === "agent" &&
      config.participantId && config.participantId !== auth.participant.id)) {
    return {
      result: { ...emptyResult(config.seat), status: "unavailable", errorCode: "PERMISSION_DENIED" },
    };
  }
  const appointment = auth.appointmentFor("dm", config.seat);
  if (!appointment) {
    return {
      result: { ...emptyResult(config.seat), status: "unavailable", errorCode: "NO_ACTIVE_APPOINTMENT" },
    };
  }
  if (auth.participant.kind === "human") {
    return {
      result: {
        ...emptyResult(config.seat),
        participantId: auth.participant.id,
        appointmentId: appointment.appointmentId,
        status: "human_controlled",
      },
    };
  }
  return { principal: detail.principal, detail };
}

export async function runAgentSeat(options: RunAgentSeatOptions): Promise<SeatAgentResult> {
  const {
    service,
    config,
    model,
    stage,
    openingHour,
    semaphore,
    maxCallsPerSeat,
    maxTotalCalls,
    maxSteps,
    waitTimeoutMs,
    maxWaitTimeoutMs,
    counters,
    logger,
    previous,
  } = options;
  const result: SeatAgentResult = previous ? { ...previous } : emptyResult(config.seat);
  if (result.status === "completed") result.status = "in_progress";
  let chatWake = options.chatWake === true;
  const initial = identify(service, config);
  if (initial.result) return { ...result, ...initial.result };
  let principal = initial.principal!;
  result.participantId = initial.detail!.auth.participant.id;
  result.appointmentId = initial.detail!.auth.appointmentFor("dm", config.seat)?.appointmentId;
  let step = result.steps;
  let statusHour = openingHour;
  while (step < maxSteps) {
    step += 1;
    result.steps = step;
    const identified = identify(service, config);
    if (identified.result) return { ...result, ...identified.result, modelCalls: result.modelCalls };
    principal = identified.principal!;
    result.appointmentId = identified.detail!.auth.appointmentFor("dm", config.seat)?.appointmentId;
    const status = service.getActivityStatus(principal, {
      ...(statusHour !== undefined ? { openingHour: statusHour } : {}),
      stage,
      seat: config.seat,
    });
    statusHour = status.openingHour;
    if (!status.active) {
      result.status = "inactive";
      return result;
    }
    if (status.control.paused) {
      result.status = "paused";
      return result;
    }
    const seatInfo = status.seats.find((item) => item.seat === config.seat);
    if (!seatInfo) {
      result.status = "unavailable";
      result.errorCode = "PERMISSION_DENIED";
      return result;
    }
    if (seatInfo.recordStatus === "timed_out") {
      result.status = "timed_out";
      return result;
    }
    if (seatInfo.controller === "host") {
      result.status = "human_takeover";
      return result;
    }
    const actualOpening = status.openingHour;
    const briefing = service.getSeatBriefing(principal, {
      seat: config.seat,
      stage,
      openingHour: actualOpening,
    });
    const inbox = service.communicationInbox(principal, {
      openingHour: actualOpening,
      seat: config.seat,
      status: "all",
    });
    const memory = service.getDecisionMemory(principal, { seat: config.seat });
    const chat = service.getSeatChatContext(principal, {
      seat: config.seat,
      stage,
      openingHour: actualOpening,
    });
    result.chatLatestSequence = chat.latestSequence;
    const context = service.getWorkContext(principal, { openingHour: actualOpening });
    const pendingLetters = inbox.received.filter((item) => item.status === "pending");
    const action = currentAction(context, config.seat, stage);
    const needsAction = !actionComplete(action);
    const needsDeliberation = seatInfo.recordStatus !== "completed";
    if (!needsAction && !needsDeliberation && pendingLetters.length === 0 && !chatWake) {
      result.status = "completed";
      return result;
    }
    if (result.modelCalls >= maxCallsPerSeat || counters.totalCalls >= maxTotalCalls) {
      counters.budgetExhausted = true;
      result.status = "budget_exhausted";
      return result;
    }
    const modelContext: SeatModelContext = {
      seat: config.seat,
      participantId: result.participantId!,
      ...(result.appointmentId ? { appointmentId: result.appointmentId } : {}),
      stage,
      campaignId: briefing.campaignId,
      openingHour: actualOpening,
      step,
      mode: needsDeliberation ? "deliberate" : "decide",
      budgetRemaining: maxCallsPerSeat - result.modelCalls,
      briefing: {
        ...briefing,
        ...(stage === "orders" && briefing.reconnaissance.published
          ? { reconReceipt: service.getReconReceipt(principal, { openingHour: actualOpening, seat: config.seat }) }
          : {}),
        ...(action ? { currentAction: { ...action, candidate: service.actionGet(principal, {
          openingHour: actualOpening, intakeId: action.intakeId,
        }).currentCandidate } } : {}),
      },
      activity: status as unknown as Record<string, unknown>,
      inbox: inbox.received as unknown as SeatModelContext["inbox"],
      sent: inbox.sent as unknown as SeatModelContext["sent"],
      chat,
      memory: {
        facts: [...memory.facts],
        decisions: [...memory.decisions],
        commitments: [...memory.commitments],
        openItems: [...memory.openItems],
      },
      ...(config.model ? { modelName: config.model } : {}),
    };
    const modelStarted = performance.now();
    let reply: import("./agent-model.js").SeatModelReply;
    try {
      const adapter = config.modelAdapter ?? model;
      const check = () => stoppedSeat(service, config, stage, actualOpening, result.appointmentId);
      const generated = await semaphore.run(async () => {
        if (counters.totalCalls >= maxTotalCalls) {
          counters.budgetExhausted = true;
          result.status = "budget_exhausted";
          return undefined;
        }
        const stopped = check();
        if (stopped) {
          result.status = stopped;
          return undefined;
        }
        counters.totalCalls += 1;
        result.modelCalls += 1;
        return await adapter.generate(modelContext);
      });
      if (!generated) return result;
      const stopped = check();
      if (stopped) return { ...result, status: stopped };
      reply = generated;
    } catch (error) {
      const runtime = toRuntimeError(error, "AGENT_MODEL_FAILED");
      logger?.warn("agent.model.failed", {
        operation: "runtime",
        result: "failed",
        campaignId: briefing.campaignId,
        gameHour: actualOpening,
        phase: stage,
        durationMs: performance.now() - modelStarted,
        errorCode: runtime.code,
        counts: { seatIndex: result.modelCalls },
      });
      result.status = "error";
      result.errorCode = runtime.code;
      return result;
    }
    logger?.info("agent.model.completed", {
      operation: "runtime",
      result: "ok",
      campaignId: briefing.campaignId,
      gameHour: actualOpening,
      phase: stage,
      durationMs: performance.now() - modelStarted,
      counts: { modelCalls: result.modelCalls, pending: pendingLetters.length },
    });
    chatWake = false;
    let outcome: Awaited<ReturnType<typeof applySeatReply>>;
    try {
      outcome = await applySeatReply({
        service,
        principal,
        config,
        stage,
        ...(openingHour !== undefined ? { openingHour } : {}),
        actualOpening,
        campaignId: briefing.campaignId,
        ...(result.appointmentId ? { appointmentId: result.appointmentId } : {}),
        recordStatus: seatInfo.recordStatus,
        ...(action ? { reviewedAction: action } : {}),
        memory: {
          facts: [...memory.facts],
          decisions: [...memory.decisions],
          commitments: [...memory.commitments],
          openItems: [...memory.openItems],
        },
        reply: needsDeliberation ? { ...reply, submit: false } : reply,
        result,
      });
    } catch (error) {
      const runtime = toRuntimeError(error);
      result.status = "error";
      result.errorCode = runtime.code;
      return result;
    }
    if (outcome.terminalStatus) {
      result.status = outcome.terminalStatus;
      return result;
    }
    if (chat.readThrough > chat.lastReadSequence) {
      try {
        service.chatMarkRead(principal, {
          operationId: `agent-chat-read:${briefing.campaignId}:H${actualOpening}:${stage}:${config.seat.replace(":", "-")}:${result.appointmentId ?? "seat"}:${chat.readThrough}`,
          openingHour: actualOpening,
          seat: config.seat,
          channelId: chat.channelId,
          lastReadSequence: chat.readThrough,
        });
      } catch (error) {
        const code = toRuntimeError(error).code;
        if (code !== "CHAT_READ_ONLY" && code !== "OPERATION_CONFLICT") throw error;
      }
    }
    let progress = outcome.progress;
    if (reply.wait) {
      counters.waits += 1;
      counters.waitsReleased += 1;
      result.waits += 1;
      const requested = reply.wait.timeoutMs ?? waitTimeoutMs;
      const waited = await service.communicationWait(principal, {
        openingHour: actualOpening,
        seat: config.seat,
        ...(reply.wait.replyTo ? { replyTo: reply.wait.replyTo } : {}),
        ...(reply.wait.afterSequence !== undefined
          ? { afterSequence: reply.wait.afterSequence }
          : {}),
        timeoutMs: Math.min(requested, maxWaitTimeoutMs),
      });
      if (waited.status === "paused") {
        result.status = "paused";
        return result;
      }
      if (waited.status === "received") {
        progress = true;
      } else {
        result.waitTimeouts += 1;
        result.status = "wait_timeout";
        progress = true;
      }
    }
    if (!progress) {
      result.status =
        !needsAction && !needsDeliberation && pendingLetters.length === 0
          ? "completed"
          : "in_progress";
      return result;
    }
    if (result.status === "wait_timeout") return result;
    // 在同批其他席位完成本次交流后，再读取收件箱作决定。
    if (needsDeliberation && reply.complete !== false) {
      result.status = "in_progress";
      return result;
    }
  }
  const finalContext = service.getWorkContext(principal, { openingHour: statusHour });
  result.status = actionComplete(currentAction(finalContext, config.seat, stage)) ? "completed" : "in_progress";
  return result;
}
