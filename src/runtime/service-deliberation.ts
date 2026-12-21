import { performance } from "node:perf_hooks";
import type { SeatId } from "../model/types.js";
import { RuntimeError } from "./errors.js";
import type { RunContext } from "./core.js";
import type { Principal } from "./types.js";
import { requireSeatInput } from "./service-briefing.js";
import { DecisionRuntimeQueryService } from "./service-queries.js";
import { currentRoundForHour } from "./intel-state.js";
import {
  communicationContacts as contactsForSeat,
  handleSeatLetter,
  listSeatLetters,
  matchingIncomingLetters,
  readSeatForQuery,
  replyToSeatLetter,
  sendSeatLetter,
  viewLetter,
  type CommunicationHandleInput,
  type CommunicationInboxInput,
  type CommunicationReplyInput,
  type CommunicationSendInput,
  type CommunicationWaitInput,
} from "./communications-seat.js";
import {
  getDecisionMemory as readDecisionMemory,
  updateDecisionMemory as writeDecisionMemory,
  type DecisionMemoryInput,
} from "./memory.js";
import { stageForRound, readStageControl } from "./deliberation.js";
import type { IntakeStage } from "./types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export class DecisionRuntimeDeliberationService extends DecisionRuntimeQueryService {
  communicationContacts(principal: Principal, input: { seat?: SeatId } = {}) {
    const started = performance.now();
    const { campaign, auth } = this.seatContext(principal);
    const seat =
      input.seat !== undefined
        ? (() => {
            const value = requireSeatInput(input.seat);
            auth.require("context.read", { seat: value });
            return value;
          })()
        : auth.dmSeats.size === 1
          ? [...auth.dmSeats][0]!
          : (() => {
              throw new RuntimeError("INVALID_RUNTIME_INPUT", "查询联系人必须指定席位");
            })();
    const result = contactsForSeat({ deps: this.deps, auth, campaign }, seat);
    this.deps.logger?.info("runtime.communication_contacts", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  communicationSend(principal: Principal, input: CommunicationSendInput) {
    return this.roundOp(principal, this.roundFor(input), "communication_send", input, (ctx) =>
      sendSeatLetter(ctx, input, ctx.round),
    );
  }

  sendSeatLetter(principal: Principal, input: CommunicationSendInput) {
    return this.communicationSend(principal, input);
  }

  communicationReply(principal: Principal, input: CommunicationReplyInput) {
    return this.roundOp(principal, this.roundFor(input), "communication_reply", input, (ctx) =>
      replyToSeatLetter(ctx, input, ctx.round),
    );
  }

  communicationHandle(principal: Principal, input: CommunicationHandleInput) {
    return this.roundOp(principal, this.roundFor(input), "communication_handle", input, (ctx) =>
      handleSeatLetter(ctx, input, ctx.round),
    );
  }

  communicationInbox(principal: Principal, input: CommunicationInboxInput = {}) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const seat = readSeatForQuery(auth, input.seat);
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    const result = listSeatLetters(
      { deps: this.deps, auth, campaign },
      round,
      { ...input, seat, includeSent: input.includeSent ?? true },
      seat,
    );
    const counts = {
      received: result.received.length,
      sent: result.sent.length,
      pending: result.pending,
    };
    this.deps.logger?.info("runtime.communication_inbox", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: round?.openingHour ?? officialHour,
      durationMs: performance.now() - started,
      counts,
    });
    return { ...result, counts };
  }

  async communicationWait(principal: Principal, input: CommunicationWaitInput = {}) {
    const startedAt = Date.now();
    const timeoutMs = input.timeoutMs ?? 0;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "等待时长无效");
    }
    const deadlineMs = startedAt + Math.min(timeoutMs, 120_000);
    const initial = this.seatContext(principal);
    const seat = readSeatForQuery(initial.auth, input.seat);
    let polls = 0;
    while (true) {
      polls += 1;
      const { auth, officialHour } = this.seatContext(principal);
      if (!auth.has("context.read", { seat })) {
        throw new RuntimeError("PERMISSION_DENIED", "等待期间席位可见范围已变更", { seat });
      }
      const round = currentRoundForHour(this.store, officialHour, input.openingHour);
      if (!round) {
        return {
          status: "timeout" as const,
          seat,
          letters: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, letters: 0, timeout: 1 },
        };
      }
      const stage = stageForRound(round);
      if (readStageControl(round, stage).paused) {
        return {
          status: "paused" as const,
          seat,
          stage,
          letters: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, letters: 0, paused: 1 },
        };
      }
      const matched = matchingIncomingLetters(round, seat, input);
      if (matched.length > 0) {
        const letters = matched.map(viewLetter);
        this.deps.logger?.info("runtime.communication_wait", {
          operation: "runtime",
          result: "ok",
          campaignId: round.campaignId,
          gameHour: round.openingHour,
          durationMs: Date.now() - startedAt,
          counts: { received: letters.length, polls },
        });
        return {
          status: "received" as const,
          seat,
          stage,
          letters,
          waitedMs: Date.now() - startedAt,
          counts: { polls, letters: letters.length, received: 1 },
        };
      }
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        this.deps.logger?.info("runtime.communication_wait", {
          operation: "runtime",
          result: "ok",
          campaignId: round.campaignId,
          gameHour: round.openingHour,
          durationMs: Date.now() - startedAt,
          counts: { polls, letters: 0 },
        });
        return {
          status: "timeout" as const,
          seat,
          stage,
          letters: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, timeout: 1 },
        };
      }
      await sleep(Math.min(25, remaining));
    }
  }

  communicationWaitStart(principal: Principal, input: CommunicationWaitInput = {}) {
    return this.communicationWait(principal, input);
  }

  getDecisionMemory(principal: Principal, input: { seat?: SeatId } = {}) {
    const started = performance.now();
    const { campaign, auth } = this.seatContext(principal);
    const result = readDecisionMemory(
      { deps: this.deps, auth, campaign } as RunContext,
      input,
    );
    this.deps.logger?.info("runtime.decision_memory_get", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  decisionMemoryGet(principal: Principal, input: { seat?: SeatId } = {}) {
    return this.getDecisionMemory(principal, input);
  }

  updateDecisionMemory(principal: Principal, input: DecisionMemoryInput) {
    return this.campaignOp(
      principal,
      "decision_memory_update",
      input,
      (ctx) => writeDecisionMemory(ctx, input),
      { skipEntityVersion: true },
    );
  }

  decisionMemoryUpdate(principal: Principal, input: DecisionMemoryInput) {
    return this.updateDecisionMemory(principal, input);
  }
}
