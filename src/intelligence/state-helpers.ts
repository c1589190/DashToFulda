import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import { activeSeats, isSeatId, seatSide } from "../model/types.js";
import { validateIntelArea } from "./areas.js";
import {
  IntelligenceError,
  type IntelArea,
  type IntelConfidence,
  type IntelligenceState,
  type IntelPositionEstimate,
  type IntelUnitSnapshot,
  type ReportRecipient,
} from "./types.js";

export const DEFAULT_STALE_AFTER_HOURS = 2;

export function emptyIntelligenceState(): IntelligenceState {
  return {
    schemaVersion: 1,
    units: {},
    reports: [],
    links: [],
    idLinks: [],
    operations: {},
  };
}

export function ensureIntelligenceState(state: CampaignState): IntelligenceState {
  if (!state.intelligence) {
    state.intelligence = emptyIntelligenceState();
  }
  return state.intelligence;
}

export function intelUnitKey(side: Side, id: string): string {
  return `${side}:${id}`;
}

export function defaultSideRecipients(side: Side, availableAtHour: number, tree?: CampaignState['formations']): ReportRecipient[] {
  return activeSeats(tree).filter(seat => seatSide(seat) === side).map((seat) => ({
    seat,
    availableAtHour,
  }));
}

export function validateRecipients(
  reportSide: Side,
  raw: ReportRecipient[] | undefined,
  observedAtHour: number,
  tree?: CampaignState['formations'],
): ReportRecipient[] {
  const list = raw && raw.length > 0
    ? raw
    : defaultSideRecipients(reportSide, observedAtHour, tree);
  const seen = new Set<SeatId>();
  const output: ReportRecipient[] = [];
  for (const item of list) {
    if (!item || typeof item.seat !== "string" || !isSeatId(item.seat)) {
      throw new IntelligenceError("INVALID_REPORT", "报告收件席位无效");
    }
    const seat = item.seat as SeatId;
    if (seatSide(seat) !== reportSide) {
      throw new IntelligenceError("INVALID_REPORT", "报告收件席位与阵营不一致");
    }
    if (seen.has(seat)) {
      throw new IntelligenceError("INVALID_REPORT", "报告收件席位重复");
    }
    if (
      typeof item.availableAtHour !== "number" ||
      !Number.isFinite(item.availableAtHour) ||
      item.availableAtHour < 0
    ) {
      throw new IntelligenceError("INVALID_REPORT", "报告收件时间无效");
    }
    if (
      item.deliveredAtHour !== undefined &&
      item.deliveredAtHour !== null &&
      (typeof item.deliveredAtHour !== "number" ||
        !Number.isFinite(item.deliveredAtHour) ||
        item.deliveredAtHour < 0)
    ) {
      throw new IntelligenceError("INVALID_REPORT", "报告实际送达时刻无效");
    }
    seen.add(seat);
    output.push({
      seat,
      availableAtHour: item.availableAtHour,
      ...(item.deliveredAtHour !== undefined ? { deliveredAtHour: item.deliveredAtHour } : {}),
      ...(item.deliveredAt ? { deliveredAt: item.deliveredAt } : {}),
      ...(item.deliveryRecordedAtHour !== undefined
        ? { deliveryRecordedAtHour: item.deliveryRecordedAtHour }
        : {}),
      ...(item.relayedFrom ? { relayedFrom: item.relayedFrom } : {}),
    });
  }
  if (output.some((item) => item.availableAtHour < observedAtHour)) {
    throw new IntelligenceError("INVALID_REPORT", "报告获知时间早于观察时间");
  }
  return output;
}

export function effectiveDeliveryHour(recipient: ReportRecipient): number | null {
  if (recipient.deliveredAtHour === null) return null;
  return recipient.deliveredAtHour ?? recipient.availableAtHour;
}

export function recipientVisibleAt(recipient: ReportRecipient, atHour: number): boolean {
  if (recipient.availableAtHour > atHour) return false;
  const delivered = effectiveDeliveryHour(recipient);
  return delivered !== null && delivered <= atHour;
}

export function visibleRecipientForSeat(
  recipients: ReportRecipient[],
  seat: SeatId,
  atHour: number,
): ReportRecipient | undefined {
  return recipients.find(
    (recipient) => recipient.seat === seat && recipientVisibleAt(recipient, atHour),
  );
}

export function buildSnapshot(
  base: IntelUnitSnapshot | undefined,
  patch: {
    description?: string;
    suspectedArm?: string;
    size?: string;
    designation?: string;
    movement?: string;
    estimatedPosition?: IntelPositionEstimate;
    possibleActivityArea?: IntelArea;
    confidence?: IntelConfidence;
    lastObservedHour: number;
    identification?: IntelUnitSnapshot["identification"];
    knownMobilityKmPerHour?: number;
    attributes?: Record<string, string>;
  },
  unitId: string,
): IntelUnitSnapshot {
  const confidence = patch.confidence ?? base?.confidence ?? "medium";
  if (!["low", "medium", "high"].includes(confidence)) {
    throw new IntelligenceError("INVALID_REPORT", "情报可信度无效");
  }
  const estimatedPosition = patch.estimatedPosition
    ? { ...patch.estimatedPosition }
    : base?.estimatedPosition
      ? { ...base.estimatedPosition }
      : undefined;
  if (
    estimatedPosition &&
    (typeof estimatedPosition.errorRadiusKm !== "number" ||
      !Number.isFinite(estimatedPosition.errorRadiusKm) ||
      estimatedPosition.errorRadiusKm < 0)
  ) {
    throw new IntelligenceError("INVALID_REPORT", "情报位置误差无效");
  }
  const derivedArea = patch.estimatedPosition && !patch.possibleActivityArea
    ? {
        kind: "circle" as const,
        center: {
          lon: patch.estimatedPosition.lon,
          lat: patch.estimatedPosition.lat,
        },
        radiusKm: Math.max(0, patch.estimatedPosition.errorRadiusKm),
        label: "最后观测位置",
      }
    : undefined;
  const possibleActivityArea = validateIntelArea(
    patch.possibleActivityArea ?? derivedArea ?? base?.possibleActivityArea,
  );
  const attributes = {
    ...(base?.attributes ?? {}),
    ...(patch.attributes ?? {}),
  };
  const snapshot: IntelUnitSnapshot = {
    description: patch.description ?? base?.description ?? `未识别敌情 ${unitId}`,
    ...(patch.suspectedArm ?? base?.suspectedArm
      ? { suspectedArm: patch.suspectedArm ?? base?.suspectedArm }
      : {}),
    ...(patch.size ?? base?.size ? { size: patch.size ?? base?.size } : {}),
    ...(patch.designation ?? base?.designation
      ? { designation: patch.designation ?? base?.designation }
      : {}),
    ...(patch.movement ?? base?.movement
      ? { movement: patch.movement ?? base?.movement }
      : {}),
    ...(estimatedPosition ? { estimatedPosition } : {}),
    ...(possibleActivityArea ? { possibleActivityArea } : {}),
    ...(possibleActivityArea ? { activityAreaUnknown: false } : {}),
    ...(base?.activityAreaUnknown && !possibleActivityArea
      ? { activityAreaUnknown: true }
      : {}),
    confidence,
    lastObservedHour: patch.lastObservedHour,
    ...(patch.identification ?? base?.identification
      ? { identification: patch.identification ?? base?.identification }
      : {}),
    ...(patch.knownMobilityKmPerHour !== undefined || base?.knownMobilityKmPerHour !== undefined
      ? {
          knownMobilityKmPerHour:
            patch.knownMobilityKmPerHour ?? base?.knownMobilityKmPerHour,
        }
      : {}),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
  };
  return snapshot;
}
