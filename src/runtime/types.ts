import type { SeatId } from "../model/types.js";
import type { Actor } from "../orders/types.js";
import type { CommandTacticPreference } from "./order-tactics.js";

export type RuntimeRole = "host" | "gm" | "ga" | "dm";

export type RuntimePermission =
  | "participants.manage"
  | "delegation.manage"
  | "context.read"
  | "intel.query.seat"
  | "intel.query.any"
  | "inquiry.record"
  | "inquiry.answer"
  | "inquiry.escalate"
  | "action.record"
  | "action.confirm"
  | "action.return"
  | "action.withdraw"
  | "round.control"
  | "round.publish"
  | "report.deliver"
  | "adjudication.assign"
  | "adjudication.write"
  | "trial.run"
  | "trial.sign"
  | "timeline.manage";

export const GA_DELEGABLE_PERMISSIONS: readonly RuntimePermission[] = [
  "context.read",
  "intel.query.seat",
  "inquiry.record",
  "inquiry.answer",
  "inquiry.escalate",
  "action.record",
  "action.withdraw",
  "report.deliver",
];

export const DEFAULT_GA_DELEGATION_PERMISSIONS: readonly RuntimePermission[] = [
  "context.read",
  "intel.query.seat",
  "inquiry.record",
  "inquiry.answer",
  "inquiry.escalate",
  "action.record",
  "action.withdraw",
];

export interface Principal {
  participantId: string;
}

export interface Participant {
  id: string;
  displayName: string;
  kind: "human" | "agent";
  status: "active" | "revoked";
  credentialHash: string;
  credentialIssuedAt: string;
  createdAt: string;
  revokedAt?: string;
}

export interface Appointment {
  appointmentId: string;
  participantId: string;
  role: RuntimeRole;
  seat?: SeatId;
  status: "active" | "revoked";
  assignedAt: string;
  assignedBy: string;
  note?: string;
  revokedAt?: string;
  revokedBy?: string;
  replacedAppointmentId?: string;
  revokeReason?: string;
}

export interface Delegation {
  delegationId: string;
  delegateParticipantId: string;
  grantedBy: string;
  seats: SeatId[];
  permissions: RuntimePermission[];
  taskIds?: string[];
  status: "active" | "revoked";
  createdAt: string;
  note?: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
}

export interface ActorSnapshot {
  participantId: string;
  actorId?: string;
  role: RuntimeRole | "gm";
  seat?: SeatId;
  appointmentId?: string;
  delegationId?: string;
  sourceParticipantId?: string;
}

export interface OperationReceipt<T = unknown> {
  accessScope?: string;
  instanceLine?: string;
  operationId: string;
  method: string;
  actorParticipantId: string;
  campaignId: string;
  openingHour?: number;
  requestDigest: string;
  createdAt: string;
  result: T;
}

export interface DecisionMemoryRecord {
  memoryId: string;
  campaignId: string;
  seat: SeatId;
  participantId: string;
  appointmentId?: string;
  version: number;
  facts: string[];
  decisions: string[];
  commitments: string[];
  openItems: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CampaignWorkFile {
  externalCommand?: boolean;
  hosting?: import('./service-hosting.js').HostingControl;
  schemaVersion: 1;
  campaignId: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  participants: Record<string, Participant>;
  appointments: Appointment[];
  delegations: Delegation[];
  /** 个人工作记忆：仅保存可见事实、决定、承诺和未办事项，不保存完整模型对话。 */
  memories?: DecisionMemoryRecord[];
  /** 当前在任指挥员的战术选择；已确认原令不引用此可变表。 */
  commandTactics?: Record<string, CommandTacticPreference>;
  nextSequence: number;
  receipts: Record<string, OperationReceipt>;
}

export type IntakeStage = "recon" | "orders";

export type IntakeStatus =
  | "draft"
  | "awaiting_confirmation"
  | "confirmed"
  | "returned"
  | "withdrawn"
  | "frozen";

export interface IntakeConfirmation {
  candidateId: string;
  confirmedBy: Actor;
  decision: "confirm";
  confirmedAt: string;
  candidateVersion: number;
  contentDigest: string;
  participantId: string;
  appointmentId: string;
}

export interface IntakeReturn {
  returnedBy: ActorSnapshot;
  returnedAt: string;
  reason?: string;
  version: number;
}

export interface IntakeWithdrawal {
  withdrawnBy: ActorSnapshot;
  withdrawnAt: string;
  reason?: string;
  version: number;
}

export interface IntakeFrozenBinding {
  candidateId: string;
  version: number;
  contentDigest: string;
  frozenDigest?: string;
}

export interface IntakeVersion {
  version: number;
  contentDigest: string;
  candidate: Record<string, unknown>;
  createdAt: string;
  actor: Actor;
  actorSnapshot: ActorSnapshot;
  basedOnVersion?: number;
}

export interface IntakeHistoryEntry {
  at: string;
  event: string;
  version: number;
  participantId: string;
  actor?: ActorSnapshot;
  delegationId?: string;
  note?: string;
}

export interface IntakeRecord {
  intakeId: string;
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  status: IntakeStatus;
  currentVersion: number;
  candidateId: string;
  versions: IntakeVersion[];
  confirmation?: IntakeConfirmation;
  returned?: IntakeReturn;
  withdrawal?: IntakeWithdrawal;
  frozen?: IntakeFrozenBinding;
  preparedByParticipantId: string;
  delegationId?: string;
  activeDmParticipantIds: string[];
  history: IntakeHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}
