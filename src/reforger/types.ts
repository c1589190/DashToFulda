import type { GeoPoint, Side } from "../model/types.js";
import type { TimeWindow } from "../simulation/types.js";

export type ReforgerChannel = "carried" | "prepositioned" | "airlift";

export interface ReforgerEvidence {
  kind?: string;
  title?: string;
  url?: string;
  locator?: string;
  date?: string;
  era?: string;
  credibility?: string;
  method?: string;
  quote?: string;
  [key: string]: unknown;
}

export interface ReforgerSite {
  id: string;
  name: string;
  town: string;
  historicalName?: string;
  region: string;
  location: GeoPoint;
  locationAccuracy: "approximate" | "documented";
  warehouseCount: number;
  weight: number;
  weightBasis: "documented" | "median-proxy" | "scenario-proxy";
  era: string;
  estimate: boolean;
  selectable: boolean;
  evidence: ReforgerEvidence;
  source?: string;
  notes?: string[];
  [key: string]: unknown;
}

export interface ReforgerGroup {
  groupId: string;
  side: Side;
  siteIds: string[];
  recipientIds: string[];
  notes?: string;
  [key: string]: unknown;
}

export interface ReforgerRecipientChannels {
  carried: Record<string, number>;
  prepositioned: Record<string, number>;
  airlift: Record<string, number>;
}

export interface ReforgerRecipientPlan {
  unitId: string;
  name?: string;
  side: Side;
  groupId: string;
  nodeId: string;
  targetNodeId: string;
  arrivalHour: number;
  refitEndHour: number;
  assemblyHour: number;
  availableHour: number;
  airliftDeliveryHour?: number;
  target: Record<string, number>;
  channels: ReforgerRecipientChannels;
  location: GeoPoint;
  arrivalBasis?: string;
  requiredMobilizationPlanId?: string | null;
  source?: ReforgerEvidence | string;
  notes?: string[];
  [key: string]: unknown;
}

export interface ReforgerAlliedReceiver {
  nodeId: string;
  name?: string;
  country?: string;
  side?: Side;
  [key: string]: unknown;
}

export interface ReforgerPlan {
  schemaVersion: 1;
  planVersion: string;
  generatedAt?: string;
  notice?: string;
  coverageRatio: number;
  coverageBasisPoints: number;
  era: string;
  estimate: boolean;
  siteWeightBasis?: string;
  historicalEvidence?: ReforgerEvidence[];
  modelClassification: Record<string, ReforgerChannel>;
  sites: ReforgerSite[];
  groups: ReforgerGroup[];
  recipients: ReforgerRecipientPlan[];
  alliedReceivers: ReforgerAlliedReceiver[];
  [key: string]: unknown;
}

export interface DepotModelState {
  initial: number;
  remaining: number;
  destroyed: number;
  alliedDrawn: number;
  reforgerIssued: number;
  /** 0..9999 fixed point damage remainder, carried across hits. */
  residual: number;
}

export interface ReforgerDepotState {
  siteId: string;
  models: Record<string, DepotModelState>;
}

export interface ReforgerSegmentState {
  startHour: number;
  startIssued: number;
  quota: number;
  endHour: number;
}

export interface ReforgerAirliftState {
  remaining: Record<string, number>;
  delivered: boolean;
  deliveredHour?: number;
}

export interface ReforgerRecipientState {
  unitId: string;
  planVersion: string;
  groupId: string;
  nodeId: string;
  side: Side;
  arrivingHour: number;
  refitEndHour: number;
  assemblyHour: number;
  availableHour: number;
  airliftDeliveryHour: number;
  arrived: boolean;
  arrivedHour?: number;
  refitComplete: boolean;
  assembled: boolean;
  assembledHour?: number;
  issued: Record<string, number>;
  segments: Record<string, ReforgerSegmentState>;
  target: Record<string, number>;
  nodeTargets: Record<string, Record<string, number>>;
  nodeIssued: Record<string, Record<string, number>>;
  airliftNodeTargets: Record<string, Record<string, number>>;
  airlift: ReforgerAirliftState;
  shortageReason?: string;
  requiredMobilizationPlanId?: string;
}

export interface ReforgerReconciliationRecord {
  scope: "recipient" | "group";
  groupId: string;
  recipientId?: string;
  model: string;
  target: number;
  carried: number;
  prepositioned: number;
  airlift: number;
  legacyDirect: number;
  transferredOut: number;
  depotInitial?: number;
  extraReserve?: number;
  note?: string;
}

export interface ReforgerAppliedEvent {
  eventId: string;
  type: "depotDamage" | "alliedDraw";
  sourceRef: string;
  effectiveHour: number;
  depotId: string;
  rulingVersion?: number | string;
  eventKind?: string;
  model?: string;
  quantity?: number;
  receivingNodeId?: string;
  atHour?: number;
}

export interface ReforgerState {
  schemaVersion: 1;
  planVersion: string;
  planDigest: string;
  plan: ReforgerPlan;
  depots: Record<string, ReforgerDepotState>;
  recipients: Record<string, ReforgerRecipientState>;
  reconciliation: ReforgerReconciliationRecord[];
  appliedEvents: Record<string, ReforgerAppliedEvent>;
  appliedSourceRefs: Record<string, string>;
  siteWeights?: Record<string, number>;
  [key: string]: unknown;
}

export interface R1DepotDamageEventInput {
  eventId?: string;
  id?: string;
  type?: "depotDamage";
  eventKind?: string;
  side?: Side;
  depotId?: string;
  depot?: string;
  effectiveHour?: number;
  effectiveSecond?: number;
  startHour?: number;
  endHour?: number;
  sourceRef?: string;
  sourceEventId?: string;
  sourceActionId?: string;
  attackTaskRef?: string;
  rulingRef?: string;
  rulingVersion?: number | string;
  damageRateBps?: number;
  rateBps?: number;
  destructionPercent?: number;
  outcome?: string;
  basis?: string;
  actionId?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface R1AlliedDrawEventInput {
  eventId?: string;
  id?: string;
  type?: "alliedDraw";
  side?: Side;
  depotId?: string;
  depot?: string;
  effectiveHour?: number;
  effectiveSecond?: number;
  startHour?: number;
  endHour?: number;
  sourceRef?: string;
  sourceEventId?: string;
  sourceActionId?: string;
  orderRef?: string;
  authorizationRef?: string;
  rulingRef?: string;
  rulingVersion?: number | string;
  receivingNodeId?: string;
  receiverNodeId?: string;
  model?: string;
  equipmentModel?: string;
  quantity?: number;
  amount?: number;
  basis?: string;
  actionId?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ReforgerDepotDamageRecord {
  eventId: string;
  type: "depotDamage";
  side: Side;
  depotId: string;
  effectiveHour: number;
  sourceRef: string;
  damageRateBps: number;
  rulingVersion?: number | string;
  eventKind?: string;
  phase?: string;
  deltas: Array<{ model: string; before: number; after: number; destroyed: number; residual: number }>;
  totals: { before: number; after: number; destroyed: number };
}

export interface ReforgerAlliedDrawRecord {
  eventId: string;
  type: "alliedDraw";
  side: Side;
  depotId: string;
  receivingNodeId: string;
  model: string;
  quantity: number;
  effectiveHour: number;
  sourceRef: string;
  orderRef?: string;
  rulingVersion?: number | string;
  phase?: string;
  depotBefore: number;
  depotAfter: number;
  receiverBefore: number;
  receiverAfter: number;
}

export interface ReforgerSettlementRecord {
  hour: number;
  recipientId: string;
  model: string;
  quantity: number;
  depotDeductions: Array<{ siteId: string; before: number; after: number; quantity: number }>;
  issuedBefore: number;
  issuedAfter: number;
  nodeDelta: Record<string, number>;
}

export interface ReforgerRecipientRoundResult {
  unitId: string;
  status: string;
  arrived: boolean;
  arrivedHour?: number;
  refitComplete: boolean;
  assembled: boolean;
  refitEndHour: number;
  assemblyHour: number;
  availableHour: number;
  issuedThisRound: Record<string, number>;
  issued: Record<string, number>;
  target: Record<string, number>;
  shortageReason?: string;
  mobilizationAllowed: boolean;
  actionAllowed: boolean;
}

export interface ReforgerDepotRoundResult {
  siteId: string;
  models: Record<string, DepotModelState>;
  destroyedThisRound: Record<string, number>;
  alliedDrawnThisRound: Record<string, number>;
  reforgerIssuedThisRound: Record<string, number>;
}

export interface ReforgerRoundResult {
  planVersion: string;
  window: TimeWindow;
  arrivals: Array<{ unitId: string; hour: number }>;
  refitCompleted: Array<{ unitId: string; hour: number; shortageReason?: string }>;
  airliftDeliveries: Array<{ unitId: string; hour: number; equipment: Record<string, number> }>;
  events: Array<ReforgerDepotDamageRecord | ReforgerAlliedDrawRecord>;
  settlements: ReforgerSettlementRecord[];
  recipients: ReforgerRecipientRoundResult[];
  depots: ReforgerDepotRoundResult[];
  issues: Array<{ code: string; message: string; eventId?: string; depotId?: string; unitId?: string }>;
  totals: {
    reciprocal?: never;
    depots: number;
    recipients: number;
    arrived: number;
    issued: number;
    destroyed: number;
    alliedDrawn: number;
    events: number;
  };
}

export interface ReforgerIssue {
  code: string;
  message: string;
  missing?: string[];
  details?: Record<string, unknown>;
}

