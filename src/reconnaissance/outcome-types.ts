import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import type { Actor } from "../orders/types.js";
import type {
  IntelArea, IntelConfidence, IntelIdentification, IntelPositionEstimate,
  PrivateIntelLink, ReportRecipient,
} from "../intelligence/types.js";
import type {
  FrozenReconItem, ReconAirCommitmentInput, ReconArea, ReconMethod, ReconRules,
} from "./types.js";

export type ReconStatus =
  | "completed"
  | "partial"
  | "not-executed"
  | "aborted"
  | "in-progress"
  | "pending-approval";

export interface ReconObservationInput {
  observationId?: string;
  outcome: "detected" | "missed" | "identified" | "misjudged";
  observedAtHour: number;
  description?: string;
  estimatedPosition?: IntelPositionEstimate;
  attributes?: Record<string, string>;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  possibleActivityArea?: IntelArea;
  confidence?: IntelConfidence;
  identification?: IntelIdentification;
  intelUnitId?: string;
  reportId?: string;
  availableAtHour?: number;
  recipients?: ReportRecipient[];
  validUntilHour?: number;
  knownMobilityKmPerHour?: number;
  targetUnitIds?: string[];
  linkKind?: PrivateIntelLink["kind"];
  reportStatus?: "active" | "false" | "destroyed" | "withdrawn";
  seenAttributes?: string[];
  privateNote?: string;
  operationId?: string;
  correctionOfReportId?: string;
  correctionKind?: "update" | "confirm-destroyed" | "false-report" | "withdraw";
  correctionReason?: string;
  reverseForSide?: Side;
}

export interface ReconNaturalObservationInput extends ReconObservationInput {
  side: Side;
  observedBySeat?: SeatId;
  sourceType?: "natural" | "battle" | "encounter";
}

export interface ReconTaskExecutionInput {
  unitIds?: string[];
  air?: ReconAirCommitmentInput[];
  startHour: number;
  endHour: number;
  position?: GeoPoint;
  note?: string;
}

export interface ReconTaskAdjudicationInput {
  requestId?: string;
  resumeTaskId?: string;
  status?: ReconStatus;
  reason?: string;
  coverage?: ReconArea[];
  executions?: ReconTaskExecutionInput[];
  observationPositions?: Array<{ point: GeoPoint; atHour: number; note?: string }>;
  observations?: ReconObservationInput[];
  reverseObservations?: ReconObservationInput[];
  basis?: string;
  carriedMinutes?: number;
}

export interface ReconRefereeInput {
  turn: number;
  targetTurn: number;
  synthetic?: boolean;
  deadlineHour: number;
  decisionEffectiveHour?: number;
  rules?: ReconRules;
  availableSorties?: Record<Side, number>;
  tasks: ReconTaskAdjudicationInput[];
  naturalObservations?: ReconNaturalObservationInput[];
  privateGuidance?: string;
}

export interface ReconUnitOccupancy {
  taskId: string;
  side: Side;
  seat: SeatId;
  unitId: string;
  startHour: number;
  endHour: number;
}

export interface ReconAirUse {
  taskId: string;
  side: Side;
  seat: SeatId;
  shareId: string;
  baseId: string;
  sorties: number;
  coefficient: number;
  effectiveSorties: number;
  theater?: "fulda" | "northag" | "south";
}

export interface ReconResourceUse {
  taskId: string;
  side: Side;
  seat: SeatId;
  method?: ReconMethod;
  unitIds: string[];
  air: ReconAirUse[];
  unitOccupancy: ReconUnitOccupancy[];
  effectiveAirSortiesBySide: Record<Side, number>;
  minutes: number;
  startHour: number | null;
  endHour: number | null;
}

export interface ReconResourceSummary {
  unitOccupancy: ReconUnitOccupancy[];
  airUse: ReconAirUse[];
  effectiveAirSortiesBySide: Record<Side, number>;
  consumedShareIds: string[];
  totalMinutes: number;
}

export interface ReconObservationOutcome {
  observationId: string;
  outcome: ReconObservationInput["outcome"];
  observedAtHour: number;
  side: Side;
  reportVersionId?: string;
  intelUnitId?: string;
  reason?: string;
  privateTargetUnitIds?: string[];
}

export interface ReconDeliveryRecord {
  reportVersionId: string;
  reportId: string;
  side: Side;
  seat: SeatId;
  availableAtHour: number;
  deliveredAtHour: number;
}

export interface ReconDeliveryLog extends ReconDeliveryRecord {
  deliveredAt?: string;
}

export interface ReconCarriedTask {
  remainingMinutes: number;
  resumeAtHour: number;
  expiresAtHour: number;
  pendingReportIds: string[];
}

export interface ReconTaskOutcome {
  requestId: string;
  taskId: string;
  seat: SeatId;
  side: Side;
  kind: "recon" | "none";
  method?: ReconMethod;
  purpose?: string;
  priority?: number;
  status: ReconStatus;
  reason?: string;
  requestArea?: ReconArea;
  actualCoverage: ReconArea[];
  coveredFraction: number;
  uncovered: boolean;
  negativeFinding: boolean;
  executions: Array<{
    unitIds: string[];
    air: ReconAirCommitmentInput[];
    startHour: number;
    endHour: number;
    position?: GeoPoint;
  }>;
  observationPositions?: Array<{ point: GeoPoint; atHour: number; note?: string }>;
  observations: ReconObservationOutcome[];
  reverseObservationIds: string[];
  resourceUse: ReconResourceUse;
  deliveries: ReconDeliveryRecord[];
  reportVersionIds: string[];
  basis?: string;
  carried?: ReconCarriedTask;
  fromCarriedTask?: boolean;
}

export interface ReconEvent {
  type: "recon-task" | "observation" | "report" | "delivery" | "resource" | "reverse-observation";
  phase: "recon";
  startHour: number;
  endHour: number;
  summary: Record<string, string | number | boolean>;
}

export interface ReconResult {
  campaignId: string;
  openingHour: number;
  closingHour: number;
  deadlineHour: number;
  decisionEffectiveHour: number;
  openingDigest: string;
  reconOrdersDigest: string;
  refereeDigest: string;
  rulesDigest: string;
  tasks: ReconTaskOutcome[];
  naturalObservations: ReconObservationOutcome[];
  resourceSummary: ReconResourceSummary;
  deliveries: ReconDeliveryRecord[];
  events: ReconEvent[];
  stateAfter: CampaignState;
}

export * from "./publication-types.js";
