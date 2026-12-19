import type { Side } from "../model/types.js";

export interface MobilizationStock {
  personnel: number;
  equipment: Record<string, number>;
}

export type MobilizationApproval =
  | "approved"
  | "pending"
  | "excluded"
  | "unknown"
  | "not-required";

export type MobilizationConfigStatus =
  | "pending"
  | "active"
  | "completed"
  | "terminated"
  | "excluded"
  | "unknown";

export type MobilizationNodeStatus = "pending" | "active" | "completed" | "terminated";

export interface MobilizationPlanNodeInput {
  nodeId: string;
  arrived?: MobilizationStock;
  target?: MobilizationStock;
}

export interface MobilizationPlanSource {
  kind?: string;
  title?: string;
  date?: string;
  locator?: string;
  url?: string;
  credibility?: string;
  method?: string;
  note?: string;
  [key: string]: unknown;
}

export interface MobilizationPlan {
  planId: string;
  planVersion: string;
  motherId: string;
  nodeId: string;
  side?: Side;
  country?: string;
  approval: MobilizationApproval;
  configStatus: MobilizationConfigStatus;
  orderedHour?: number | null;
  arrived?: MobilizationStock;
  target?: MobilizationStock;
  initialRatio?: number;
  arrivedEstimated?: boolean;
  normalHours?: number;
  issueCurve?: Array<[number, number]>;
  nodes?: MobilizationPlanNodeInput[];
  source?: MobilizationPlanSource | string;
  credibility?: string;
  date?: string;
  basis?: string;
  notes?: string[];
  pendingReason?: string;
  [key: string]: unknown;
}

export interface MobilizationFile {
  schemaVersion: 1;
  planVersion: string;
  generatedAt?: string;
  notice?: string;
  plans: MobilizationPlan[];
  counts?: Record<string, unknown>;
  pending?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface MobilizationNodeState {
  planId: string;
  planVersion: string;
  motherId: string;
  nodeId: string;
  side: Side;
  status: MobilizationNodeStatus;
  normalSeconds: number;
  issueCurve?: Array<[number, number]>;
  effectiveSeconds: number;
  firstStartedHour?: number;
  initial: MobilizationStock;
  target: MobilizationStock;
  cumulativeIssued: MobilizationStock;
  expectedCompletionHour?: number;
  completionHour?: number;
  stoppedAtHour?: number;
  stopEventRefs?: string[];
  stopReason?: string;
  lastReduction?: number;
  lastInterference?: boolean;
  lastInterferenceEventRefs?: string[];
  lastUpdatedHour?: number;
  arrivedEstimated?: boolean;
  [key: string]: unknown;
}

export interface MobilizationState {
  schemaVersion: 1;
  planVersion: string;
  plans: MobilizationPlan[];
  nodes: Record<string, MobilizationNodeState>;
  pendingRulings?: string[];
  [key: string]: unknown;
}

export interface MobilizationRulingInput {
  rulingId?: string;
  id?: string;
  nodeIds?: string[];
  nodes?: string[] | string;
  formationNodeIds?: string[];
  unitIds?: string[];
  scope?: { nodeIds?: string[]; unitIds?: string[] } | string[];
  side?: Side;
  eventId?: string;
  eventIds?: string[] | string;
  eventRefs?: string[] | string;
  action?: string;
  kind?: string;
  type?: string;
  participation?: string;
  directCombatHour?: number;
  stopHour?: number;
  effectiveHour?: number;
  hour?: number;
  reduction?: number | string;
  severity?: string;
  basis?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface MobilizationRulingRecord {
  rulingId: string;
  nodeIds: string[];
  scopeNodeIds: string[];
  eventIds: string[];
  stopHour?: number;
  reduction?: number;
  severity?: string;
  kind: "stop" | "interference";
  basis: string;
  side?: Side;
  version: number;
}

export interface MobilizationIncrement {
  nodeId: string;
  planId: string;
  personnel: number;
  equipment: Record<string, number>;
}

export interface MobilizationNodeRoundResult {
  nodeId: string;
  planId: string;
  motherId: string;
  side: Side;
  status: MobilizationNodeStatus;
  previousStatus: MobilizationNodeStatus;
  initial: MobilizationStock;
  target: MobilizationStock;
  issuedThisRound: MobilizationStock;
  cumulativeIssued: MobilizationStock;
  effectiveSeconds: number;
  effectiveSecondsAdded: number;
  reduction: number;
  interference: boolean;
  firstStartedHour?: number;
  expectedCompletionHour?: number;
  completionHour?: number;
  stoppedAtHour?: number;
  stopEventRefs?: string[];
  stopReason?: string;
}

export interface MobilizationActivationRecord {
  planId: string;
  nodeId?: string;
  hour: number;
  status: "activated" | "duplicate" | "ignored" | "rejected";
  reason?: string;
}

export interface MobilizationIssue {
  code: string;
  planId?: string;
  nodeId?: string;
  missing?: string[];
  message: string;
}

export interface MobilizationRoundResult {
  planVersion: string;
  window: { startHour: number; endHour: number };
  nodes: MobilizationNodeRoundResult[];
  rulings: MobilizationRulingRecord[];
  activations: MobilizationActivationRecord[];
  issues: MobilizationIssue[];
  totals: {
    nodes: number;
    active: number;
    started: number;
    progressed: number;
    completed: number;
    terminated: number;
    issuedPersonnel: number;
    issuedEquipment: number;
  };
}

export interface MobilizationUnitView {
  planVersion: string;
  status: "pending" | "active" | "completed" | "terminated" | "mixed";
  progressPercent: number;
  expectedCompletionHour?: number;
  remainingHours?: number;
  reductionThisRound?: number;
  interference: boolean;
  stopReason?: string;
  stopEventRefs?: string[];
  warnings: string[];
  nodes: Array<{
    nodeId: string;
    planId: string;
    status: MobilizationNodeStatus;
    progressPercent: number;
    expectedCompletionHour?: number;
    reductionThisRound?: number;
    stopReason?: string;
  }>;
}

export const EMPTY_STOCK: MobilizationStock = { personnel: 0, equipment: {} };

export interface PrepareMobilizationOptions {
  logger?: import("../logging/logger.js").Logger;
  trialId?: string;
  phase?: string;
}

export interface NodeRoundConfig {
  reduction: number;
  stopHour?: number;
  stopEventRefs: string[];
  interferenceRefs: string[];
  stopReason?: string;
}
