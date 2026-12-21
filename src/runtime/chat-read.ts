import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { RuntimeError } from "./errors.js";
import { findChatCursor, resolveChatWriteScope } from "./chat-access.js";
import { viewChatMessage } from "./chat-send.js";
import type { ChatRunContext } from "./chat-store.js";
import type {
  ChatChannelId,
  ChatMessageRecord,
  ChatMessageView,
  ChatReadInput,
  ChatReadCursorRecord,
  ChatRoundFile,
} from "./chat-types.js";

export function clampLimit(value: unknown, fallback = 50): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(200, Math.trunc(value)));
}

export function channelOf(chat: ChatRoundFile, channelId: ChatChannelId) {
  return (
    chat.channels[channelId] ?? {
      channelId,
      nextSequence: 0,
      messages: [] as ChatMessageRecord[],
    }
  );
}

export function cursorFor(
  chat: ChatRoundFile,
  channelId: ChatChannelId,
  seat: SeatId | undefined,
  participantId: string,
  appointmentId?: string,
): ChatReadCursorRecord | undefined {
  if (!seat) return undefined;
  return findChatCursor(chat, channelId, seat, participantId, appointmentId);
}

export function queryChatMessages(
  ctx: Pick<ChatRunContext, "campaign">,
  chat: ChatRoundFile,
  channelId: ChatChannelId,
  scope: { seat?: SeatId; appointmentId?: string; participantId: string },
  input: ChatReadInput,
) {
  const channel = channelOf(chat, channelId);
  const cursor = cursorFor(chat, channelId, scope.seat, scope.participantId, scope.appointmentId);
  const lastReadSequence = cursor?.lastReadSequence ?? 0;
  const afterSequence =
    input.afterSequence !== undefined && input.afterSequence !== null
      ? Number(input.afterSequence)
      : undefined;
  if (afterSequence !== undefined && (!Number.isSafeInteger(afterSequence) || afterSequence < 0)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "afterSequence 无效");
  }
  const limit = clampLimit(input.limit);
  const all = channel.messages;
  let selected = all;
  if (afterSequence !== undefined) {
    selected = all.filter((item) => item.sequence > afterSequence);
  }
  if (input.unreadOnly) {
    selected = selected.filter(item => item.sequence > lastReadSequence && item.fromSeat !== scope.seat);
  }
  const hasMore = selected.length > limit;
  const sliced =
    afterSequence !== undefined || input.unreadOnly
      ? selected.slice(0, limit)
      : selected.slice(-limit);
  const messages = sliced.map((item) => {
    const view = viewChatMessage(ctx as ChatRunContext, item);
    if (item.replyTo) {
      const target = all.find((candidate) => candidate.messageId === item.replyTo);
      if (target) view.replyToFromSeat = target.fromSeat;
    }
    return view;
  });
  const unread = scope.seat
    ? all.filter(
        (item) => item.sequence > lastReadSequence && item.fromSeat !== scope.seat,
      ).length
    : 0;
  const mentions = scope.seat
    ? all.filter(
        (item) =>
          item.sequence > lastReadSequence &&
          item.fromSeat !== scope.seat &&
          item.mentions.includes(scope.seat!),
      ).length
    : 0;
  const latestSequence = channel.nextSequence;
  return {
    channelId,
    openingHour: chat.openingHour,
    messages,
    latestSequence,
    lastReadSequence,
    unread,
    mentions,
    hasMore,
    counts: {
      messages: messages.length,
      total: all.length,
      unread,
      mentions,
      latestSequence,
    },
  };
}

export function markChatRead(ctx: ChatRunContext, input: {
  openingHour?: number;
  seat?: SeatId;
  channelId?: ChatChannelId;
  lastReadSequence: number;
}) {
  if (!Number.isSafeInteger(input.lastReadSequence) || input.lastReadSequence < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "lastReadSequence 无效");
  }
  const scope = resolveChatWriteScope(ctx.auth, input.channelId, input.seat);
  if (ctx.round.phase !== "recon_intake" && ctx.round.phase !== "orders_intake") {
    throw new RuntimeError("CHAT_READ_ONLY", "当前阶段群聊只读", { phase: ctx.round.phase });
  }
  const channel = ctx.chat.channels[scope.channelId];
  const latest = channel?.nextSequence ?? 0;
  if (input.lastReadSequence > latest) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "读取进度超过当前频道最新序号", {
      latestSequence: latest,
    });
  }
  const existing = findChatCursor(
    ctx.chat,
    scope.channelId,
    scope.seat,
    ctx.auth.participant.id,
    scope.appointmentId,
  );
  const changed = !existing || input.lastReadSequence > existing.lastReadSequence;
  const now = ctx.deps.now();
  if (!existing) {
    ctx.chat.cursors.push({
      channelId: scope.channelId,
      seat: scope.seat,
      participantId: ctx.auth.participant.id,
      ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
      lastReadSequence: input.lastReadSequence,
      updatedAt: now,
    });
  } else if (input.lastReadSequence > existing.lastReadSequence) {
    existing.lastReadSequence = input.lastReadSequence;
    existing.updatedAt = now;
  }
  const cursor = findChatCursor(
    ctx.chat,
    scope.channelId,
    scope.seat,
    ctx.auth.participant.id,
    scope.appointmentId,
  );
  return {
    channelId: scope.channelId,
    seat: scope.seat,
    ...(scope.appointmentId ? { appointmentId: scope.appointmentId } : {}),
    lastReadSequence: cursor?.lastReadSequence ?? input.lastReadSequence,
    latestSequence: latest,
    updatedAt: cursor?.updatedAt ?? now,
    counts: {
      updated: Number(changed),
      lastReadSequence: cursor?.lastReadSequence ?? input.lastReadSequence,
    },
  };
}


export function chatWaitMatches(
  ctx: Pick<ChatRunContext, "campaign">,
  chat: ChatRoundFile,
  channelId: ChatChannelId,
  scope: { seat?: SeatId; appointmentId?: string; participantId: string },
  input: { afterSequence?: number; mentionOnly?: boolean },
): { messages: ChatMessageView[]; latestSequence: number; cursor: number } {
  const channel = channelOf(chat, channelId);
  const cursor = cursorFor(chat, channelId, scope.seat, scope.participantId, scope.appointmentId);
  const after = input.afterSequence ?? cursor?.lastReadSequence ?? 0;
  const base = channel.messages.filter(
    (item) =>
      item.sequence > after && (!scope.seat || item.fromSeat !== scope.seat),
  );
  const filtered = input.mentionOnly
    ? base.filter((item) => {
        if (scope.seat && item.mentions.includes(scope.seat)) return true;
        if (!item.replyTo) return false;
        const target = channel.messages.find((candidate) => candidate.messageId === item.replyTo);
        return Boolean(target && scope.seat && target.fromSeat === scope.seat);
      })
    : base;
  return {
    messages: filtered.map((item) => {
      const view = viewChatMessage(ctx as ChatRunContext, item);
      if (item.replyTo) {
        const target = channel.messages.find((candidate) => candidate.messageId === item.replyTo);
        if (target) view.replyToFromSeat = target.fromSeat;
      }
      return view;
    }),
    latestSequence: channel.nextSequence,
    cursor: after,
  };
}
