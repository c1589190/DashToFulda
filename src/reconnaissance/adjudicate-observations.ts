import type { CampaignState } from "../model/campaign.js";
import { effectiveDeliveryHour } from "../intelligence/state-helpers.js";
import { processObservation } from "./observations.js";
import type { TaskPlan } from "./plan.js";
import type { ReconDeliveryRecord, ReconEvent, ReconObservationOutcome } from "./types.js";
import { ReconError } from "./types.js";

export function processTaskObservations(
  working: CampaignState,
  plan: TaskPlan,
  context: {
    openingHour: number;
    decisionEffectiveHour: number;
    events: ReconEvent[];
  },
): {
  outcomes: ReconObservationOutcome[];
  reverseIds: string[];
  deliveries: ReconDeliveryRecord[];
  reportVersionIds: string[];
  pendingReportIds: string[];
} {
  const item = plan.item;
  const taskInput = plan.taskInput;
  const allObs = [
    ...(taskInput.observations ?? []),
    ...(taskInput.reverseObservations ?? []),
  ];
  if (plan.executions.length === 0 && allObs.length > 0) {
    throw new ReconError("INVALID_OBSERVATION", "未执行侦察不能包含观察结果");
  }
  for (const observation of allObs) {
    if (!plan.executions.some(({startHour, endHour}) =>
      observation.observedAtHour >= startHour && observation.observedAtHour <= endHour
    )) {
      throw new ReconError("INVALID_OBSERVATION", "观察时间不在实际执行时段内");
    }
  }
  const outcomes: ReconObservationOutcome[] = [];
  const reverseIds: string[] = [];
  const deliveries: ReconDeliveryRecord[] = [];
  const reportVersionIds: string[] = [];
  const pendingReportIds: string[] = [];
  const baseContext = {
    taskId: item.id,
    requestId: item.id,
    taskSide: item.side,
    taskSeat: item.seat,
    feedbackScope: item.feedbackScope,
    decisionEffectiveHour: context.decisionEffectiveHour,
    phase: "recon",
  };
  (taskInput.observations ?? []).forEach((observation, index) => {
    const processed = processObservation(working, observation, index, {
      ...baseContext,
      sourceKind: "recon",
    });
    outcomes.push(processed.outcome);
    deliveries.push(...processed.deliveries);
    if (processed.outcome.reportVersionId) {
      reportVersionIds.push(processed.outcome.reportVersionId);
      if (processed.report && processed.report.availableAtHour > context.decisionEffectiveHour) {
        pendingReportIds.push(processed.report.id);
      }
    }
    context.events.push({
      type: "observation",
      phase: "recon",
      startHour: processed.outcome.observedAtHour,
      endHour: processed.outcome.observedAtHour,
      summary: {
        taskId: item.id,
        outcome: processed.outcome.outcome,
        side: processed.outcome.side,
        reported: processed.outcome.reportVersionId ? 1 : 0,
      },
    });
  });
  (taskInput.reverseObservations ?? []).forEach((observation, index) => {
    const processed = processObservation(working, observation, index, {
      ...baseContext,
      sourceKind: "reverse",
      reverse: true,
    });
    outcomes.push(processed.outcome);
    deliveries.push(...processed.deliveries);
    reverseIds.push(processed.outcome.observationId);
    if (processed.outcome.reportVersionId) {
      reportVersionIds.push(processed.outcome.reportVersionId);
      if (processed.report && processed.report.availableAtHour > context.decisionEffectiveHour) {
        pendingReportIds.push(processed.report.id);
      }
    }
    context.events.push({
      type: "reverse-observation",
      phase: "recon",
      startHour: processed.outcome.observedAtHour,
      endHour: processed.outcome.observedAtHour,
      summary: {
        taskId: item.id,
        outcome: processed.outcome.outcome,
        side: processed.outcome.side,
        reported: processed.outcome.reportVersionId ? 1 : 0,
      },
    });
  });
  return { outcomes, reverseIds, deliveries, reportVersionIds, pendingReportIds };
}


export function collectDueDeliveries(
  working: CampaignState,
  deliveries: ReconDeliveryRecord[],
  openingHour: number,
  decisionEffectiveHour: number,
): void {
  const deliveryKeys = new Set(
    deliveries.map(
      (item) => `${item.reportVersionId}:${item.seat}:${item.deliveredAtHour}`,
    ),
  );
  for (const report of working.intelligence?.reports ?? []) {
    if (report.source.type === "initial") continue;
    if (report.availableAtHour > decisionEffectiveHour) continue;
    for (const recipient of report.recipients) {
      if (recipient.deliveryRecordedAtHour !== undefined) continue;
      const deliveredAtHour = effectiveDeliveryHour(recipient);
      if (deliveredAtHour === null) continue;
      if (recipient.availableAtHour > decisionEffectiveHour) continue;
      if (deliveredAtHour > decisionEffectiveHour) continue;
      recipient.deliveryRecordedAtHour = decisionEffectiveHour;
      const key = `${report.id}:${recipient.seat}:${deliveredAtHour}`;
      if (deliveryKeys.has(key)) continue;
      deliveryKeys.add(key);
      deliveries.push({
        reportVersionId: report.id,
        reportId: report.reportId,
        side: report.side,
        seat: recipient.seat,
        availableAtHour: recipient.availableAtHour,
        deliveredAtHour,
      });
    }
  }
}

export function processNaturalObservations(
  working: CampaignState,
  referee: { naturalObservations?: import("./types.js").ReconNaturalObservationInput[] },
  decisionEffectiveHour: number,
  openingHour: number,
  closingHour: number,
  events: ReconEvent[],
): { outcomes: ReconObservationOutcome[]; deliveries: ReconDeliveryRecord[] } {
  const outcomes: ReconObservationOutcome[] = [];
  const deliveries: ReconDeliveryRecord[] = [];
  for (const observation of referee.naturalObservations ?? []) {
    if (observation.observedAtHour < openingHour || observation.observedAtHour > closingHour) {
      throw new ReconError("INVALID_OBSERVATION", "常态观察时间超出本轮");
    }
    const processed = processObservation(working, observation, outcomes.length, {
      decisionEffectiveHour,
      feedbackScope: [],
      sourceKind: observation.sourceType ?? "natural",
      side: observation.side,
      ...(observation.observedBySeat ? { seat: observation.observedBySeat } : {}),
      phase: "recon",
    });
    outcomes.push(processed.outcome);
    deliveries.push(...processed.deliveries);
    events.push({
      type: "observation",
      phase: "recon",
      startHour: observation.observedAtHour,
      endHour: observation.observedAtHour,
      summary: {
        outcome: observation.outcome,
        side: observation.side,
        reported: processed.outcome.reportVersionId ? 1 : 0,
      },
    });
  }
  return { outcomes, deliveries };
}
