import type { CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/index.js";
import type { FrozenReconOrders, ReconRefereeInput } from "../reconnaissance/index.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";

export type TimelineNodeKind = "opening" | "round" | "correction";

export interface CorrectionOperator {
  participantId: string;
  role: "host";
  appointmentId?: string;
}

export type ReadinessCorrectionTarget =
  { kind: "deployment.organization" | "deployment.accessOverride"; deploymentId: string };

export type CorrectionTarget =
  | ReadinessCorrectionTarget
  | { kind: "deployment.combatPower"; deploymentId: string }
  | { kind: "unit.morale"; unitId: string }
  | { kind: "unit.position"; unitId: string }
  | { kind: "unit.personnel"; unitId: string }
  | { kind: "unit.equipment"; unitId: string; model: string }
  | { kind: "unit.losses"; unitId: string }
  | { kind: "airbase.status"; airbaseId: string }
  | { kind: "intel.report.status"; reportId: string; side: "red" | "blue" };

export interface CorrectionChange {
  target: CorrectionTarget;
  expectedValue: unknown;
  newValue: unknown;
}

export interface CorrectionRecord {
  correctionId: string;
  changes: CorrectionChange[];
  reason: string;
  operator: CorrectionOperator;
  registeredAt: string;
  effectiveHour: number;
}

export interface CorrectionIssue {
  index?: number;
  target?: CorrectionTarget;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface TimelineNodeRecord {
  schemaVersion: 1;
  campaignId: string;
  nodeId: string;
  parentId: string | null;
  hour: number;
  kind: TimelineNodeKind;
  label?: string;
  /** 相对存档根目录的状态快照；legacy 内存映射使用 opening.json 或 history:<path>。 */
  stateRef: string;
  stateDigest: string;
  historyRef?: string;
  sourceRoundId?: string;
  sourceHistoryDigest?: string;
  sourceTrialId?: string;
  sourceOrdersDigest?: string;
  reconRef?: string;
  correction?: CorrectionRecord;
  replayId?: string;
  replayStepIndex?: number;
  createdAt: string;
  createdBy: string;
}

export interface TimelineBranchRecord {
  schemaVersion: 1;
  campaignId: string;
  branchId: string;
  name?: string;
  forkNodeId: string;
  headNodeId: string;
  revision: number;
  /** 相对存档根目录；正式旧线为 ""。 */
  workspaceDir: string;
  isRoot?: boolean;
  sourceBranchId?: string;
  sourceHeadNodeId?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  supersededAt?: string;
  supersededByNodeId?: string;
}

export interface TimelineMeta {
  schemaVersion: 1;
  format: "timeline-v1";
  campaignId: string;
  createdAt: string;
  createdBy: string;
  sourceFormat: "legacy-v1";
  legacyBackupPath?: string;
  upgradeOperationId?: string;
}

export interface TimelineReceipt<T = unknown> {
  operationId: string;
  method: string;
  actorParticipantId: string;
  campaignId: string;
  requestDigest: string;
  createdAt: string;
  result: T;
}

export interface BranchSummary {
  branchId: string;
  name?: string;
  forkNodeId: string;
  headNodeId: string;
  headHour: number;
  headKind: TimelineNodeKind;
  headStateDigest: string;
  revision: number;
  isFormal: boolean;
  workspaceVersion: string;
  activeReplayId?: string;
  createdAt: string;
  updatedAt: string;
  supersededAt?: string;
  supersededByNodeId?: string;
}

export interface NodeSummary {
  campaignId: string;
  nodeId: string;
  parentId: string | null;
  hour: number;
  kind: TimelineNodeKind;
  label: string;
  stateDigest: string;
  isFormalHead: boolean;
  isFormalLineage: boolean;
  branchIds: string[];
  historyDigest?: string;
  sourceRoundId?: string;
  sourceHistoryDigest?: string;
  sourceTrialId?: string;
  sourceOrdersDigest?: string;
  reconDigest?: string;
  correction?: CorrectionRecord;
  replayId?: string;
  replayStepIndex?: number;
  orderTextPresent?: boolean;
  createdAt: string;
  createdBy: string;
  availableActions: string[];
}

export interface ListNodesInput {
  campaignId?: string;
  branchId?: string;
  kind?: TimelineNodeKind;
  cursor?: string;
  limit?: number;
}

export interface ListNodesResult {
  campaignId: string;
  storageFormat: "legacy-v1" | "timeline-v1";
  upgradeRequired: boolean;
  formal: {
    branchId: string;
    headNodeId: string;
    hour: number;
    revision: number;
  };
  branches: BranchSummary[];
  nodes: NodeSummary[];
  page: {
    limit: number;
    nextCursor?: string;
    hasMore: boolean;
    total: number;
  };
  counts: {
    branches: number;
    nodes: number;
    formalBranches: number;
  };
}

export interface GetNodeInput {
  nodeId: string;
  includeState?: boolean;
  includeR2Review?: boolean;
}

export interface GetNodeResult {
  node: NodeSummary;
  branches: BranchSummary[];
  state?: CampaignState;
  history?: {
    trialId: string;
    openingHour: number;
    closingHour: number;
    ordersDigest: string;
    refereeDigest: string;
    reconDigest?: string;
    rulesVersion?: string;
    rulesDigest?: string;
    eventCount: number;
    reportIds: string[];
    r2Review?: import("../simulation/r2-ground-phase.js").R2TrialSummary;
  };
  counts: {
    branches: number;
    correctionChanges: number;
  };
}

export interface ForkInput {
  operationId: string;
  campaignId?: string;
  sourceNodeId?: string;
  sourceBranchId?: string;
  branchId?: string;
  name?: string;
  expectedVersion?: number;
  expectedHeadNodeId?: string;
}

export interface ForkResult {
  branch: BranchSummary;
  sourceNode: NodeSummary;
  counts: {
    branches: number;
    nodes: number;
  };
}

export interface PreviewCorrectionInput {
  campaignId?: string;
  branchId?: string;
  sourceNodeId?: string;
  expectedVersion?: number;
  expectedHeadNodeId?: string;
  changes: CorrectionChange[];
  reason: string;
  effectiveHour?: number;
}

export interface CorrectionPreviewResult {
  valid: boolean;
  issues: CorrectionIssue[];
  campaignId: string;
  branchId: string;
  branchVersion: number;
  sourceNodeId: string;
  sourceStateDigest: string;
  effectiveHour: number;
  previewDigest: string;
  changes: Array<{
    index: number;
    target: CorrectionTarget;
    before: unknown;
    after: unknown;
  }>;
  diff: ComparePreview;
  counts: {
    changes: number;
    issues: number;
    changedItems: number;
  };
}

export interface ApplyCorrectionInput extends PreviewCorrectionInput {
  operationId: string;
  previewDigest?: string;
}

export interface ApplyCorrectionResult {
  branchId: string;
  branchVersion: number;
  node: NodeSummary;
  correction: CorrectionRecord;
  diff: ComparePreview;
  counts: {
    changes: number;
    changedItems: number;
    branchVersion: number;
  };
}

export interface ComparePreview {
  summary: CompareSummary;
  items: CompareItem[];
}

export type CompareCategory = "unit" | "ledger" | "facility" | "event" | "report" | "state";

export interface CompareSource {
  nodeId: string;
  kind: TimelineNodeKind;
  historyDigest?: string;
  trialId?: string;
  correctionId?: string;
  reason?: string;
  operator?: string;
}

export interface CompareItem {
  id: string;
  category: CompareCategory;
  objectType: string;
  objectId: string;
  field?: string;
  change: "added" | "removed" | "changed";
  before?: unknown;
  after?: unknown;
  sources: CompareSource[];
  basis: "opening" | "round" | "correction" | "mixed" | "missing";
  missingBasis: boolean;
  missingBasisReasons: string[];
  affectedReports?: string[];
  locator: {
    category: CompareCategory;
    objectType: string;
    objectId: string;
    field?: string;
  };
}

export interface CompareSummary {
  unitsChanged: number;
  ledgersChanged: number;
  facilitiesChanged: number;
  eventsChanged: number;
  reportsAffected: number;
  totalItems: number;
  missingBasis: number;
}

export interface CompareInput {
  campaignId?: string;
  fromNodeId: string;
  toNodeId: string;
  category?: CompareCategory;
  objectType?: string;
  objectId?: string;
  field?: string;
  cursor?: string;
  limit?: number;
}

export interface CompareResult {
  campaignId: string;
  from: {
    nodeId: string;
    hour: number;
    kind: TimelineNodeKind;
    stateDigest: string;
  };
  to: {
    nodeId: string;
    hour: number;
    kind: TimelineNodeKind;
    stateDigest: string;
  };
  comparisonDigest: string;
  summary: CompareSummary;
  items: CompareItem[];
  page: {
    limit: number;
    nextCursor?: string;
    hasMore: boolean;
    total: number;
  };
  counts: CompareSummary;
}

export type RulePath = "traditional" | "R1" | "R2";

export interface ReplayPlanGap {
  code: string;
  message: string;
  blocking: boolean;
  missing?: string[];
  details?: Record<string, unknown>;
}

export interface ReplayOrderItem {
  seat: string;
  candidateId: string;
  kind: string;
  confirmedBy: unknown;
  orderDigest?: string;
  textPresent: boolean;
  actionIds: string[];
}

export interface ReplayReconPlan {
  required: boolean;
  sourceReconDigest?: string;
  hasFrozenReconInput: boolean;
  hasReconRefereeInput: boolean;
}

export interface ReplayStepPlan {
  stepIndex: number;
  sourceNodeId: string;
  sourceHistoryDigest: string;
  sourceTrialId?: string;
  openingHour: number;
  closingHour: number;
  sourceOrdersDigest: string;
  orderItems: ReplayOrderItem[];
  rulePath: RulePath;
  rulesVersion?: string;
  rulesDigest?: string;
  recon: ReplayReconPlan;
  gaps: ReplayPlanGap[];
}

export interface ReplayStepRecord extends ReplayStepPlan {
  status: "pending" | "awaiting_signature" | "committed" | "blocked";
  r2Selection?: import("../simulation/r2-campaign-replay.js").R2ReplaySelection;
  r2DecisionStamps?: import("../simulation/r2-campaign-replay.js").R2SelectionStamp[];
  boundOrdersDigest?: string;
  branchReconDigest?: string;
  trialId?: string;
  trialResultDigest?: string;
  signatureDigest?: string;
  signerParticipantId?: string;
  nodeId?: string;
  historyPath?: string;
  statePath?: string;
  stateDigest?: string;
  committedAt?: string;
  lastErrorCode?: string;
}

export interface ReplayPendingItem {
  kind:
    | "needs_ruling"
    | "trial_failed"
    | "condition_changed"
    | "recon_failed"
    | "recon_input_missing"
    | "source_orders_invalid"
    | "rules_unavailable"
    | "signature_required"
    | "plan_gap";
  stepIndex: number;
  code?: string;
  message: string;
  phase?: string;
  missing?: string[];
  details?: Record<string, unknown>;
  allowedActions: string[];
  trialId?: string;
  resultDigest?: string;
}

export interface ReplayManualResolution {
  stepIndex: number;
  at: string;
  by: string;
  action: string;
  note?: string;
  code?: string;
}

export interface ReplayRecord {
  schemaVersion: 1;
  replayId: string;
  campaignId: string;
  targetBranchId: string;
  sourceBranchId: string;
  targetNodeId: string;
  sourceHeadNodeId: string;
  startNodeId: string;
  status: "running" | "paused" | "completed" | "cancelled" | "failed";
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  steps: ReplayStepRecord[];
  pendingItems: ReplayPendingItem[];
  sourceCorrections: Array<{
    nodeId: string;
    hour: number;
    correctionId?: string;
    reason?: string;
    applied: false;
  }>;
  manualResolutions: ReplayManualResolution[];
  lastError?: { code: string; message: string; stepIndex?: number };
}

export interface StartReplayInput {
  operationId: string;
  campaignId?: string;
  branchId?: string;
  sourceBranchId?: string;
  targetNodeId: string;
  expectedVersion?: number;
  expectedHeadNodeId?: string;
  r2Selections?: Array<{ openingHour: number; selection: import("../simulation/r2-campaign-replay.js").R2ReplaySelection }>;
}

export interface GetReplayInput {
  replayId: string;
}

export interface ResumeReplayInput {
  operationId: string;
  replayId: string;
  expectedVersion?: number;
  resolution?: {
    action?: "resolve" | "sign" | "provide_ruling" | "provide_referee_input" | "provide_recon" | "retry" | "reselect";
    r2Selection?: import("../simulation/r2-campaign-replay.js").R2ReplaySelection;
    stepIndex?: number;
    trialId?: string;
    resultDigest?: string;
    refereeInput?: RefereeInput;
    frozenRecon?: FrozenReconOrders;
    reconRefereeInput?: ReconRefereeInput;
    rulings?: unknown[];
    note?: string;
  };
}

export interface CancelReplayInput {
  operationId: string;
  replayId: string;
  expectedVersion?: number;
  reason?: string;
}

export interface ReplayResult {
  replayId: string;
  campaignId: string;
  targetBranchId: string;
  sourceBranchId: string;
  targetNodeId: string;
  sourceHeadNodeId: string;
  startNodeId: string;
  status: ReplayRecord["status"];
  version: number;
  createdAt: string;
  updatedAt: string;
  progress: {
    total: number;
    committed: number;
    awaitingSignature: number;
    pending: number;
    blocked: number;
  };
  currentStep?: ReplayStepRecord;
  review?: { events: number; movements: number; engagements: number;
    r2Engagements?: import("../simulation/r2-ground-phase.js").R2TrialSummary["engagements"]; units: Array<{
    unitId: string; personnelDelta: number; equipmentDelta: number;
    morale?: string; location?: { lon: number; lat: number };
  }> };
  steps: ReplayStepRecord[];
  pendingItems: ReplayPendingItem[];
  sourceCorrections: ReplayRecord["sourceCorrections"];
  manualResolutions: ReplayManualResolution[];
  branch: {
    branchId: string;
    headNodeId: string;
    headHour: number;
    revision: number;
  };
  allowedActions: string[];
  lastError?: ReplayRecord["lastError"];
  counts: {
    steps: number;
    committed: number;
    pending: number;
  };
}

export interface ActivationApproval {
  reason: string;
  comparisonDigest: string;
  reference?: string;
  note?: string;
}

export interface ActivateInput {
  operationId: string;
  campaignId?: string;
  branchId: string;
  nodeId: string;
  expectedFormalHeadNodeId?: string;
  expectedFormalRevision?: number;
  expectedTargetRevision?: number;
  approval: ActivationApproval;
}

export interface ActivationResult {
  status: "activated" | "duplicate";
  operationId: string;
  campaignId: string;
  formalBranchId: string;
  formalNodeId: string;
  previousFormalBranchId: string;
  previousFormalNodeId: string;
  hour: number;
  stateDigest: string;
  branchRevision: number;
  formalRevision: number;
  comparisonDigest: string;
  activatedAt: string;
  staleProjections: {
    oldBranchId: string;
    oldHeadNodeId: string;
    affectedReportIds: string[];
    reportDeliveryCount: number;
    invalidated: boolean;
  };
  counts: {
    historyRecords: number;
    affectedReports: number;
  };
}

export interface UpgradeTimelineInput {
  operationId: string;
  campaignId?: string;
}

export interface UpgradeTimelineResult {
  status: "upgraded" | "duplicate";
  operationId: string;
  campaignId: string;
  format: "timeline-v1";
  backupPath?: string;
  formalBranchId: string;
  formalNodeId: string;
  nodeCount: number;
  branchCount: number;
  counts: {
    nodes: number;
    branches: number;
  };
}

export type TimelineFaultStage =
  | "upgrade-after-backup"
  | "upgrade-after-index"
  | "upgrade-before-pointer-swap"
  | "replay-after-branch-head"
  | "activate-after-pointer-swap";

export type TimelineFaultInjector = (stage: TimelineFaultStage) => void;

export interface StoredReplayInputs {
  schemaVersion: 1;
  replayId: string;
  stepIndex: number;
  sourceNodeId: string;
  refereeInput?: RefereeInput;
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  sourceOrders?: FrozenOrders;
  updatedAt: string;
}

export interface BranchTrialRecord {
  trialId: string;
  resultDigest: string;
  result: TrialResult;
  frozenOrders: FrozenOrders;
  refereeInput: RefereeInput;
  reconPublication?: import("../reconnaissance/index.js").ReconPublication;
}

export interface BranchCommitPayload {
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  frozenOrders: FrozenOrders;
  refereeInput: RefereeInput;
  result: TrialResult;
  signature: import("../simulation/signing.js").GmSignature;
  reconPublication?: import("../reconnaissance/index.js").ReconPublication;
  sourceNodeId: string;
  sourceHistoryDigest: string;
  sourceOrdersDigest: string;
  replayId: string;
  replayStepIndex: number;
  committedAt: string;
}
