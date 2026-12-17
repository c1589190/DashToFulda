import type { FrozenReconItem, FrozenReconOrders, ReconDeliveryRecord, ReconEvent, ReconObservationOutcome, ReconOngoingTask, ReconRefereeInput, ReconTaskAdjudicationInput, ReconTaskOutcome, ReconUnitOccupancy } from "./types.js";
import type { TaskPlan } from "./plan.js";
import type { ResourceCommitment } from "./resources.js";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { SEAT_IDS } from "../model/types.js";
import { ReconError } from "./types.js";

export function orderedItems(frozen: FrozenReconOrders): FrozenReconItem[] {
  const output: FrozenReconItem[] = [];
  for (const seat of SEAT_IDS) {
    const decision = frozen.decisions[seat];
    if (!decision) continue;
    for (const itemId of decision.itemIds) {
      const item = frozen.items[itemId];
      if (item) output.push(item);
    }
  }
  return output;
}

export function occupancyOfOngoing(
  ongoing: ReconOngoingTask[],
  openingHour: number,
  excludeTaskIds: Set<string>,
): ReconUnitOccupancy[] {
  const output: ReconUnitOccupancy[] = [];
  for (const task of ongoing) {
    if (excludeTaskIds.has(task.taskId)) continue;
    if (task.expiresAtHour <= openingHour) continue;
    const startHour = Math.max(openingHour, task.item.constraints.startHour);
    const endHour = task.item.constraints.endHour;
    if (endHour <= startHour) continue;
    for (const unitId of task.item.force.unitIds) {
      output.push({
        taskId: task.taskId,
        side: task.side,
        seat: task.seat,
        unitId,
        startHour,
        endHour,
      });
    }
  }
  return output;
}

export function commitmentForPlan(plan: TaskPlan): ResourceCommitment {
  return {
    taskId: plan.item.id,
    side: plan.item.side,
    seat: plan.item.seat,
    unitIds: plan.resourceUse.unitIds,
    occupancy: plan.resourceUse.unitOccupancy,
    air: plan.airUse.map((air) => ({
      shareId: air.shareId,
      baseId: air.baseId,
      sorties: air.sorties,
      side: air.side,
      ...(air.theater ? { theater: air.theater } : {}),
      coefficient: air.coefficient,
      effectiveSorties: air.effectiveSorties,
    })),
    supportPending: plan.status === "pending-approval",
  };
}

export function resolvePlanTask(
  state: CampaignState,
  item: FrozenReconItem,
  referee: ReconRefereeInput,
): import("./types.js").ReconTaskAdjudicationInput {
  const matches = referee.tasks.filter((task) => task.requestId === item.id);
  if (matches.length > 1) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "同一侦察事项存在多条裁定");
  }
  if (matches.length === 1) return matches[0]!;
  if (item.force.supportFromSeat && !item.force.supportApproved) {
    return { requestId: item.id, status: "pending-approval" };
  }
  throw new ReconError("MISSING_RECON_ADJUDICATION", "活动侦察事项缺少 GM 裁定", {
    candidateId: item.id,
    seat: item.seat,
  });
}

export function resultCounts(tasks: ReconTaskOutcome[], deliveries: ReconDeliveryRecord[]) {
  const counts: Record<string, number> = {
    tasks: tasks.length,
    completed: 0,
    partial: 0,
    notExecuted: 0,
    aborted: 0,
    inProgress: 0,
    reports: 0,
    deliveries: deliveries.length,
  };
  for (const task of tasks) {
    if (task.status === "completed") counts.completed! += 1;
    else if (task.status === "partial") counts.partial! += 1;
    else if (task.status === "not-executed" || task.status === "pending-approval") {
      counts.notExecuted! += 1;
    } else if (task.status === "aborted") counts.aborted! += 1;
    else if (task.status === "in-progress") counts.inProgress! += 1;
    counts.reports += task.reportVersionIds.length;
  }
  return counts;
}

