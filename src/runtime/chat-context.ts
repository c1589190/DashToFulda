import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import type { RunContext } from "./core.js";
import type { AuthContext } from "./auth.js";
import type { CampaignWorkFile, IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import { RuntimeError } from "./errors.js";
import { stageForRound } from "./deliberation.js";
import { channelMembers, findChatCursor } from "./chat-access.js";
import { viewChatMessage } from "./chat-send.js";
import type { ChatContextView, ChatRoundFile } from "./chat-types.js";

export function buildSeatChatContext(
  ctx: Pick<RunContext, "campaign" | "deps"> & { auth: AuthContext },
  chat: ChatRoundFile,
  round: RoundWorkFile | null,
  openingHour: number,
  scope: { seat: SeatId; channelId: "red" | "blue"; appointmentId?: string },
  requestedStage?: IntakeStage,
): ChatContextView {
  const { campaign, auth, deps } = ctx;
  const { seat, channelId, appointmentId } = scope;
  const channel = chat.channels[channelId] ?? { channelId, nextSequence: 0, messages: [] };
  const cursor = findChatCursor(
    chat,
    channelId,
    seat,
    auth.participant.id,
    appointmentId,
  );
  const lastReadSequence = cursor?.lastReadSequence ?? 0;
  const targetById = new Map(channel.messages.map((item) => [item.messageId, item]));
  const unread = channel.messages.filter(
    (item) => item.sequence > lastReadSequence && item.fromSeat !== seat,
  );
  const directed = unread.filter(
    (item) =>
      item.mentions.includes(seat) ||
      (item.replyTo ? targetById.get(item.replyTo)?.fromSeat === seat : false),
  );
  // 先按序投递点名和引用，再用剩余空间补最近的普通消息。
  const recent: ChatContextView['recent'] = [];
  let bytes = 2;
  let truncated = false;
  let readThrough = channel.nextSequence;
  function append(item: (typeof channel.messages)[number]): boolean {
    if (recent.length >= 20) return false;
    const view = viewChatMessage(ctx, item);
    const target = item.replyTo && targetById.get(item.replyTo);
    if (target) view.replyToFromSeat = target.fromSeat;
    const size = () => Buffer.byteLength(JSON.stringify(view), 'utf8') + 1;
    if (bytes + size() > 8000) {
      if (recent.length) return false;
      // 单条长消息也必须留下可引用的编号和正文预览。
      truncated = true;
      while (bytes + size() > 8000 && view.text.length > 1) {
        view.text = view.text.slice(0, Math.floor(view.text.length / 2));
      }
      view.text += '…';
    }
    bytes += size();
    recent.push(view);
    return true;
  }
  for (const item of directed) {
    if (!append(item)) {
      readThrough = item.sequence - 1;
      break;
    }
  }
  for (const item of channel.messages.slice(-20).reverse()) {
    if (item.sequence > readThrough || recent.some(view => view.sequence === item.sequence)) continue;
    if (!append(item)) break;
  }
  recent.sort((a, b) => a.sequence - b.sequence);
  const stage = round ? stageForRound(round, requestedStage) : (requestedStage ?? "recon");
  return {
    channelId,
    openingHour,
    stage,
    members: channelMembers(auth, channelId).map((member) => ({
      seat: member.seat,
      ...(member.displayName ? { displayName: member.displayName } : {}),
      ...(member.kind ? { kind: member.kind } : {}),
      reachable: member.reachable,
    })),
    recent,
    unreadCount: unread.length,
    mentioned: directed.length > 0,
    readThrough,
    latestSequence: channel.nextSequence,
    lastReadSequence,
    truncated: truncated || recent.length < channel.messages.length,
  };
}
