import type { SeatId, Side } from "../model/types.js";
import { isSeatId, seatRegion, seatSide } from "../model/types.js";
import type { AuthContext } from "./auth.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { ChatChannelId, ChatChannelMember, ChatReadCursorRecord } from "./chat-types.js";
import type { CampaignWorkFile } from "./types.js";

export function isChatChannelId(value: unknown): value is ChatChannelId {
  return value === "red" || value === "blue";
}

export function requireChatChannel(value: unknown): ChatChannelId {
  if (!isChatChannelId(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "频道无效");
  }
  return value;
}

export function requireChatSeatInput(value: unknown): SeatId {
  if (typeof value !== "string" || !isSeatId(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  }
  return value;
}

export function chatRole(auth: AuthContext): "host" | "dm" | "denied" {
  if (auth.host) return "host";
  if (auth.roles.has("gm") || auth.roles.has("ga")) return "denied";
  if (auth.dmSeats.size > 0) return "dm";
  return "denied";
}

export function requireChatRole(auth: AuthContext): "host" | "dm" {
  const role = chatRole(auth);
  if (role === "denied") {
    if (auth.roles.has("gm")) {
      throw new RuntimeError("PERMISSION_DENIED", "裁判与独审员无权访问群聊");
    }
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权访问群聊");
  }
  return role;
}

export function resolveDmChatSeat(auth: AuthContext, requested?: SeatId): {
  seat: SeatId;
  appointmentId?: string;
} {
  if (!auth.dmSeats.size) {
    throw new RuntimeError("PERMISSION_DENIED", "只有本席 DM 可以操作群聊");
  }
  if (requested !== undefined) {
    const seat = requireChatSeatInput(requested);
    if (!auth.dmSeats.has(seat)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权代表该席位访问群聊", { seat });
    }
    return { seat, appointmentId: auth.appointmentFor("dm", seat)?.appointmentId };
  }
  const seats = [...auth.dmSeats];
  if (seats.length !== 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时必须明确指定席位");
  }
  const seat = seats[0]!;
  return { seat, appointmentId: auth.appointmentFor("dm", seat)?.appointmentId };
}

export function resolveChatReadScope(
  auth: AuthContext,
  requestedChannel?: ChatChannelId,
  requestedSeat?: SeatId,
): {
  role: "host" | "dm";
  channelId: ChatChannelId;
  seat?: SeatId;
  appointmentId?: string;
} {
  const role = requireChatRole(auth);
  if (role === "host") {
    if (requestedSeat !== undefined) {
      requireChatSeatInput(requestedSeat);
    }
    if (requestedChannel === undefined) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "主持人读取群聊必须指定频道");
    }
    const channelId = requireChatChannel(requestedChannel);
    return { role, channelId };
  }
  const { seat, appointmentId } = resolveDmChatSeat(auth, requestedSeat);
  const ownSide = seatSide(seat);
  const channelId = requestedChannel ?? ownSide;
  if (!isChatChannelId(channelId)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "频道无效");
  }
  if (channelId !== ownSide) {
    throw new RuntimeError("CROSS_SIDE_COMMUNICATION_DENIED", "敌对阵营频道默认隔离", {
      seat,
      channelId,
    });
  }
  return { role, channelId, seat, appointmentId };
}

export function resolveChatWriteScope(
  auth: AuthContext,
  requestedChannel?: ChatChannelId,
  requestedSeat?: SeatId,
): {
  seat: SeatId;
  channelId: ChatChannelId;
  appointmentId?: string;
} {
  if (auth.host) {
    throw new RuntimeError("PERMISSION_DENIED", "主持人只能只读旁观群聊");
  }
  requireChatRole(auth);
  const { seat, appointmentId } = resolveDmChatSeat(auth, requestedSeat);
  const ownSide = seatSide(seat);
  const channelId = requestedChannel ?? ownSide;
  if (!isChatChannelId(channelId)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "频道无效");
  }
  if (channelId !== ownSide) {
    throw new RuntimeError("CROSS_SIDE_COMMUNICATION_DENIED", "敌对阵营频道默认隔离", {
      seat,
      channelId,
    });
  }
  return { seat, channelId, appointmentId };
}

export function channelTitle(channelId: ChatChannelId): string {
  return channelId === "blue" ? "蓝方联合指挥群" : "红方联合指挥群";
}

export function channelMembers(
  auth: AuthContext,
  channelId: ChatChannelId,
): ChatChannelMember[] {
  const campaign: CampaignWorkFile = auth.campaign;
  return auth.roster
    .filter((seat) => seatSide(seat) === channelId)
    .map((seat) => {
      const appointment = campaign.appointments.find(
        (item) =>
          item.role === "dm" &&
          item.seat === seat &&
          item.status === "active" &&
          campaign.participants[item.participantId]?.status === "active",
      );
      const participant = appointment
        ? campaign.participants[appointment.participantId]
        : undefined;
      const active = auth.activeDmParticipantIds(seat);
      return {
        seat,
        side: channelId,
        region: seatRegion(seat),
        ...(appointment ? { appointmentId: appointment.appointmentId } : {}),
        ...(participant ? { participantId: participant.id, displayName: participant.displayName, kind: participant.kind } : {}),
        ...(participant ? { appointmentKind: participant.kind } : {}),
        reachable: active.length > 0,
        activeDmParticipantIds: active,
      };
    });
}

export function findChatCursor(
  chat: { cursors: ChatReadCursorRecord[] },
  channelId: ChatChannelId,
  seat: SeatId,
  participantId: string,
  appointmentId?: string,
): ChatReadCursorRecord | undefined {
  for (let i = chat.cursors.length - 1; i >= 0; i -= 1) {
    const cursor = chat.cursors[i]!;
    if (
      cursor.channelId === channelId &&
      cursor.seat === seat &&
      cursor.participantId === participantId &&
      cursor.appointmentId === appointmentId
    ) {
      return cursor;
    }
  }
  return undefined;
}

export function senderLabel(ctx: { campaign: CampaignWorkFile }, participantId: string): {
  displayName?: string;
  kind?: "human" | "agent";
} {
  const participant = ctx.campaign.participants[participantId];
  return {
    ...(participant ? { displayName: participant.displayName, kind: participant.kind } : {}),
  };
}
