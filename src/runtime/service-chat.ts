import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import { RuntimeError } from "./errors.js";
import { currentRoundForHour } from "./intel-state.js";
import { readStageControl, stageForRound } from "./deliberation.js";
import { DecisionRuntimeDeliberationService } from "./service-deliberation.js";
import { buildSeatChatContext } from "./chat-context.js";
import {
  chatWaitMatches,
  markChatRead,
  queryChatMessages,
} from "./chat-read.js";
import { chatChannelsResult, chatHistoryResult } from "./chat-channel.js";
import { sendChatMessage } from "./chat-send.js";
import { resolveChatReadScope } from "./chat-access.js";
import {
  executeChatOp,
  listChatHours,
  readChatRound,
} from "./chat-store.js";
import type { SeatId } from "../model/types.js";
import type {
  ChatChannelsInput,
  ChatHistoryInput,
  ChatMarkReadInput,
  ChatReadInput,
  ChatSendInput,
  ChatWaitInput,
} from "./chat-types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export class DecisionRuntimeChatService extends DecisionRuntimeDeliberationService {
  getSeatChatContext(
    principal: Principal,
    input: { seat?: SeatId; openingHour?: number; stage?: "recon" | "orders" } = {},
  ) {
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const scope = resolveChatReadScope(auth, undefined, input.seat);
    if (!scope.seat) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位上下文需要指定席位");
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    const hour = round?.openingHour ?? input.openingHour ?? officialHour;
    const chat = readChatRound(this.store, campaign.campaignId, hour, this.deps.now());
    return buildSeatChatContext(
      { campaign, auth, deps: this.deps },
      chat,
      round,
      hour,
      {
        seat: scope.seat,
        channelId: scope.channelId,
        ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
      },
      input.stage,
    );
  }

  chatChannels(principal: Principal, input: ChatChannelsInput = {}) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    const hour = round?.openingHour ?? input.openingHour ?? officialHour;
    const chat = readChatRound(this.store, campaign.campaignId, hour, this.deps.now());
    const result = chatChannelsResult(
      { auth, campaign, deps: this.deps },
      chat,
      round,
      hour,
      input.seat,
    );
    this.deps.logger?.info("runtime.chat_channels", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: hour,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  getChatChannels(principal: Principal, input: ChatChannelsInput = {}) {
    return this.chatChannels(principal, input);
  }

  chatRead(principal: Principal, input: ChatReadInput = {}) {
    const started = performance.now();
    const { campaign, auth, officialHour } = this.seatContext(principal);
    const scope = resolveChatReadScope(auth, input.channelId, input.seat);
    const round = currentRoundForHour(this.store, officialHour, input.openingHour);
    const hour = round?.openingHour ?? input.openingHour ?? officialHour;
    const chat = readChatRound(this.store, campaign.campaignId, hour, this.deps.now());
    const result = queryChatMessages(
      { campaign },
      chat,
      scope.channelId,
      {
        ...(scope.seat ? { seat: scope.seat } : {}),
        ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
        participantId: auth.participant.id,
      },
      input,
    );
    const output = { role: scope.role, ...(scope.seat ? { seat: scope.seat } : {}), ...result };
    this.deps.logger?.info("runtime.chat_read", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: hour,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return output;
  }

  chatSend(principal: Principal, input: ChatSendInput) {
    return executeChatOp(
      this.deps,
      principal,
      this.roundFor({ openingHour: input.openingHour }),
      "chat_send",
      input,
      (ctx) => sendChatMessage(ctx, input),
    );
  }

  sendChatMessage(principal: Principal, input: ChatSendInput) {
    return this.chatSend(principal, input);
  }

  chatMarkRead(principal: Principal, input: ChatMarkReadInput) {
    return executeChatOp(
      this.deps,
      principal,
      this.roundFor({ openingHour: input.openingHour }),
      "chat_mark_read",
      input,
      (ctx) => markChatRead(ctx, input),
    );
  }

  markChatRead(principal: Principal, input: ChatMarkReadInput) {
    return this.chatMarkRead(principal, input);
  }

  async chatWait(principal: Principal, input: ChatWaitInput = {}) {
    const startedAt = Date.now();
    const timeoutMs = input.timeoutMs ?? 0;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "等待时长无效");
    }
    if (
      input.afterSequence !== undefined &&
      (!Number.isSafeInteger(input.afterSequence) || input.afterSequence < 0)
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "afterSequence 无效");
    }
    const deadlineMs = startedAt + Math.min(timeoutMs, 120_000);
    let polls = 0;
    let channelId: string | undefined;
    while (true) {
      polls += 1;
      const { campaign, auth, officialHour } = this.seatContext(principal);
      const scope = resolveChatReadScope(auth, input.channelId, input.seat);
      channelId = scope.channelId;
      const round = currentRoundForHour(this.store, officialHour, input.openingHour);
      if (!round) {
        return {
          status: "timeout" as const,
          channelId,
          ...(scope.seat ? { seat: scope.seat } : {}),
          messages: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, messages: 0, timeout: 1 },
        };
      }
      const stage = stageForRound(round);
      if (round.phase !== `${stage}_intake`) {
        return {
          status: "read_only" as const,
          channelId,
          ...(scope.seat ? { seat: scope.seat } : {}),
          stage,
          phase: round.phase,
          messages: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, messages: 0, readOnly: 1 },
        };
      }
      if (readStageControl(round, stage).paused) {
        return {
          status: "paused" as const,
          channelId,
          ...(scope.seat ? { seat: scope.seat } : {}),
          stage,
          messages: [],
          waitedMs: Date.now() - startedAt,
          counts: { polls, messages: 0, paused: 1 },
        };
      }
      const chat = readChatRound(this.store, campaign.campaignId, round.openingHour, this.deps.now());
      const matched = chatWaitMatches(
        { campaign },
        chat,
        scope.channelId,
        {
          ...(scope.seat ? { seat: scope.seat } : {}),
          ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
          participantId: auth.participant.id,
        },
        input,
      );
      if (matched.messages.length > 0) {
        this.deps.logger?.info("runtime.chat_wait", {
          operation: "runtime",
          result: "ok",
          campaignId: campaign.campaignId,
          gameHour: round.openingHour,
          durationMs: Date.now() - startedAt,
          counts: { messages: matched.messages.length, polls },
        });
        return {
          status: "received" as const,
          channelId,
          ...(scope.seat ? { seat: scope.seat } : {}),
          stage,
          messages: matched.messages,
          latestSequence: matched.latestSequence,
          waitedMs: Date.now() - startedAt,
          counts: { polls, messages: matched.messages.length, received: 1 },
        };
      }
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        this.deps.logger?.info("runtime.chat_wait", {
          operation: "runtime",
          result: "ok",
          campaignId: campaign.campaignId,
          gameHour: round.openingHour,
          durationMs: Date.now() - startedAt,
          counts: { polls, messages: 0, timeout: 1 },
        });
        return {
          status: "timeout" as const,
          channelId,
          ...(scope.seat ? { seat: scope.seat } : {}),
          stage,
          messages: [],
          latestSequence: matched.latestSequence,
          waitedMs: Date.now() - startedAt,
          counts: { polls, timeout: 1 },
        };
      }
      await sleep(Math.min(25, remaining));
    }
  }

  chatHistory(principal: Principal, input: ChatHistoryInput = {}) {
    const started = performance.now();
    const { campaign, auth } = this.seatContext(principal);
    const scope = resolveChatReadScope(auth, input.channelId, input.seat);
    const hours = listChatHours(this.store).filter(hour => input.openingHour === undefined || hour === input.openingHour);
    const rounds = hours.map((hour) => ({
      openingHour: hour,
      phase: this.store.readRound(hour)?.phase ?? null,
      chat: readChatRound(this.store, campaign.campaignId, hour, this.deps.now()),
    }));
    const result = chatHistoryResult(
      { campaign, deps: this.deps },
      rounds,
      {
        channelId: scope.channelId,
        ...(scope.seat ? { seat: scope.seat } : {}),
        ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
      },
      input,
    );
    this.deps.logger?.info("runtime.chat_history", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return { role: scope.role, ...(scope.seat ? { seat: scope.seat } : {}), ...result };
  }
}
