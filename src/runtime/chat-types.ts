import type { SeatId, Side } from "../model/types.js";
import type { OperationReceipt, IntakeStage } from "./types.js";
import type { RoundPhase } from "./work-types.js";

export type ChatChannelId = Side;

export interface ChatMessageRecord {
  messageId: string;
  channelId: ChatChannelId;
  sequence: number;
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  phase: RoundPhase;
  fromSeat: SeatId;
  fromParticipantId: string;
  fromAppointmentId?: string;
  text: string;
  mentions: SeatId[];
  replyTo?: string;
  createdAt: string;
}

export interface ChatMessageView extends ChatMessageRecord {
  fromDisplayName?: string;
  fromKind?: "human" | "agent";
  replyToFromSeat?: SeatId;
}

export interface ChatReadCursorRecord {
  channelId: ChatChannelId;
  seat: SeatId;
  participantId: string;
  appointmentId?: string;
  lastReadSequence: number;
  updatedAt: string;
}

export interface ChatChannelState {
  channelId: ChatChannelId;
  nextSequence: number;
  messages: ChatMessageRecord[];
}

export interface ChatRoundFile {
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  channels: Record<string, ChatChannelState>;
  cursors: ChatReadCursorRecord[];
  receipts: Record<string, OperationReceipt>;
  updatedAt: string;
}

export interface ChatChannelMember {
  seat: SeatId;
  side: Side;
  region: string;
  appointmentId?: string;
  participantId?: string;
  displayName?: string;
  kind?: "human" | "agent";
  appointmentKind?: "human" | "agent";
  reachable: boolean;
  activeDmParticipantIds: string[];
}

export interface ChatChannelSummary {
  channelId: ChatChannelId;
  side: Side;
  title: string;
  members: ChatChannelMember[];
  latestSequence: number;
  unread: number;
  mentions: number;
  writable: boolean;
  readOnly: boolean;
}

export interface ChatSendInput {
  operationId: string;
  openingHour?: number;
  stage?: IntakeStage;
  seat?: SeatId;
  channelId?: ChatChannelId;
  text: string;
  mentions?: SeatId[];
  replyTo?: string;
}

export interface ChatReadInput {
  openingHour?: number;
  seat?: SeatId;
  channelId?: ChatChannelId;
  afterSequence?: number;
  limit?: number;
  unreadOnly?: boolean;
}

export interface ChatWaitInput {
  openingHour?: number;
  seat?: SeatId;
  channelId?: ChatChannelId;
  afterSequence?: number;
  mentionOnly?: boolean;
  timeoutMs?: number;
}

export interface ChatMarkReadInput {
  operationId: string;
  openingHour?: number;
  seat?: SeatId;
  channelId?: ChatChannelId;
  lastReadSequence: number;
}

export interface ChatHistoryInput {
  openingHour?: number;
  seat?: SeatId;
  channelId?: ChatChannelId;
  limitPerRound?: number;
}

export interface ChatChannelsInput {
  openingHour?: number;
  seat?: SeatId;
}

export interface ChatContextView {
  channelId: ChatChannelId;
  openingHour: number;
  stage: IntakeStage;
  members: Array<{ seat: SeatId; displayName?: string; kind?: string; reachable: boolean }>;
  recent: ChatMessageView[];
  unreadCount: number;
  mentioned: boolean;
  latestSequence: number;
  lastReadSequence: number;
  readThrough: number;
  truncated: boolean;
}
