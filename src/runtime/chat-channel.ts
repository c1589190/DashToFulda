import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import {
  channelMembers,
  channelTitle,
  requireChatRole,
  resolveChatReadScope,
} from "./chat-access.js";
import { viewChatMessage } from "./chat-send.js";
import { channelOf, clampLimit, cursorFor } from "./chat-read.js";
import type { ChatRunContext } from "./chat-store.js";
import type {
  ChatChannelId,
  ChatChannelSummary,
  ChatHistoryInput,
  ChatMessageRecord,
  ChatRoundFile,
} from "./chat-types.js";

export function buildChatChannelSummaries(
  ctx: Pick<ChatRunContext, "auth" | "campaign">,
  chat: ChatRoundFile | null,
  round: { phase?: string; openingHour: number } | null,
  role: "host" | "dm",
  seat: SeatId | undefined,
  appointmentId?: string,
): ChatChannelSummary[] {
  const writablePhase =
    round?.phase === "recon_intake" || round?.phase === "orders_intake";
  const channels: ChatChannelId[] =
    role === "host" ? ["blue", "red"] : seat ? [seatSide(seat)] : [];
  return channels.map((channelId) => {
    const channel = chat
      ? channelOf(chat, channelId)
      : { nextSequence: 0, messages: [] as ChatMessageRecord[] };
    const cursor =
      chat && seat
        ? cursorFor(chat, channelId, seat, ctx.auth.participant.id, appointmentId)
        : undefined;
    const lastRead = cursor?.lastReadSequence ?? 0;
    const unread = seat
      ? channel.messages.filter(
          (item) => item.sequence > lastRead && item.fromSeat !== seat,
        ).length
      : 0;
    const mentions = seat
      ? channel.messages.filter(
          (item) =>
            item.sequence > lastRead &&
            item.fromSeat !== seat &&
            item.mentions.includes(seat),
        ).length
      : 0;
    const writable = role === "dm" && writablePhase;
    return {
      channelId,
      side: channelId,
      title: channelTitle(channelId),
      members: channelMembers(ctx.auth, channelId),
      latestSequence: channel.nextSequence,
      unread,
      mentions,
      writable,
      readOnly: !writable,
    };
  });
}

export function chatChannelsResult(
  ctx: Pick<ChatRunContext, "auth" | "campaign" | "deps">,
  chat: ChatRoundFile | null,
  round: { phase?: string; openingHour: number; targetHour?: number } | null,
  openingHour: number,
  requestedSeat?: SeatId,
) {
  const role = requireChatRole(ctx.auth);
  let seat: SeatId | undefined;
  let appointmentId: string | undefined;
  if (role === "dm") {
    const scope = resolveChatReadScope(ctx.auth, undefined, requestedSeat);
    seat = scope.seat;
    appointmentId = scope.appointmentId;
  } else if (requestedSeat !== undefined) {
    resolveChatReadScope(ctx.auth, "blue", requestedSeat);
  }
  const channels = buildChatChannelSummaries(
    ctx,
    chat,
    round,
    role,
    seat,
    appointmentId,
  );
  return {
    openingHour,
    phase: round?.phase ?? null,
    stage:
      round?.phase === "recon_intake" || round?.phase === "recon_frozen"
        ? "recon"
        : round
          ? "orders"
          : null,
    role,
    seat,
    ...(appointmentId ? { appointmentId } : {}),
    readOnly: channels.every(channel => channel.readOnly),
    channels,
    counts: {
      channels: channels.length,
      members: channels.reduce(
        (sum, channel) => sum + channel.members.filter((member) => member.reachable).length,
        0,
      ),
      messages: channels.reduce((sum, channel) => sum + channel.latestSequence, 0),
      unread: channels.reduce((sum, channel) => sum + channel.unread, 0),
    },
  };
}

export function chatHistoryResult(
  ctx: Pick<ChatRunContext, "campaign" | "deps">,
  rounds: Array<{ openingHour: number; phase: string | null; chat: ChatRoundFile }>,
  scope: { channelId: ChatChannelId; seat?: SeatId; appointmentId?: string },
  input: ChatHistoryInput,
) {
  const limit = clampLimit(input.limitPerRound, 100);
  const output = rounds
    .map((entry) => {
      const channel = channelOf(entry.chat, scope.channelId);
      const messages = channel.messages.slice(-limit).map((item) =>
        viewChatMessage(ctx, item),
      );
      return {
        openingHour: entry.openingHour,
        phase: entry.phase,
        messages,
        latestSequence: channel.nextSequence,
        counts: { messages: messages.length, total: channel.messages.length },
      };
    })
    .filter((entry) => entry.messages.length > 0 || entry.latestSequence > 0);
  return {
    channelId: scope.channelId,
    ...(scope.seat ? { seat: scope.seat } : {}),
    rounds: output,
    counts: {
      rounds: output.length,
      messages: output.reduce((sum, item) => sum + item.messages.length, 0),
    },
  };
}
