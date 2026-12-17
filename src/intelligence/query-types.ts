import type { SeatId, Side } from "../model/types.js";
import type { Logger } from "../logging/logger.js";
import type {
  IntelArea, IntelConfidence, IntelLevel, IntelligenceReport,
  IntelIdentification, IntelPositionEstimate, IntelUnitStatus, ReportSource,
} from "./types.js";

export interface IntelligenceQueryInput {
  side: Side;
  seat: SeatId;
  atHour: number;
  staleAfterHours?: number;
  logger?: Logger;
}

export interface PublicIntelUnit {
  id: string;
  side: Side;
  description: string;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  estimatedPosition?: IntelPositionEstimate;
  possibleActivityArea?: IntelArea;
  activityAreaUnknown: boolean;
  lastObservedHour: number;
  confidence: IntelConfidence;
  identification?: IntelIdentification;
  status: IntelUnitStatus;
  stale: boolean;
  sourceReportIds: string[];
  mergedInto?: string;
  splitFrom?: string[];
  history: Array<{
    atHour: number;
    effectiveAtHour: number;
    reportId?: string;
    change: string;
    status: IntelUnitStatus;
    description?: string;
    estimatedPosition?: IntelPositionEstimate;
  }>;
}

export interface PublicIntelReport {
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
  status: IntelligenceReport["status"];
  supersedes?: string;
  supersededBy?: string;
  correctionReason?: string;
  validUntilHour?: number;
  expired: boolean;
  deliveredAtHour: number | null;
  deliveredAt?: string;
  validLevel?: IntelLevel;
}

export interface IntelligenceDeliveryRecord {
  reportVersionId: string;
  reportId: string;
  side: Side;
  seat: SeatId;
  availableAtHour: number;
  deliveredAtHour: number;
  deliveredAt?: string;
}

export interface IntelligenceQueryResult {
  campaignId: string;
  side: Side;
  seat: SeatId;
  atHour: number;
  units: PublicIntelUnit[];
  reports: PublicIntelReport[];
  deliveries: IntelligenceDeliveryRecord[];
  history: Array<{
    hour: number;
    reportVersionId: string;
    change: string;
  }>;
}

