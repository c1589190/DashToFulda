import type { SeatId, Side } from "../model/types.js";
import type { FrozenOrders } from "../orders/types.js";
import type { FrozenReconOrders, ReconRefereeInput } from "../reconnaissance/types.js";
import type { GmSignature } from "../simulation/signing.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { R1RulingInput } from "../simulation/r1-types.js";
import type { LastCommitReceipt } from "../storage/types.js";
import type {
  ActorSnapshot,
  IntakeRecord,
  IntakeStage,
  OperationReceipt,
} from "./types.js";
import type { CommandIntentAssessment, CommandInterpretation } from "./command-intent-types.js";

export type RoundPhase =
  | "recon_intake"
  | "recon_frozen"
  | "orders_intake"
  | "orders_frozen"
  | "signed"
  | "published";

export interface ReconRoundConfig {
  rules?: import("../reconnaissance/types.js").ReconRules;
  deadlineHour?: number;
  availableSorties?: Partial<Record<Side, number>>;
}

export interface ReconPublicationRef {
  digest: string;
  requestDigest: string;
  publishedAt: string;
  signerId: string;
  signerParticipantId: string;
  status: "published" | "recovered" | "duplicate";
  taskCount: number;
  deliveryCount: number;
}

export interface InquiryRecord {
  target?: "gm";
  inquiryId: string;
  campaignId: string;
  openingHour: number;
  seat: SeatId;
  side: Side;
  fromParticipantId: string;
  createdBy: ActorSnapshot;
  atHour: number;
  text: string;
  status: "open" | "escalated" | "answered" | "delivered";
  createdAt: string;
  updatedAt: string;
}

export interface ResponseVersion {
  version: number;
  text: string;
  citedReportVersions: string[];
  atHour: number;
  contentDigest: string;
  createdBy: ActorSnapshot;
  createdAt: string;
  note?: string;
}

export interface ResponseRecord {
  responseId: string;
  inquiryId: string;
  seat: SeatId;
  side: Side;
  status: "draft" | "delivered";
  currentVersion: number;
  versions: ResponseVersion[];
  createdAt: string;
  updatedAt: string;
  delivered?: {
    deliveredBy: ActorSnapshot;
    deliveredAt: string;
    deliveredAtHour: number;
    recipientParticipantId: string;
    channel?: string;
  };
}

export interface EscalationRecord {
  escalationId: string;
  inquiryId: string;
  seat: SeatId;
  raisedBy: ActorSnapshot;
  reason?: string;
  status: "open" | "resolved";
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: ActorSnapshot;
}

export interface DisclosureRecord {
  disclosureId: string;
  inquiryId: string;
  responseId: string;
  responseVersion: number;
  seat: SeatId;
  recipientParticipantId: string;
  reportVersionId: string;
  disclosedAt: string;
  gameHour: number;
  channel?: string;
}

export interface AdjudicationTask {
  taskId: string;
  phase?: "recon" | "3A" | "3B" | "3C" | "summary" | "cross";
  theater?: "fulda" | "northag" | "south";
  assignedToParticipantId: string;
  allowedMaterials: string[];
  relatedActionIds: string[];
  dependsOn: string[];
  openQuestions: string[];
  status: "open" | "in_progress" | "completed" | "cancelled";
  version: number;
  createdBy: ActorSnapshot;
  createdAt: string;
  updatedAt: string;
}

export interface AdjudicationDraftVersion {
  version: number;
  frozenOrdersDigest: string;
  actionIds: string[];
  refereeInput?: RefereeInput;
  notes?: string;
  openQuestions?: string[];
  rulings?: R1RulingInput[];
  revisionReason?: string;
  contentDigest: string;
  createdBy: ActorSnapshot;
  createdAt: string;
}

export interface AdjudicationDraft {
  draftId: string;
  taskId?: string;
  status: "draft" | "submitted";
  currentVersion: number;
  frozenOrdersDigest: string;
  actionIds: string[];
  versions: AdjudicationDraftVersion[];
  createdAt: string;
  updatedAt: string;
}

export interface TrialPhaseSummary {
  phase: string;
  shares?: number;
  movements?: number;
  engagements?: number;
  strikes?: number;
  facilityDamages?: number;
  losses?: number;
}

export interface TrialDiffSummary {
  previousTrialId?: string;
  digestChanged: boolean;
  phaseChanges: Array<Record<string, unknown>>;
  unitChanges: Array<Record<string, unknown>>;
  airbaseChanges: Array<Record<string, unknown>>;
  receiptChanges: Array<Record<string, unknown>>;
  resourceChanges: Array<Record<string, unknown>>;
  intelligenceReportDelta: number;
  eventCountDelta: number;
}

export interface TrialRecord {
  draftRevisionDigest?: string;
  trialId: string;
  taskId?: string;
  draftId?: string;
  draftVersion?: number;
  status: "completed" | "failed";
  refereeDigest?: string;
  refereeVersion?: string;
  rulesDigest?: string;
  resultDigest?: string;
  summary?: {
    openingHour: number;
    closingHour: number;
    phases: TrialPhaseSummary[];
    events: number;
    unitCount: number;
    airbaseCount: number;
    receiptCount: number;
    reforger?: {
      events: number;
      arrived: number;
      issued: number;
      destroyed: number;
      alliedDrawn: number;
    };
  };
  diff?: TrialDiffSummary;
  receipts?: Array<{ actionId: string; status: string; reason?: string }>;
  resourceConflicts?: string[];
  errorCode?: string;
  errorPhase?: string;
  missing?: string[];
  createdBy: ActorSnapshot;
  createdAt: string;
}

export interface ReportDeliveryRecord {
  deliveryId: string;
  seat: SeatId;
  side: Side;
  reportId: string;
  recipientParticipantId?: string;
  channel?: string;
  deliveredAt: string;
  gameHour: number;
  recordedBy: ActorSnapshot;
  note?: string;
}

export interface SignedRoundRecord {
  trialId: string;
  digest: string;
  signerParticipantId: string;
  signerId: string;
  signedAt: string;
  signature: GmSignature;
}

export interface PublishedRoundRecord {
  digest: string;
  status: "committed" | "duplicate";
  closingHour: number;
  committedAt: string;
  historyPath?: string;
  statePath?: string;
  receipt: LastCommitReceipt;
  clockAdvanced: boolean;
  diagnostics: Array<{ errorCode: string; event: string }>;
}

export type DeliberationStatus = "in_progress" | "completed" | "timed_out";

export interface DeliberationHistoryEntry {
  at: string;
  event: string;
  actor: ActorSnapshot;
  version: number;
  note?: string;
}

export interface DeliberationRecord {
  deliberationId: string;
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  appointmentId: string;
  participantId: string;
  status: DeliberationStatus;
  controller: "seat" | "host";
  version: number;
  memo?: string;
  completionKind?: "deliberated" | "implicit_submission" | "host_takeover";
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  timedOutAt?: string;
  takeover?: { by: ActorSnapshot; at: string; reason?: string };
  history: DeliberationHistoryEntry[];
}

export interface DeliberationStageControl {
  paused: boolean;
  pausedAt?: string;
  pausedBy?: ActorSnapshot;
  reason?: string;
  pausedMs?: number;
}

export interface DeliberationControlState {
  recon?: DeliberationStageControl;
  orders?: DeliberationStageControl;
}

export type LetterKind = "letter" | "todo";
export type LetterStatus = "pending" | "handled";

export interface SeatLetterRecord {
  letterId: string;
  sequence: number;
  campaignId: string;
  openingHour: number;
  stage?: IntakeStage;
  threadId: string;
  fromSeat: SeatId;
  fromParticipantId: string;
  fromAppointmentId?: string;
  toSeat: SeatId;
  toParticipantId?: string;
  replyTo?: string;
  kind: LetterKind;
  text: string;
  requiresReply: boolean;
  status: LetterStatus;
  version: number;
  createdAt: string;
  deliveredAt: string;
  handledAt?: string;
  handledBy?: ActorSnapshot;
  repliedByLetterId?: string;
  history: Array<{
    at: string;
    event: string;
    actor: ActorSnapshot;
    version: number;
  }>;
}

export interface RoundWorkFile {
  jointReviews?: Partial<Record<'recon'|'orders',string>>;
  supplements?: Array<{id:string;seat:SeatId;intentId:string;digest:string;trialId?:string;requestedBy:string;
    status:'pending'|'keep_frozen';decidedBy?:string;basis?:string}>;
  interactiveDice?: import('./dice-session.js').DiceSession;
  review?: import('./review.js').RoundReview;
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  targetHour: number;
  phase: RoundPhase;
  version: number;
  createdAt: string;
  updatedAt: string;
  reconConfig: ReconRoundConfig;
  intake: Record<string, IntakeRecord>;
  /** 可选：旧存档缺省时按无命令意图处理。 */
  commandInterpretations?: Record<string, CommandInterpretation>;
  /** 可选：按回合保存的语义审核意见；旧存档缺省为空。 */
  commandAssessments?: Record<string, CommandIntentAssessment>;
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  reconPublication?: ReconPublicationRef;
  frozenOrders?: FrozenOrders;
  gmMail?: import('./service-mail.js').GmMessage[];
  mailReviews?: import('./service-mail.js').MailReview[];
  inquiries: InquiryRecord[];
  responses: ResponseRecord[];
  escalations: EscalationRecord[];
  disclosures: DisclosureRecord[];
  tasks: AdjudicationTask[];
  drafts: AdjudicationDraft[];
  trials: TrialRecord[];
  signed?: SignedRoundRecord;
  published?: PublishedRoundRecord;
  reportDeliveries: ReportDeliveryRecord[];
  deliberations: DeliberationRecord[];
  deliberationControl: DeliberationControlState;
  letters: SeatLetterRecord[];
  nextSequence: number;
  receipts: Record<string, OperationReceipt>;
}

export interface TrialResultFile {
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  trialId: string;
  frozenOrdersDigest: string;
  refereeInput: RefereeInput;
  result: TrialResult;
}

export interface ActivitySeatStatus {
  seat: SeatId;
  stage: IntakeStage;
  status: DeliberationStatus | "pending";
  recordStatus: DeliberationStatus | "not_started";
  appointmentId?: string;
  participantId?: string;
  participantDisplayName?: string;
  participantKind?: "human" | "agent";
  memo?: string;
  completionKind?: DeliberationRecord["completionKind"];
  completedAt?: string;
  timedOutAt?: string;
  controller?: "seat" | "host";
  version: number;
  incomplete: boolean;
  pendingLetters: number;
  updatedAt?: string;
  side?: Side;
  sameSide?: boolean;
}

export interface ActivityStatusResult {
  campaignId: string;
  officialHour: number;
  openingHour: number;
  targetHour: number;
  phase: RoundPhase | null;
  stage: IntakeStage;
  active: boolean;
  status: "paused" | "completed" | "in_progress";
  control: {
    paused: boolean;
    pausedAt?: string;
    reason?: string;
    pausedMs: number;
  };
  seats: ActivitySeatStatus[];
  self?: Record<string, unknown>;
  counts: {
    seats: number;
    completed: number;
    timedOut: number;
    inProgress: number;
    pending: number;
    pendingLetters: number;
  };
}

export interface WorkContextSeatSummary {
  seat: SeatId;
  recon: Record<string, unknown>;
  orders: Record<string, unknown>;
  confirmed: number;
  awaiting: number;
  returned: number;
  missing: boolean;
}

export interface WorkContextTodo {
  kind: string;
  id: string;
  seat?: SeatId;
  status: string;
  version?: number;
  summary: string;
  assignedToParticipantId?: string;
}

export interface WorkContext {
  campaignId: string;
  officialHour: number;
  viewer: {
    participantId: string;
    displayName: string;
    roles: string[];
    seats: SeatId[];
  };
  round: {
    openingHour: number;
    targetHour: number;
    phase: RoundPhase;
    reconPublication?: ReconPublicationRef;
    signedTrialId?: string;
    published?: {
      digest: string;
      closingHour: number;
      status: string;
    };
  } | null;
  counts: Record<string, number>;
  seats: WorkContextSeatSummary[];
  todos: WorkContextTodo[];
  inquiries?: Array<Record<string, unknown>>;
  responses?: Array<Record<string, unknown>>;
  escalations?: Array<Record<string, unknown>>;
  disclosures?: Array<Record<string, unknown>>;
  tasks?: Array<Record<string, unknown>>;
  drafts?: Array<Record<string, unknown>>;
  trials?: Array<Record<string, unknown>>;
  reportDeliveries?: Array<Record<string, unknown>>;
  deliberation?: Record<string, unknown>;
  communications?: Record<string, unknown>;
  review?: Record<string, unknown>;
}
