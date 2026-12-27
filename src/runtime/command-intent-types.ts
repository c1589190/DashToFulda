import type { GeoPoint, SeatId, Side } from "../model/types.js";
import type { ActorSnapshot, IntakeStage, RuntimeRole } from "./types.js";

export type CommandIntentSource =
  | "gm_agent"
  | "ga"
  | "dm_agent"
  | "dm"
  | "gm"
  | "host"
  | "unknown";

export type CommandIntentInputKind = "natural" | "structured" | "combined";
export type CommandIntentStoredInputKind = CommandIntentInputKind | "legacy";
export type CommandIntentCandidateSource =
  | "submitted"
  | "translated"
  | "manual_revision"
  | "legacy";

export interface CommandIntentDecisionSource {
  source: CommandIntentSource;
  verified: boolean;
  participantId?: string;
}

export type CommandIntentStatus =
  | "needs_clarification"
  | "awaiting_confirmation"
  | "confirmed"
  | "returned"
  | "withdrawn"
  | "frozen";

export interface CommandIntentQuestion {
  text: string;
  code?: string;
  blocking?: boolean;
}

export interface CommandIntentTranslationMeta {
  status: "ok" | "failed" | "skipped";
  model?: string;
  durationMs?: number;
  errorCode?: string;
  modelRequests?: number;
  toolCalls?: number;
  toolResultBytes?: number;
  totalTokens?: number;
  fallbackToJson?: boolean;
}

export interface CommandIntentSubmitter {
  participantId: string;
  participantKind: "human" | "agent";
  role: RuntimeRole;
  seat?: SeatId;
  delegationId?: string;
  source: CommandIntentSource;
  recordedAt: string;
  snapshot: ActorSnapshot;
}

export interface CommandInterpretationVersion {
  version: number;
  inputKind: CommandIntentStoredInputKind;
  /** 玩家原话；纯结构化直交时为 null。 */
  originalText: string | null;
  /** 原始提交候选（未补齐/未改写）；迁移前旧记录缺少证据时为 null。 */
  inputCandidate: Record<string, unknown> | null;
  /** 经程序校验补齐或保留供纠错的候选。 */
  candidate: Record<string, unknown> | null;
  candidateSource: CommandIntentCandidateSource;
  decisionSource: CommandIntentDecisionSource;
  openQuestions: CommandIntentQuestion[];
  contentDigest: string;
  status: CommandIntentStatus;
  source: CommandIntentSource;
  submittedBy: CommandIntentSubmitter;
  delegationId?: string;
  intakeId?: string;
  intakeVersion?: number;
  intakeContentDigest?: string;
  validationErrorCode?: string;
  translation?: CommandIntentTranslationMeta;
  createdAt: string;
  basedOnVersion?: number;
}

export interface CommandIntentConfirmation {
  assessmentId?: string;
  intentVersion: number;
  contentDigest: string;
  confirmedBy: { id: string; role: "dm"; seat: SeatId };
  confirmedAt: string;
  participantId: string;
  appointmentId: string;
  intakeId?: string;
  intakeVersion?: number;
  intakeContentDigest?: string;
}

export interface CommandIntentReturn {
  returnedBy: ActorSnapshot;
  returnedAt: string;
  reason?: string;
  version: number;
}

export interface CommandIntentHistoryEntry {
  at: string;
  event: string;
  version: number;
  participantId: string;
  actor?: ActorSnapshot;
  note?: string;
}

export interface CommandInterpretation {
  intentId: string;
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  status: CommandIntentStatus;
  currentVersion: number;
  inputKind: CommandIntentStoredInputKind;
  originalText: string | null;
  inputCandidate: Record<string, unknown> | null;
  candidate: Record<string, unknown> | null;
  candidateSource: CommandIntentCandidateSource;
  decisionSource: CommandIntentDecisionSource;
  openQuestions: CommandIntentQuestion[];
  contentDigest: string;
  source: CommandIntentSource;
  submittedBy: CommandIntentSubmitter;
  delegationId?: string;
  versions: CommandInterpretationVersion[];
  confirmation?: CommandIntentConfirmation;
  returned?: CommandIntentReturn;
  intakeId?: string;
  intakeVersion?: number;
  intakeContentDigest?: string;
  history: CommandIntentHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type CommandPreviewStatus =
  | "ready"
  | "pending_ruling"
  | "needs_clarification"
  | "invalid";

export interface CommandIntentFinding {
  code: string;
  category: string;
  message: string;
  actionId?: string;
  basis?: string;
  severity?: "info" | "warning" | "critical";
}

export interface CommandIntentAssessment {
  externalAppointment?: string;
  externalReadGrants?: {context:string;intel:string};
  assessmentId: string;
  intentId: string;
  version: number;
  contentDigest: string;
  status: "completed" | "failed";
  findings: CommandIntentFinding[];
  suggestedCandidate?: Record<string, unknown> | null;
  createdAt: string;
  reviewer: {
    participantId: string;
    role: string;
    seat?: SeatId;
    source: CommandIntentSource;
    delegationId?: string;
  };
  errorCode?: string;
  model?: string;
  counts?: Record<string, number | boolean>;
}

export type CommandPreviewLevel = "intent" | "projected" | "joint";

export interface CommandPreviewUnitPosition {
  unitId: string;
  name?: string;
  side: Side;
  before: GeoPoint;
  after: GeoPoint;
  moved: boolean;
  distanceKm: number;
  route: GeoPoint[];
  status: "projected" | "pending_ruling";
  level?: CommandPreviewLevel;
  target?: GeoPoint | null;
  plannedRoute?: GeoPoint[];
  remainingKm?: number | null;
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
  missing?: string[];
}

export interface CommandPreviewAirTask {
  shareId: string;
  baseId: string;
  baseName?: string;
  baseLocation?: GeoPoint | null;
  theater: string;
  mission: string;
  sorties: number;
  side: Side;
  status: "projected" | "pending_ruling";
  effectiveSorties?: number;
  intentId?: string;
  intentVersion?: number;
  actionId?: string;
  missing?: string[];
}

export interface CommandPreviewContactArea {
  id: string;
  redUnitId: string;
  blueUnitId: string;
  site: GeoPoint;
  distanceKm: number;
  thresholdKm: number;
  sameCorridor: boolean;
  atHour: number;
  status: "candidate";
}

export interface CommandPreviewWarning {
  code: string;
  message: string;
  unitId?: string;
  shareId?: string;
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
  blocking: boolean;
}

export interface CommandPreviewError {
  code: string;
  message: string;
  unitId?: string;
  shareId?: string;
  actionId?: string;
  intentId?: string;
  intentVersion?: number;
}

export interface CommandPreviewConflict {
  code: string;
  message: string;
  members: Array<{
    intentId: string;
    intentVersion: number;
    seat: SeatId;
    actionId?: string;
  }>;
  intentIds: string[];
  unitId?: string;
  shareId?: string;
  resource?: string;
  seats?: SeatId[];
  available?: number;
  required?: number;
}

export interface CommandPreviewDiff {
  unitPositionChanges: CommandPreviewUnitPosition[];
  airTasks: CommandPreviewAirTask[];
  contactAreas: CommandPreviewContactArea[];
  warnings: CommandPreviewWarning[];
  errors: CommandPreviewError[];
  changed: boolean;
  counts: {
    unitPositions: number;
    unitMoves: number;
    airTasks: number;
    contactAreas: number;
    warnings: number;
    errors: number;
  };
}

export interface CommandPreviewResult {
  previewId: string;
  mode: "unpublished_preview";
  label: string;
  previewOnly: true;
  published: false;
  intentId: string;
  intentVersion: number;
  contentDigest: string;
  perspective?: string;
  seat: SeatId;
  stage: IntakeStage;
  officialHour: number;
  targetHour: number;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest?: string;
  level?: CommandPreviewLevel;
  status: CommandPreviewStatus;
  unitPositions: CommandPreviewUnitPosition[];
  airTasks: CommandPreviewAirTask[];
  contactAreas: CommandPreviewContactArea[];
  warnings: CommandPreviewWarning[];
  errors: CommandPreviewError[];
  conflicts?: CommandPreviewConflict[];
  missing?: string[];
  openQuestions: CommandIntentQuestion[];
  diff: CommandPreviewDiff;
  summary: string;
  counts: {
    units: number;
    unitMoves: number;
    airTasks: number;
    contactAreas: number;
    warnings: number;
    errors: number;
    openQuestions: number;
    officialStateChanged: 0;
  };
}

export interface CommandPreviewMember {
  intentId: string;
  intentVersion: number;
  contentDigest: string;
  seat: SeatId;
  stage: IntakeStage;
  status: CommandIntentStatus;
  actionIds: string[];
}

export interface CommandPreviewExcluded {
  intentId: string;
  version?: number;
  seat: SeatId;
  stage: IntakeStage;
  status?: CommandIntentStatus;
  reason: string;
}

export interface CommandPreviewGroupResult {
  previewId: string;
  mode: "unpublished_preview";
  label: string;
  previewOnly: true;
  published: false;
  level: "joint";
  scope: "seat" | "side" | "campaign";
  side?: Side;
  seat?: SeatId;
  stage: IntakeStage;
  openingHour: number;
  officialHour: number;
  targetHour: number;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest?: string;
  perspective?: string;
  selectionDigest: string;
  status: CommandPreviewStatus;
  members: CommandPreviewMember[];
  excluded: CommandPreviewExcluded[];
  unitPositions: CommandPreviewUnitPosition[];
  airTasks: CommandPreviewAirTask[];
  contactAreas: CommandPreviewContactArea[];
  warnings: CommandPreviewWarning[];
  errors: CommandPreviewError[];
  conflicts: CommandPreviewConflict[];
  missing: string[];
  openQuestions: CommandIntentQuestion[];
  diff: CommandPreviewDiff;
  summary: string;
  counts: {
    units: number;
    unitMoves: number;
    airTasks: number;
    contactAreas: number;
    warnings: number;
    errors: number;
    conflicts: number;
    members: number;
    excluded: number;
    openQuestions: number;
    officialStateChanged: 0;
  };
}
