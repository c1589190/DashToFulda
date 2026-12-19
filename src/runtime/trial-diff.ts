import type { CampaignState } from "../model/campaign.js";
import type { TrialResult } from "../simulation/types.js";
import type { TrialDiffSummary, TrialRecord, RoundWorkFile } from "./work-types.js";

function unitMap(state: CampaignState): Record<string, { personnel: number; equipment: Record<string, number>; losses: unknown; location: unknown }> {
  const output: Record<string, { personnel: number; equipment: Record<string, number>; losses: unknown; location: unknown }> = {};
  for (const [id, unit] of Object.entries(state.units)) {
    output[id] = {
      personnel: unit.personnel,
      equipment: { ...unit.equipment },
      losses: structuredClone(unit.losses),
      location: { ...unit.location },
    };
  }
  return output;
}

function phaseCounts(result: TrialResult): Record<string, Record<string, number>> {
  const output: Record<string, Record<string, number>> = {};
  for (const phase of result.phases) {
    const outcome = phase.outcome as unknown as Record<string, unknown>;
    const counts: Record<string, number> = {};
    for (const key of ["shares", "movements", "engagements", "strikes", "facilityDamages", "losses", "consumedShareIds"]) {
      const value = outcome[key];
      if (Array.isArray(value)) counts[key] = value.length;
      else if (value && typeof value === "object") counts[key] = Object.keys(value as object).length;
    }
    output[phase.phase] = counts;
  }
  return output;
}

function phaseIds(result: TrialResult, phaseName: string): string[] {
  const phase = result.phases.find((item) => item.phase === phaseName);
  if (!phase) return [];
  const outcome = phase.outcome as unknown as Record<string, unknown>;
  const ids: string[] = [];
  for (const key of ["shares", "movements", "engagements", "strikes", "facilityDamages"]) {
    const list = outcome[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const id = record.shareId ?? record.id ?? record.unitId ?? record.airbaseId;
      if (typeof id === "string") ids.push(`${key}:${id}`);
    }
  }
  return ids.sort();
}

function receiptMap(result: TrialResult): Record<string, { status: string; reason?: string; eventIds: string[] }> {
  const output: Record<string, { status: string; reason?: string; eventIds: string[] }> = {};
  const receipts = result.r1?.receipts ?? [];
  for (const receipt of receipts) {
    output[receipt.actionId] = {
      status: receipt.status,
      ...(receipt.reason ? { reason: receipt.reason } : {}),
      eventIds: [...receipt.eventIds],
    };
  }
  return output;
}

export function diffTrialResults(
  previous: { trialId: string; result: TrialResult },
  current: { trialId: string; result: TrialResult },
): TrialDiffSummary {
  const changes: Array<Record<string, unknown>> = [];
  const previousCounts = phaseCounts(previous.result);
  const currentCounts = phaseCounts(current.result);
  for (const phase of ["3A", "3B", "3C"]) {
    const before = previousCounts[phase] ?? {};
    const after = currentCounts[phase] ?? {};
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const changedKeys = [...keys].filter((key) => before[key] !== after[key]);
    const beforeIds = phaseIds(previous.result, phase);
    const afterIds = phaseIds(current.result, phase);
    if (changedKeys.length > 0 || JSON.stringify(beforeIds) !== JSON.stringify(afterIds)) {
      changes.push({
        phase,
        before,
        after,
        added: afterIds.filter((id) => !beforeIds.includes(id)),
        removed: beforeIds.filter((id) => !afterIds.includes(id)),
      });
    }
  }
  const beforeUnits = unitMap(previous.result.candidateState);
  const afterUnits = unitMap(current.result.candidateState);
  const unitChanges: Array<Record<string, unknown>> = [];
  for (const unitId of [...new Set([...Object.keys(beforeUnits), ...Object.keys(afterUnits)])].sort()) {
    const before = beforeUnits[unitId];
    const after = afterUnits[unitId];
    if (!before || !after) {
      unitChanges.push({ unitId, added: !before, removed: !after });
      continue;
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      unitChanges.push({
        unitId,
        before: { personnel: before.personnel, equipment: before.equipment },
        after: { personnel: after.personnel, equipment: after.equipment },
      });
    }
  }
  const airbaseChanges: Array<Record<string, unknown>> = [];
  for (const id of [...new Set([...Object.keys(previous.result.candidateState.airbases), ...Object.keys(current.result.candidateState.airbases)])].sort()) {
    const before = previous.result.candidateState.airbases[id];
    const after = current.result.candidateState.airbases[id];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      airbaseChanges.push({
        airbaseId: id,
        before: before ? { status: before.status, repairHoursRemaining: before.repairHoursRemaining } : null,
        after: after ? { status: after.status, repairHoursRemaining: after.repairHoursRemaining } : null,
      });
    }
  }
  const beforeReceipts = receiptMap(previous.result);
  const afterReceipts = receiptMap(current.result);
  const receiptChanges: Array<Record<string, unknown>> = [];
  for (const actionId of [...new Set([...Object.keys(beforeReceipts), ...Object.keys(afterReceipts)])].sort()) {
    const before = beforeReceipts[actionId];
    const after = afterReceipts[actionId];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      receiptChanges.push({ actionId, before: before ?? null, after: after ?? null });
    }
  }
  const resourceChanges: Array<Record<string, unknown>> = [];
  const beforeReforger = previous.result.r1?.reforger;
  const afterReforger = current.result.r1?.reforger;
  if (JSON.stringify(beforeReforger ?? null) !== JSON.stringify(afterReforger ?? null)) {
    resourceChanges.push({
      resource: "reforger",
      before: beforeReforger
        ? { totals: beforeReforger.totals, events: beforeReforger.events }
        : null,
      after: afterReforger
        ? { totals: afterReforger.totals, events: afterReforger.events }
        : null,
    });
  }
  for (const phase of ["3A", "3B", "3C"] as const) {
    const beforeOutcome = previous.result.phases.find((item) => item.phase === phase)?.outcome as unknown as Record<string, unknown> | undefined;
    const afterOutcome = current.result.phases.find((item) => item.phase === phase)?.outcome as unknown as Record<string, unknown> | undefined;
    if (!beforeOutcome || !afterOutcome) continue;
    for (const key of ["balance", "availableSorties", "allocatedEffectiveSorties", "openingCoefficients", "reconConsumedSorties"]) {
      if (JSON.stringify(beforeOutcome[key]) !== JSON.stringify(afterOutcome[key])) {
        resourceChanges.push({ phase, resource: key, before: beforeOutcome[key], after: afterOutcome[key] });
      }
    }
  }
  return {
    previousTrialId: previous.trialId,
    digestChanged: true,
    phaseChanges: changes,
    unitChanges,
    airbaseChanges,
    receiptChanges,
    resourceChanges,
    intelligenceReportDelta:
      (current.result.candidateState.intelligence?.reports.length ?? 0) -
      (previous.result.candidateState.intelligence?.reports.length ?? 0),
    eventCountDelta: current.result.events.length - previous.result.events.length,
  };
}

export function trialSummary(result: TrialResult) {
  const phases = result.phases.map((phase) => {
    const outcome = phase.outcome as unknown as Record<string, unknown>;
    const summary: Record<string, number> = {};
    for (const key of ["shares", "movements", "engagements", "strikes", "facilityDamages", "losses"]) {
      const value = outcome[key];
      if (Array.isArray(value)) summary[key] = value.length;
    }
    return { phase: phase.phase, ...summary };
  });
  return {
    openingHour: result.openingHour,
    closingHour: result.closingHour,
    phases,
    events: result.events.length,
    unitCount: Object.keys(result.candidateState.units).length,
    airbaseCount: Object.keys(result.candidateState.airbases).length,
    receiptCount: result.r1?.receipts?.length ?? 0,
    ...(result.r1?.reforger
      ? {
          reforger: {
            events: result.r1.reforger.totals.events,
            arrived: result.r1.reforger.totals.arrived,
            issued: result.r1.reforger.totals.issued,
            destroyed: result.r1.reforger.totals.destroyed,
            alliedDrawn: result.r1.reforger.totals.alliedDrawn,
          },
        }
      : {}),
  };
}

export function buildReviewSummary(round: RoundWorkFile) {
  const actionIds: string[] = [];
  if (round.frozenOrders) {
    for (const decision of Object.values(round.frozenOrders.decisions)) {
      for (const action of decision.actions ?? []) actionIds.push(action.actionId);
    }
  }
  const latest = [...round.trials].reverse().find((item) => item.status === "completed");
  const handled = new Set<string>((latest?.receipts ?? []).map((item) => item.actionId));
  const openTasks = round.tasks
    .filter((task) => task.status !== "completed" && task.status !== "cancelled")
    .map((task) => ({ taskId: task.taskId, status: task.status, assignedTo: task.assignedToParticipantId, openQuestions: task.openQuestions.length }));
  const openQuestions = round.tasks
    .filter((task) => task.openQuestions.length > 0)
    .flatMap((task) => task.openQuestions.map((question) => ({ taskId: task.taskId, question })));
  const openEscalations = round.escalations
    .filter((item) => item.status === "open")
    .map((item) => ({ escalationId: item.escalationId, inquiryId: item.inquiryId }));
  const resourceConflicts = [
    ...round.trials
      .filter((item) => item.status === "failed" && item.errorCode)
      .map((item) => ({ trialId: item.trialId, errorCode: item.errorCode, phase: item.errorPhase })),
    ...(latest?.resourceConflicts ?? []).map((conflict) => ({
      trialId: latest?.trialId,
      errorCode: conflict,
    })),
  ];
  return {
    latestTrialId: latest?.trialId,
    ...(latest?.summary?.reforger ? { reforger: latest.summary.reforger } : {}),
    actionIds,
    handledActionIds: [...handled],
    unhandledActionIds: actionIds.filter((id) => !handled.has(id)),
    openTasks,
    openQuestions,
    openEscalations,
    resourceConflicts,
  };
}

export type { TrialRecord };
