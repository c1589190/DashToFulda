import type { GeoPoint, SeatId, Side } from "../model/types.js";

export type IntelConfidence = "low" | "medium" | "high";
export type IntelLevel = "I0" | "I1" | "I2" | "I3" | "I4";
export type IntelIdentification = "signs" | "presence" | "partial" | "full" | "false";
export type IntelUnitStatus =
  | "active"
  | "stale"
  | "destroyed"
  | "false-report"
  | "merged"
  | "split"
  | "historical";

export interface GeoCircle {
  center: GeoPoint;
  radiusKm: number;
  label?: string;
}

export interface GeoPolygon {
  points: GeoPoint[];
  label?: string;
}

export interface GeoRoute {
  points: GeoPoint[];
  label?: string;
}

export type IntelArea =
  | { kind: "point"; point: GeoPoint; label?: string }
  | { kind: "circle"; center: GeoPoint; radiusKm: number; label?: string }
  | { kind: "polygon"; points: GeoPoint[]; label?: string }
  | { kind: "route"; points: GeoPoint[]; label?: string };

export interface IntelPositionEstimate extends GeoPoint {
  errorRadiusKm: number;
}

export interface IntelUnitSnapshot {
  description: string;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  estimatedPosition?: IntelPositionEstimate;
  possibleActivityArea?: IntelArea;
  activityAreaUnknown?: boolean;
  confidence: IntelConfidence;
  lastObservedHour: number;
  identification?: IntelIdentification;
  knownMobilityKmPerHour?: number;
  attributes?: Record<string, string>;
}

export interface IntelUnitHistoryEntry {
  atHour: number;
  effectiveAtHour: number;
  reportId?: string;
  change: string;
  snapshot: IntelUnitSnapshot;
  status: IntelUnitStatus;
}

export interface ReportRecipient {
  seat: SeatId;
  availableAtHour: number;
  deliveredAtHour?: number | null;
  deliveredAt?: string;
  /** 已写入侦察发布交付记录时的决策生效时刻，避免跨轮重复登记。 */
  deliveryRecordedAtHour?: number;
  relayedFrom?: string;
}

export interface IntelligenceUnit {
  id: string;
  side: Side;
  initial: IntelUnitSnapshot;
  current: IntelUnitSnapshot;
  status: IntelUnitStatus;
  initialRecipients: ReportRecipient[];
  initialAvailableAtHour: number;
  createdByReportId?: string;
  history: IntelUnitHistoryEntry[];
  mergedInto?: string;
  splitFrom?: string[];
}

export interface ReportSource {
  type: "initial" | "recon" | "natural" | "battle" | "correction" | "reverse" | "strike" | "encounter";
  taskId?: string;
  requestId?: string;
  observationId?: string;
  engagementId?: string;
  strikeId?: string;
  phase?: string;
  seat?: SeatId;
  eventId?: string;
}

export interface IntelligenceReport {
  id: string;
  reportId: string;
  version: number;
  side: Side;
  intelUnitId?: string;
  source: ReportSource;
  observedAtHour: number;
  availableAtHour: number;
  estimatedPosition?: IntelPositionEstimate;
  attributes?: Record<string, string>;
  description?: string;
  possibleActivityArea?: IntelArea;
  confidence: IntelConfidence;
  seenAttributes?: string[];
  identification?: IntelIdentification;
  status: "active" | "corrected" | "false" | "withdrawn" | "destroyed";
  statusBeforeCorrection?: "active" | "false" | "withdrawn" | "destroyed";
  supersedes?: string;
  supersededBy?: string;
  correctionReason?: string;
  recipients: ReportRecipient[];
  validUntilHour?: number;
  unitSnapshot?: IntelUnitSnapshot;
  privateNote?: string;
}

export interface PrivateIntelLink {
  id: string;
  intelUnitId: string;
  side: Side;
  targetUnitIds: string[];
  kind: "true" | "false-report" | "duplicate" | "merged" | "split";
  reportIds: string[];
  note?: string;
}

export interface IntelIdLink {
  fromIntelUnitId: string;
  toIntelUnitId: string;
  relation: "merged" | "split" | "renamed" | "corrected";
  reportId?: string;
  atHour?: number;
}

export interface IntelligenceState {
  schemaVersion: 1;
  units: Record<string, IntelligenceUnit>;
  reports: IntelligenceReport[];
  links: PrivateIntelLink[];
  idLinks: IntelIdLink[];
  operations: Record<string, string>;
  reportCounter?: number;
}

export interface ReportDraft {
  side: Side;
  reportId?: string;
  intelUnitId?: string;
  observedAtHour: number;
  availableAtHour?: number;
  description?: string;
  estimatedPosition?: IntelPositionEstimate;
  attributes?: Record<string, string>;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  possibleActivityArea?: IntelArea;
  confidence?: IntelConfidence;
  seenAttributes?: string[];
  identification?: IntelIdentification;
  status?: "active" | "false" | "withdrawn" | "destroyed";
  recipients?: ReportRecipient[];
  validUntilHour?: number;
  targetUnitIds?: string[];
  linkKind?: PrivateIntelLink["kind"];
  privateNote?: string;
  operationId?: string;
  knownMobilityKmPerHour?: number;
  source?: ReportSource;
}

export interface EngagementSideIntelInput {
  level: IntelLevel | 0 | 1 | 2 | 3 | 4;
  reportIds?: string[];
  assessedAtHour?: number;
  basis?: string;
}

export interface EngagementIntelEffectInput {
  side: Side;
  type: string;
  description?: string;
  resource?: string;
  observationId?: string;
  observationKey?: string;
  reportIds?: string[];
}

export interface EngagementIntelInput {
  red?: EngagementSideIntelInput;
  blue?: EngagementSideIntelInput;
  effects?: EngagementIntelEffectInput[];
  note?: string;
}

export type IntelAdvantageRating = "none" | "slight" | "clear" | "significant" | "overwhelming";

export interface EngagementIntelligenceOutcome {
  sides: Record<
    Side,
    {
      level: IntelLevel;
      levelNumber: number;
      reportIds: string[];
      assessedAtHour: number;
      basis?: string;
    }
  >;
  difference: number;
  advantage: {
    side: Side | null;
    rating: IntelAdvantageRating;
    margin: number;
  };
  effects: EngagementIntelEffectInput[];
  note?: string;
}

export type IntelligenceErrorCode =
  | "INVALID_INTEL_INPUT"
  | "INVALID_REPORT"
  | "REPORT_DUPLICATE"
  | "UNKNOWN_REPORT"
  | "UNKNOWN_INTEL_UNIT"
  | "DUPLICATE_INTEL_UNIT"
  | "UNAUTHORIZED_INTEL_QUERY"
  | "INVALID_CORRECTION"
  | "DUPLICATE_OPERATION"
  | "INVALID_INTEL_LINK"
  | "INVALID_LEVEL"
  | "INTEL_REPORT_UNAVAILABLE"
  | "INTEL_REPORT_EXPIRED"
  | "INTEL_REPORT_FALSE"
  | "INTEL_REPORT_SUPERSEDED"
  | "INTEL_REPORT_UNRELATED"
  | "MISSING_INTEL_REPORTS"
  | "INTEL_ADVANTAGE_REQUIRED"
  | "ADVANTAGE_EFFECT_MISMATCH"
  | "DUPLICATE_ADVANTAGE_EFFECT"
  | "INVALID_INTEL_ASSESSMENT";

export class IntelligenceError extends Error {
  readonly code: IntelligenceErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: IntelligenceErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "IntelligenceError";
    this.code = code;
    if (details) this.details = details;
  }
}
