import type { SeatId } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import { RuntimeError } from "./errors.js";
import { stageForRound } from "./deliberation.js";
import { resolveChatWriteScope, senderLabel } from "./chat-access.js";
import type { ChatRunContext } from "./chat-store.js";
import type { ChatChannelId, ChatChannelState, ChatMessageRecord, ChatMessageView, ChatSendInput } from "./chat-types.js";

const MAX_CHAT_TEXT = 20_000;

function parseMentionIds(text: string): string[] {
  return [...text.matchAll(/@((?:red|blue):[a-z]+)/g)].map((match) => match[1]!);
}

function ensureWritablePhase(ctx: ChatRunContext): void {
  if (ctx.round.phase !== "recon_intake" && ctx.round.phase !== "orders_intake") {
    throw new RuntimeError("CHAT_READ_ONLY", "当前阶段群聊只读", { phase: ctx.round.phase });
  }
}

function normalizeMentions(
  ctx: ChatRunContext,
  ownSeat: SeatId,
  input: ChatSendInput,
): SeatId[] {
  if (input.mentions !== undefined && !Array.isArray(input.mentions)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "mentions 必须是席位数组");
  }
  const raw = [...(input.mentions ?? []), ...parseMentionIds(input.text)].map((value) => {
    if (typeof value !== "string" || !isSeatId(value)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "群聊 @ 席位无效");
    }
    return value;
  });
  const mentions: SeatId[] = [];
  for (const seat of raw) {
    if (seatSide(seat) !== seatSide(ownSeat)) {
      throw new RuntimeError("CROSS_SIDE_COMMUNICATION_DENIED", "不能 @ 敌对阵营席位", {
        fromSeat: ownSeat,
        toSeat: seat,
      });
    }
    if (!ctx.auth.roster.includes(seat)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "被 @ 的席位不在当前剧本", { seat });
    }
    if (!mentions.includes(seat)) mentions.push(seat);
  }
  const order = new Map(ctx.auth.roster.map((seat, index) => [seat, index]));
  return mentions.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

function channelState(ctx: ChatRunContext, channelId: ChatChannelId): ChatChannelState {
  let channel = ctx.chat.channels[channelId];
  if (!channel) {
    channel = { channelId, nextSequence: 0, messages: [] };
    ctx.chat.channels[channelId] = channel;
  }
  return channel;
}

export function viewChatMessage(ctx: Pick<ChatRunContext, "campaign">, record: ChatMessageRecord): ChatMessageView {
  const sender = senderLabel(ctx, record.fromParticipantId);
  return { ...structuredClone(record), ...sender };
}

export function sendChatMessage(ctx: ChatRunContext, input: ChatSendInput) {
  const { seat: fromSeat, channelId, appointmentId } = resolveChatWriteScope(
    ctx.auth,
    input.channelId,
    input.seat,
  );
  ensureWritablePhase(ctx);
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "群消息正文不能为空");
  }
  if (input.text.length > MAX_CHAT_TEXT) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "群消息正文过长");
  }
  const stage = stageForRound(ctx.round, input.stage);
  if (ctx.round.phase !== `${stage}_intake`) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "阶段与当前回合不一致");
  }
  const mentions = normalizeMentions(ctx, fromSeat, input);
  const channel = channelState(ctx, channelId);
  if (input.replyTo !== undefined) {
    if (typeof input.replyTo !== "string" || !input.replyTo.trim()) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "引用消息编号无效");
    }
    const target = channel.messages.find((item) => item.messageId === input.replyTo);
    if (!target) throw new RuntimeError("UNKNOWN_CHAT_MESSAGE", "引用的群消息不存在");
  }
  const now = ctx.deps.now();
  const sequence = channel.nextSequence + 1;
  channel.nextSequence = sequence;
  const message: ChatMessageRecord = {
    messageId: `chat-H${ctx.round.openingHour}-${channelId}-${sequence}`,
    channelId,
    sequence,
    campaignId: ctx.campaign.campaignId,
    openingHour: ctx.round.openingHour,
    stage,
    phase: ctx.round.phase,
    fromSeat,
    fromParticipantId: ctx.auth.participant.id,
    ...(appointmentId ? { fromAppointmentId: appointmentId } : {}),
    text: input.text,
    mentions,
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    createdAt: now,
  };
  channel.messages.push(message);
  return {
    ...viewChatMessage(ctx, message),
    counts: {
      messages: channel.messages.length,
      sent: 1,
      mentions: mentions.length,
      replies: input.replyTo ? 1 : 0,
    },
  };
}
