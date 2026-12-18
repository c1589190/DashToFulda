import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { queryIntelligence } from "../intelligence/query.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import { projectReconReceipts } from "../reconnaissance/receipt.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile } from "./work-types.js";

export interface ReconReceiptRequest {
  openingHour?: number;
  seat?: SeatId;
  atHour?: number;
}

export function buildReconReceipt(
  ctx: RunContext,
  round: RoundWorkFile,
  seat: SeatId,
  atHourInput?: number,
) {
  if (!round.reconPublication) {
    throw new RuntimeError("RECON_NOT_PUBLISHED", "本轮侦察结果尚未发布");
  }
  const published = loadPublishedRecon(ctx.deps.saveDir, round.openingHour);
  if (!published || published.publication.signature.digest !== round.reconPublication.digest) {
    throw new RuntimeError("RECON_NOT_PUBLISHED", "本轮侦察发布节点缺失或不一致");
  }
  const result = published.publication.result;
  const atHour = atHourInput ?? result.decisionEffectiveHour;
  if (!Number.isFinite(atHour) || atHour < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "侦察回执查询时点无效");
  }
  const side = seatSide(seat);
  const intelligence = queryIntelligence(result.stateAfter, { side, seat, atHour });
  const tasks = projectReconReceipts(result, seat, atHour);
  const ownTasks = result.tasks.filter((task) => task.seat === seat && task.side === side);
  const ownResourceUse = ownTasks.map((task) => ({
    requestId: task.requestId,
    taskId: task.taskId,
    seat: task.seat,
    resourceUse: structuredClone(task.resourceUse),
  }));
  const ownAirUse = result.resourceSummary.airUse.filter(
    (item) => item.seat === seat && item.side === side,
  );
  const ownOccupancy = result.resourceSummary.unitOccupancy.filter(
    (item) => item.seat === seat && item.side === side,
  );
  const ownDeliveries = published.publication.deliveryLog.filter(
    (item) => item.seat === seat && item.side === side,
  );
  return {
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    closingHour: result.closingHour,
    deadlineHour: result.deadlineHour,
    decisionEffectiveHour: result.decisionEffectiveHour,
    atHour,
    seat,
    side,
    publicationDigest: published.publication.signature.digest,
    publishedAt: published.publication.publishedAt,
    clockUnchanged: true,
    reports: intelligence.reports,
    intelligenceUnits: intelligence.units,
    deliveries: ownDeliveries.map((item) => structuredClone(item)),
    tasks,
    negativeFindings: tasks
      .filter((task) => task.negativeFinding)
      .map((task) => ({ taskId: task.taskId, requestId: task.requestId })),
    resources: {
      ownTasks: ownResourceUse,
      ownAirUse: structuredClone(ownAirUse),
      ownUnitOccupancy: structuredClone(ownOccupancy),
      ownTotalMinutes: ownTasks.reduce((sum, task) => sum + task.resourceUse.minutes, 0),
      sideEffectiveAirSorties:
        result.resourceSummary.effectiveAirSortiesBySide[side] ?? 0,
      consumedShareIds: [...new Set(ownAirUse.map((item) => item.shareId))],
    },
    counts: {
      reports: intelligence.reports.length,
      intelUnits: intelligence.units.length,
      deliveries: ownDeliveries.length,
      tasks: tasks.length,
      negativeFindings: tasks.filter((task) => task.negativeFinding).length,
    },
  };
}
