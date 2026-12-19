import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import {
  defaultSideRecipients,
  effectiveDeliveryHour,
  ensureIntelligenceState,
  validateRecipients,
} from "../intelligence/state-helpers.js";
import { applyCorrection } from "../intelligence/corrections.js";
import { applyReport } from "../intelligence/operations.js";
import {
  IntelligenceError,
  type IntelligenceReport,
  type ReportRecipient,
  type ReportSource,
} from "../intelligence/types.js";
import {
  ReconError,
  type ReconDeliveryRecord,
  type ReconObservationInput,
  type ReconObservationOutcome,
} from "./types.js";

export interface ObservationContext {
  taskId?: string;
  requestId?: string;
  taskSide?: Side;
  taskSeat?: SeatId;
  feedbackScope: SeatId[];
  decisionEffectiveHour: number;
  sourceKind: ReportSource["type"];
  reverse?: boolean;
  side?: Side;
  seat?: SeatId;
  phase?: string;
}

export interface ProcessedObservation {
  outcome: ReconObservationOutcome;
  report?: IntelligenceReport;
  deliveries: ReconDeliveryRecord[];
}

function defaultRecipients(
  side: Side,
  input: ReconObservationInput,
  context: ObservationContext,
  tree: CampaignState['formations'],
): ReportRecipient[] {
  if (input.recipients && input.recipients.length > 0) return input.recipients;
  const availableAtHour = input.availableAtHour ?? input.observedAtHour;
  if (context.side && context.side !== context.taskSide) {
    return context.seat
      ? [{ seat: context.seat, availableAtHour }]
      : defaultSideRecipients(side, availableAtHour, tree);
  }
  const seats =
    context.feedbackScope.length > 0
      ? context.feedbackScope
      : context.taskSeat
        ? [context.taskSeat]
        : [];
  if (seats.length === 0) return defaultSideRecipients(side, availableAtHour, tree);
  return seats.map((seat) => ({ seat, availableAtHour }));
}

function nextUnitId(state: CampaignState, side: Side, observationId: string): string {
  const intel = ensureIntelligenceState(state);
  const base = `intel-${side}-${observationId}`;
  if (!intel.units[`${side}:${base}`]) return base;
  let n = 2;
  while (intel.units[`${side}:${base}-${n}`]) n += 1;
  return `${base}-${n}`;
}

function dueDeliveries(
  report: IntelligenceReport,
  decisionEffectiveHour: number,
): ReconDeliveryRecord[] {
  const output: ReconDeliveryRecord[] = [];
  for (const recipient of report.recipients) {
    const deliveredAtHour = effectiveDeliveryHour(recipient);
    if (deliveredAtHour === null) continue;
    if (recipient.availableAtHour > decisionEffectiveHour) continue;
    if (deliveredAtHour > decisionEffectiveHour) continue;
    output.push({
      reportVersionId: report.id,
      reportId: report.reportId,
      side: report.side,
      seat: recipient.seat,
      availableAtHour: recipient.availableAtHour,
      deliveredAtHour,
    });
  }
  return output;
}

export function processObservation(
  state: CampaignState,
  input: ReconObservationInput,
  index: number,
  context: ObservationContext,
): ProcessedObservation {
  const side = context.reverse
    ? input.reverseForSide ?? (context.taskSide === "red" ? "blue" : "red")
    : context.side ?? context.taskSide;
  if (!side || (side !== "red" && side !== "blue")) {
    throw new ReconError("UNKNOWN_OBSERVATION_SIDE", "观察结果缺少有效阵营");
  }
  if (
    !Number.isFinite(input.observedAtHour) ||
    input.observedAtHour < 0 ||
    typeof input.outcome !== "string" ||
    !["detected", "missed", "identified", "misjudged"].includes(input.outcome)
  ) {
    throw new ReconError("INVALID_OBSERVATION", "观察结果类型或时间无效");
  }
  const observationId = input.observationId ?? `${context.taskId ?? "natural"}-obs-${index + 1}`;
  if (input.outcome === "missed") {
    return {
      outcome: {
        observationId,
        outcome: "missed",
        observedAtHour: input.observedAtHour,
        side,
      },
      deliveries: [],
    };
  }
  try {
    if (input.correctionOfReportId) {
      const correction = applyCorrection(state, {
        ...(input.operationId ? { operationId: input.operationId } : {}),
        reportId: input.correctionOfReportId,
        side,
        correctedAtHour: input.observedAtHour,
        ...(input.availableAtHour !== undefined
          ? { availableAtHour: input.availableAtHour }
          : {}),
        correctionKind:
          input.correctionKind ??
          (input.outcome === "misjudged" ? "false-report" : "update"),
        ...(input.correctionReason ? { reason: input.correctionReason } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.estimatedPosition
          ? { estimatedPosition: input.estimatedPosition }
          : {}),
        ...(input.attributes ? { attributes: input.attributes } : {}),
        ...(input.suspectedArm ? { suspectedArm: input.suspectedArm } : {}),
        ...(input.size ? { size: input.size } : {}),
        ...(input.designation ? { designation: input.designation } : {}),
        ...(input.movement ? { movement: input.movement } : {}),
        ...(input.possibleActivityArea
          ? { possibleActivityArea: input.possibleActivityArea }
          : {}),
        ...(input.confidence ? { confidence: input.confidence } : {}),
        ...(input.identification ? { identification: input.identification } : {}),
        ...(input.validUntilHour !== undefined
          ? { validUntilHour: input.validUntilHour }
          : {}),
        ...(input.recipients ? { recipients: defaultRecipients(side, input, context, state.formations) } : {}),
        ...(input.targetUnitIds !== undefined ? { targetUnitIds: input.targetUnitIds } : {}),
        ...(input.privateNote ? { privateNote: input.privateNote } : {}),
      });
      const deliveries = dueDeliveries(correction, context.decisionEffectiveHour);
      return {
        outcome: {
          observationId,
          outcome: input.outcome,
          observedAtHour: input.observedAtHour,
          side,
          reportVersionId: correction.id,
          ...(correction.intelUnitId ? { intelUnitId: correction.intelUnitId } : {}),
        },
        report: correction,
        deliveries,
      };
    }
    const recipients = defaultRecipients(side, input, context, state.formations);
    validateRecipients(side, recipients, input.observedAtHour);
    const availableAtHour = input.availableAtHour ?? input.observedAtHour;
    const intelUnitId =
      input.intelUnitId ?? nextUnitId(state, side, observationId);
    const identification =
      input.identification ??
      (input.outcome === "identified" ? "partial" : "presence");
    const reportDraft = {
      side,
      ...(input.reportId ? { reportId: input.reportId } : {}),
      intelUnitId,
      observedAtHour: input.observedAtHour,
      availableAtHour,
      ...(input.description !== undefined
        ? { description: input.description }
        : input.outcome === "identified"
          ? { description: "识别敌情单位" }
          : { description: "发现敌情迹象" }),
      ...(input.estimatedPosition ? { estimatedPosition: input.estimatedPosition } : {}),
      ...(input.attributes ? { attributes: input.attributes } : {}),
      ...(input.suspectedArm ? { suspectedArm: input.suspectedArm } : {}),
      ...(input.size ? { size: input.size } : {}),
      ...(input.designation ? { designation: input.designation } : {}),
      ...(input.movement ? { movement: input.movement } : {}),
      ...(input.possibleActivityArea
        ? { possibleActivityArea: input.possibleActivityArea }
        : {}),
      ...(input.confidence ? { confidence: input.confidence } : {}),
      ...(input.seenAttributes ? { seenAttributes: input.seenAttributes } : {}),
      identification,
      ...(input.reportStatus ? { status: input.reportStatus } : {}),
      recipients,
      ...(input.validUntilHour !== undefined ? { validUntilHour: input.validUntilHour } : {}),
      ...(input.knownMobilityKmPerHour !== undefined
        ? { knownMobilityKmPerHour: input.knownMobilityKmPerHour }
        : {}),
      ...(input.targetUnitIds !== undefined || input.outcome === "misjudged"
        ? {
            targetUnitIds: input.targetUnitIds ?? [],
            linkKind: input.linkKind ?? (input.outcome === "misjudged" ? "false-report" as const : "true" as const),
          }
        : {}),
      ...(input.privateNote ? { privateNote: input.privateNote } : {}),
      ...(input.operationId ? { operationId: input.operationId } : {}),
      source: {
        type: context.sourceKind,
        ...(context.taskId ? { taskId: context.taskId } : {}),
        ...(context.requestId ? { requestId: context.requestId } : {}),
        observationId,
        ...(context.taskSeat ? { seat: context.taskSeat } : {}),
        ...(context.phase ? { phase: context.phase } : {}),
      } satisfies ReportSource,
    };
    const report = applyReport(state, reportDraft, reportDraft.source);
    const deliveries = dueDeliveries(report, context.decisionEffectiveHour);
    return {
      outcome: {
        observationId,
        outcome: input.outcome,
        observedAtHour: input.observedAtHour,
        side,
        reportVersionId: report.id,
        ...(report.intelUnitId ? { intelUnitId: report.intelUnitId } : {}),
        ...(input.targetUnitIds && input.targetUnitIds.length > 0
          ? { privateTargetUnitIds: [...input.targetUnitIds] }
          : {}),
      },
      report,
      deliveries,
    };
  } catch (error) {
    if (error instanceof IntelligenceError) {
      throw new ReconError("INVALID_OBSERVATION", `观察结果无效：${error.code}`);
    }
    throw error;
  }
}
