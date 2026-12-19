import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import type { Actor } from "../orders/types.js";
import type {
  IntelArea,
  IntelConfidence,
  IntelIdentification,
  IntelPositionEstimate,
  PrivateIntelLink,
  ReportRecipient,
} from "../intelligence/types.js";

export type ReconMethod =
  | "point-observation"
  | "ground-recon"
  | "air-recon"
  | "electronic-recon"
  | "battle-damage"
  | "encounter";

export type ReconArea = IntelArea;

export type ReconAreaRequest =
  | ReconArea
  | {
      kind: "intel-ref";
      intelUnitId: string;
      label?: string;
    };

export interface ReconPlace {
  name: string;
  aliases?: string[];
  point?: GeoPoint;
  area?: ReconArea;
}

export interface ReconBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

export interface ReconRules {
  enabled?: boolean;
  deadlineMinutes?: number;
  decisionEffectiveMinutes?: number;
  allowedMethods?: ReconMethod[];
  places?: ReconPlace[];
  bounds?: ReconBounds | { polygon: GeoPoint[] };
  defaultSpeedKmPerHour?: number;
  airSpeedKmPerHour?: number;
  /** 剧本给出的最大观察距离。未设时定点和电子观察需要 GM 说明。 */
  observationKm?: Partial<Record<ReconMethod, number>>;
  returnRequiredByDefault?: boolean;
  maxTaskAreaKm2?: number;
  requirePriorityForPartial?: boolean;
  coverageSampleResolution?: number;
  privateGuidance?: string;
}

export interface ReconAirCommitmentInput {
  shareId: string;
  baseId: string;
  sorties: number;
  side?: Side;
  theater?: "fulda" | "northag" | "south";
}

export interface ReconForceInput {
  unitIds?: string[];
  air?: ReconAirCommitmentInput[];
  supportFromSeat?: SeatId;
  capability?: string;
  note?: string;
}

export interface ReconConstraintsInput {
  startHour?: number;
  endHour?: number;
  durationMinutes?: number;
  returnRequired?: boolean;
  speedKmPerHour?: number;
  allowCrossDeadline?: boolean;
  allowCrossRound?: boolean;
  note?: string;
}

export interface ReconRequestInput {
  id?: string;
  campaignId: string;
  turn: number;
  seat: SeatId;
  kind?: "recon" | "none";
  purpose?: string;
  area?: ReconAreaRequest;
  locationText?: string;
  method?: ReconMethod;
  force?: ReconForceInput;
  priority?: number;
  constraints?: ReconConstraintsInput;
  feedbackScope?: SeatId[];
  preparedBy?: Actor;
  version?: number;
}

export interface ReconIntelligenceReference {
  intelUnitId: string;
  reportIds: string[];
  observedAtHour: number;
  resolvedAtHour: number;
  digest: string;
}

export interface ResolvedForce {
  unitIds: string[];
  air: ReconAirCommitmentInput[];
  supportFromSeat?: SeatId;
  supportApproved: boolean;
  approvedBy?: Actor;
  capability?: string;
  note?: string;
}

export interface ResolvedConstraints {
  startHour: number;
  endHour: number;
  returnRequired: boolean;
  speedKmPerHour?: number;
  allowCrossDeadline: boolean;
  allowCrossRound: boolean;
  note?: string;
}

export interface ReconRequestCandidate {
  id: string;
  campaignId: string;
  turn: number;
  seat: SeatId;
  kind: "recon" | "none";
  version: number;
  purpose?: string;
  area?: ReconArea;
  intelReference?: ReconIntelligenceReference;
  method?: ReconMethod;
  force?: ResolvedForce;
  priority?: number;
  constraints?: ResolvedConstraints;
  feedbackScope: SeatId[];
  preparedBy: Actor;
  requestedAtHour: number;
}

export interface ReconConfirmation {
  candidateId: string;
  confirmedBy: Actor;
  decision: "confirm";
  confirmedAt?: string;
  /** 确认时绑定的候选版本与内容摘要；改稿后旧确认失效。 */
  candidateVersion?: number;
  contentDigest?: string;
}

export interface ReconSupportApproval {
  requestId: string;
  approvedBy: Actor;
}

export interface FrozenReconItem {
  id: string;
  seat: SeatId;
  side: Side;
  kind: "recon" | "none";
  purpose?: string;
  area?: ReconArea;
  intelReference?: ReconIntelligenceReference;
  method?: ReconMethod;
  force: ResolvedForce;
  priority?: number;
  constraints: ResolvedConstraints;
  feedbackScope: SeatId[];
}

export interface FrozenSeatReconDecision {
  seat: SeatId;
  kind: "recon" | "none";
  itemIds: string[];
  confirmedBy: { id: string; role: "dm"; seat: SeatId };
}

export interface FrozenReconOrders {
  campaignId: string;
  turn: number;
  decisions: Record<SeatId, FrozenSeatReconDecision>;
  items: Record<string, FrozenReconItem>;
  digest: string;
}

export * from "./outcome-types.js";
