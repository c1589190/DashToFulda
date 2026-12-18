import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import type { FrozenReconItem, ReconArea } from "./types.js";
import type {
  ReconDeliveryLog, ReconDeliveryRecord, ReconObservationOutcome, ReconResult,
} from "./outcome-types.js";

export interface ReconSignature {
  signerId: string;
  role: "gm";
  trialId: string;
  campaignId: string;
  openingHour: number;
  digest: string;
  signedAt: string;
}

export interface ReconPublication {
  schemaVersion: 1;
  requestDigest: string;
  result: ReconResult;
  signature: ReconSignature;
  publishedAt: string;
  deliveryLog: ReconDeliveryLog[];
}

export interface ReconOngoingTask {
  taskId: string;
  requestId: string;
  campaignId: string;
  turn: number;
  seat: SeatId;
  side: Side;
  item: FrozenReconItem;
  remainingMinutes: number;
  resumeAtHour: number;
  expiresAtHour: number;
  actualCoverage: ReconArea[];
  coveredFraction: number;
  observations: ReconObservationOutcome[];
  observationPositions?: Array<{ point: GeoPoint; atHour: number; note?: string }>;
  pendingReportIds: string[];
  authorizationVersion?: number;
  settledThroughHour?: number;
  actualPosition?: GeoPoint;
  remainingResources?: Record<string, number>;
  detachedFrom?: Record<string, string>;
}

export interface ReconCampaignState {
  schemaVersion: 1;
  ongoingTasks: ReconOngoingTask[];
}

export type ReconErrorCode =
  | "INVALID_RECON_REQUEST"
  | "INVALID_ACTOR"
  | "GA_CANNOT_CONFIRM"
  | "UNAUTHORIZED_CONFIRMATION"
  | "CAMPAIGN_MISMATCH"
  | "STALE_ROUND"
  | "UNKNOWN_CANDIDATE"
  | "DUPLICATE_CANDIDATE"
  | "STALE_CONFIRMATION"
  | "SEAT_UNCONFIRMED"
  | "MISSING_SEAT_DECISION"
  | "MULTIPLE_CONFIRMED_ORDERS"
  | "CONFLICTING_SEAT_DECISION"
  | "UNKNOWN_UNIT"
  | "ORDER_UNAUTHORIZED"
  | "UNKNOWN_AIRBASE"
  | "INVALID_AIR_COMMITMENT"
  | "DUPLICATE_ALLOCATION"
  | "RESOURCE_CONFLICT"
  | "DUPLICATE_FORMATION_COMMITMENT"
  | "CLARIFICATION_REQUIRED"
  | "UNKNOWN_LOCATION"
  | "AMBIGUOUS_LOCATION"
  | "OUT_OF_SCENARIO_BOUNDS"
  | "INVALID_AREA"
  | "INVALID_TIME_WINDOW"
  | "PRIORITY_REQUIRED"
  | "MISSING_RECON_ADJUDICATION"
  | "INVALID_RECON_ADJUDICATION"
  | "INVALID_RECON_STATUS"
  | "STATUS_COVERAGE_MISMATCH"
  | "INVALID_COVERAGE"
  | "SORTIE_CAPACITY_EXCEEDED"
  | "RESOURCE_NOT_AUTHORIZED"
  | "UNKNOWN_OBSERVATION_SIDE"
  | "INVALID_OBSERVATION"
  | "FROZEN_RECON_MODIFIED"
  | "MISSING_RECON_RULES"
  | "RECON_ALREADY_PUBLISHED"
  | "RECON_PUBLISH_INTERRUPTED"
  | "RECON_SIGNATURE_INVALID"
  | "RECON_STORAGE_ERROR";

export class ReconError extends Error {
  readonly code: ReconErrorCode;
  readonly seat?: SeatId;
  readonly candidateId?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ReconErrorCode,
    message: string,
    details: { seat?: SeatId; candidateId?: string } & Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ReconError";
    this.code = code;
    if (details.seat) this.seat = details.seat;
    if (details.candidateId) this.candidateId = details.candidateId;
    const { seat: _seat, candidateId: _candidateId, ...rest } = details;
    if (Object.keys(rest).length > 0) this.details = rest;
  }
}
