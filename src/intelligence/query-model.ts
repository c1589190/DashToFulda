import type { SeatId, Side } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { effectiveDeliveryHour, visibleRecipientForSeat } from "./state-helpers.js";
import { updatePossibleActivityArea } from "./areas.js";
import type { IntelLevel, IntelligenceReport, IntelligenceUnit, IntelUnitStatus, ReportRecipient, ReportSource } from "./types.js";
import type { PublicIntelReport, PublicIntelUnit } from "./query-types.js";

export function reportVisibleToSeat(
  report: IntelligenceReport,
  seat: SeatId,
  atHour: number,
): ReportRecipient | undefined {
  if (report.side !== seatSide(seat)) return undefined;
  if (report.observedAtHour > atHour || report.availableAtHour > atHour) return undefined;
  return visibleRecipientForSeat(report.recipients, seat, atHour);
}

export function effectiveReportStatus(
  report: IntelligenceReport,
  reportId: string,
  visibleVersions: IntelligenceReport[],
): IntelligenceReport["status"] {
  if (report.status !== "corrected") return report.status;
  const newer = visibleVersions.find((item) => item.reportId === reportId && item.version > report.version);
  if (newer) return newer.status;
  return (report as IntelligenceReport & { statusBeforeCorrection?: IntelligenceReport["status"] })
    .statusBeforeCorrection ?? "active";
}

export function publicSource(source: ReportSource): ReportSource {
  const output: ReportSource = { type: source.type };
  if (source.taskId) output.taskId = source.taskId;
  if (source.requestId) output.requestId = source.requestId;
  if (source.observationId) output.observationId = source.observationId;
  if (source.engagementId) output.engagementId = source.engagementId;
  if (source.strikeId) output.strikeId = source.strikeId;
  if (source.phase) output.phase = source.phase;
  if (source.seat) output.seat = source.seat;
  return output;
}

export interface WorkingUnit {
  id: string;
  side: Side;
  snapshot: IntelligenceUnit["current"];
  status: IntelUnitStatus;
  sourceReportIds: string[];
  history: PublicIntelUnit["history"];
  mergedInto?: string;
  splitFrom?: string[];
}

export function applyReportToUnit(unit: WorkingUnit, report: IntelligenceReport): void {
  if (report.unitSnapshot) {
    unit.snapshot = structuredClone(report.unitSnapshot);
  } else if (report.description || report.estimatedPosition) {
    unit.snapshot = {
      ...unit.snapshot,
      ...(report.description ? { description: report.description } : {}),
      ...(report.estimatedPosition
        ? { estimatedPosition: { ...report.estimatedPosition } }
        : {}),
    };
  }
  if (report.status === "destroyed") unit.status = "destroyed";
  else if (report.status === "false") unit.status = "false-report";
  else if (report.status === "withdrawn") unit.status = "historical";
  else if (unit.status !== "destroyed" && unit.status !== "false-report") unit.status = "active";
  if (!unit.sourceReportIds.includes(report.id)) unit.sourceReportIds.push(report.id);
  unit.history.push({
    atHour: report.observedAtHour,
    effectiveAtHour: report.availableAtHour,
    reportId: report.id,
    change: report.source.type === "correction" ? "correction" : "report",
    status: unit.status,
    ...(report.description ? { description: report.description } : {}),
    ...(report.estimatedPosition
      ? { estimatedPosition: { ...report.estimatedPosition } }
      : {}),
  });
}

export function publicUnit(unit: WorkingUnit, atHour: number): PublicIntelUnit {
  const snapshot = updatePossibleActivityArea(unit.snapshot, atHour);
  const stale = atHour > snapshot.lastObservedHour;
  const status =
    unit.status === "active" && stale ? "stale" : unit.status;
  return {
    id: unit.id,
    side: unit.side,
    description: snapshot.description,
    ...(snapshot.suspectedArm ? { suspectedArm: snapshot.suspectedArm } : {}),
    ...(snapshot.size ? { size: snapshot.size } : {}),
    ...(snapshot.designation ? { designation: snapshot.designation } : {}),
    ...(snapshot.movement ? { movement: snapshot.movement } : {}),
    ...(snapshot.estimatedPosition
      ? { estimatedPosition: { ...snapshot.estimatedPosition } }
      : {}),
    ...(snapshot.possibleActivityArea
      ? { possibleActivityArea: structuredClone(snapshot.possibleActivityArea) }
      : {}),
    activityAreaUnknown: snapshot.activityAreaUnknown ?? !snapshot.possibleActivityArea,
    lastObservedHour: snapshot.lastObservedHour,
    confidence: snapshot.confidence,
    ...(snapshot.identification ? { identification: snapshot.identification } : {}),
    status,
    stale,
    sourceReportIds: [...unit.sourceReportIds],
    ...(unit.mergedInto ? { mergedInto: unit.mergedInto } : {}),
    ...(unit.splitFrom ? { splitFrom: [...unit.splitFrom] } : {}),
    history: structuredClone(unit.history),
  };
}

