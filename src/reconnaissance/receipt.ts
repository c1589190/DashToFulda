import type { SeatId, Side } from "../model/types.js";
import { reportVisibleToSeat } from "../intelligence/query-model.js";
import { seatSide } from "../model/types.js";
import type {
  ReconArea,
  ReconDeliveryRecord,
  ReconObservationOutcome,
  ReconResult,
  ReconStatus,
} from "./types.js";

export interface ReconReceiptObservation {
  observationId: string;
  outcome: ReconObservationOutcome["outcome"];
  observedAtHour: number;
  reportVersionId?: string;
  intelUnitId?: string;
}

export interface ReconSeatReceipt {
  requestId: string;
  taskId: string;
  seat: SeatId;
  side: Side;
  status: ReconStatus;
  reason?: string;
  method?: string;
  requestArea?: ReconArea;
  actualCoverage: ReconArea[];
  coveredFraction: number;
  uncovered: boolean;
  negativeFinding: boolean;
  observations: ReconReceiptObservation[];
  deliveries: ReconDeliveryRecord[];
  carried?: {
    remainingMinutes: number;
    resumeAtHour: number;
    expiresAtHour: number;
  };
}

export function projectReconReceipts(
  result: ReconResult,
  seat: SeatId,
  atHour = result.decisionEffectiveHour,
): ReconSeatReceipt[] {
  if (!Number.isFinite(atHour) || atHour < result.decisionEffectiveHour) return [];
  const visible = new Set(result.stateAfter.intelligence?.reports
    .filter(report => reportVisibleToSeat(report, seat, atHour))
    .map(report => report.id));
  const side = seatSide(seat);
  const receipts: ReconSeatReceipt[] = [];
  for (const task of result.tasks) {
    if (task.seat !== seat || task.side !== side) continue;
    const reverseIds = new Set(task.reverseObservationIds);
    const observations = task.observations
      .filter((item) => item.side === side && !reverseIds.has(item.observationId)
        && item.observedAtHour <= atHour
        && (item.reportVersionId ? visible.has(item.reportVersionId) : item.outcome === 'missed'))
      .map((item) => ({
        observationId: item.observationId,
        outcome: item.outcome,
        observedAtHour: item.observedAtHour,
        ...(item.reportVersionId ? { reportVersionId: item.reportVersionId } : {}),
        ...(item.intelUnitId ? { intelUnitId: item.intelUnitId } : {}),
      }));
    receipts.push({
      requestId: task.requestId,
      taskId: task.taskId,
      seat: task.seat,
      side: task.side,
      status: task.status,
      ...(task.reason ? { reason: task.reason } : {}),
      ...(task.method ? { method: task.method } : {}),
      ...(task.requestArea ? { requestArea: structuredClone(task.requestArea) } : {}),
      actualCoverage: structuredClone(task.actualCoverage),
      coveredFraction: task.coveredFraction,
      uncovered: task.uncovered,
      negativeFinding: task.negativeFinding && task.executions.every(e => e.endHour <= atHour),
      observations,
      deliveries: task.deliveries
        .filter((delivery) => delivery.seat === seat && visible.has(delivery.reportVersionId))
        .map((delivery) => ({ ...delivery })),
      ...(task.carried
        ? {
            carried: {
              remainingMinutes: task.carried.remainingMinutes,
              resumeAtHour: task.carried.resumeAtHour,
              expiresAtHour: task.carried.expiresAtHour,
            },
          }
        : {}),
    });
  }
  return receipts;
}
