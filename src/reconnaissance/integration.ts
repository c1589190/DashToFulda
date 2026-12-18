import type { Side } from "../model/types.js";
import type { ReconPublication, ReconUnitOccupancy } from "./types.js";

export interface ReconTrialConstraints {
  decisionEffectiveHour?: number;
  reconOccupancy: ReconUnitOccupancy[];
  reconConsumedEffectiveSorties: Record<Side, number>;
  reconShareIds: string[];
  ongoingTasks?: import("./publication-types.js").ReconOngoingTask[];
}

import type { CampaignState } from "../model/campaign.js";

export function reconConstraintsFromPublication(
  publication: ReconPublication,
): ReconTrialConstraints {
  const result = publication.result;
  const occupancy: ReconUnitOccupancy[] = [
    ...result.resourceSummary.unitOccupancy.map((entry) => ({ ...entry })),
  ];
  for (const task of result.stateAfter.recon?.ongoingTasks ?? []) {
    const startHour = Math.max(result.openingHour, task.item.constraints.startHour);
    const endHour = Math.min(result.closingHour, task.item.constraints.endHour);
    if (endHour <= startHour) continue;
    for (const unitId of task.item.force.unitIds) {
      occupancy.push({
        taskId: task.taskId,
        side: task.side,
        seat: task.seat,
        unitId,
        startHour,
        endHour,
      });
    }
  }
  return {
    decisionEffectiveHour: result.decisionEffectiveHour,
    reconOccupancy: occupancy,
    reconConsumedEffectiveSorties: {
      red: result.resourceSummary.effectiveAirSortiesBySide.red,
      blue: result.resourceSummary.effectiveAirSortiesBySide.blue,
    },
    reconShareIds: [...result.resourceSummary.consumedShareIds],
    ...(result.stateAfter.recon?.ongoingTasks?.length
      ? { ongoingTasks: structuredClone(result.stateAfter.recon.ongoingTasks) }
      : {}),
  };
}

export function reconConstraintsFromOngoing(state: CampaignState): ReconTrialConstraints | undefined {
  const tasks = state.recon?.ongoingTasks ?? [];
  if (tasks.length === 0) return undefined;
  const openingHour = state.hour;
  const closingHour = openingHour + 4;
  const occupancy: ReconUnitOccupancy[] = [];
  for (const task of tasks) {
    if (task.expiresAtHour <= openingHour) continue;
    const startHour = Math.max(openingHour, task.item.constraints.startHour);
    const endHour = Math.min(closingHour, task.item.constraints.endHour);
    if (endHour <= startHour) continue;
    for (const unitId of task.item.force.unitIds) {
      occupancy.push({
        taskId: task.taskId,
        side: task.side,
        seat: task.seat,
        unitId,
        startHour,
        endHour,
      });
    }
  }
  return {
    reconOccupancy: occupancy,
    reconConsumedEffectiveSorties: { red: 0, blue: 0 },
    reconShareIds: [],
    ongoingTasks: structuredClone(tasks),
  };
}
