import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { ensureIntelligenceState } from "../intelligence/state-helpers.js";
import { digestOf } from "../storage/digest.js";
import { buildTaskPlan, type TaskPlan } from "./plan.js";
import { resolveReconRules } from "./request.js";
import { assertResourceConflicts, commitmentsFromItems } from "./resources.js";
import { verifyFrozenReconOrders } from "./freeze.js";
import { commitmentForPlan, occupancyOfOngoing, orderedItems, resolvePlanTask, resultCounts } from "./adjudicate-helpers.js";
import { collectDueDeliveries, processNaturalObservations, processTaskObservations } from "./adjudicate-observations.js";
import { ReconError, type FrozenReconItem, type FrozenReconOrders, type ReconDeliveryRecord, type ReconEvent, type ReconOngoingTask, type ReconRefereeInput, type ReconResourceSummary, type ReconResult, type ReconTaskAdjudicationInput, type ReconTaskOutcome } from "./types.js";

export interface RunReconOptions {
  rules?: import("./types.js").ReconRules;
  availableSorties?: Partial<Record<Side, number>>;
  logger?: Logger;
}

export function runReconnaissance(
  openingState: CampaignState,
  frozenRecon: FrozenReconOrders,
  referee: ReconRefereeInput,
  options: RunReconOptions = {},
): ReconResult {
  const logger = options.logger;
  const started = performance.now();
  const openingHour = openingState.hour;
  const campaignId = openingState.campaignId;
  const logBase = { campaignId, gameHour: openingHour, phase: "recon", operation: "recon" };
  try {
    verifyFrozenReconOrders(frozenRecon);
    if (
      frozenRecon.campaignId !== campaignId ||
      frozenRecon.turn !== openingHour ||
      referee.turn !== openingHour ||
      referee.targetTurn !== openingHour + 4
    ) {
      throw new ReconError("STALE_ROUND", "冻结侦察原令或裁定与正式期初不一致");
    }
    const closingHour = openingHour + 4;
    if (
      !Number.isFinite(referee.deadlineHour) ||
      referee.deadlineHour < openingHour ||
      referee.deadlineHour > closingHour
    ) {
      throw new ReconError("MISSING_RECON_RULES", "缺少本轮明确的侦察截止时刻");
    }
    const decisionEffectiveHour = referee.decisionEffectiveHour ?? referee.deadlineHour;
    if (decisionEffectiveHour < referee.deadlineHour || decisionEffectiveHour > closingHour) {
      throw new ReconError("INVALID_TIME_WINDOW", "决策生效时刻不得早于侦察截止或晚于期末");
    }
    const rules = resolveReconRules(options.rules ?? referee.rules);
    const availableSorties = options.availableSorties ?? referee.availableSorties;
    if (availableSorties) {
      for (const side of ["red", "blue"] as const) {
        const value = availableSorties[side];
        if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
          throw new ReconError("INVALID_RECON_ADJUDICATION", "可用架次参数无效");
        }
      }
    }
    logger?.info("recon.started", { ...logBase, result: "started" });
    const working = cloneCampaignState(openingState);
    ensureIntelligenceState(working);
    const ongoing = structuredClone(openingState.recon?.ongoingTasks ?? []);
    const items = orderedItems(frozenRecon).filter((item) => item.kind === "recon");
    const resumeTasks = referee.tasks.filter((task) => task.resumeTaskId);
    const resumedIds = new Set(resumeTasks.map((task) => task.resumeTaskId!));
    for (const task of resumeTasks) {
      const ongoingTask = ongoing.find((item) => item.taskId === task.resumeTaskId);
      if (!ongoingTask) {
        throw new ReconError("INVALID_RECON_ADJUDICATION", "续办裁定引用未知在途侦察");
      }
      if (task.requestId && task.requestId !== ongoingTask.requestId) {
        throw new ReconError("INVALID_RECON_ADJUDICATION", "续办裁定事项编号不一致");
      }
    }
    const planItems: FrozenReconItem[] = [...items];
    for (const task of resumeTasks) {
      const ongoingTask = ongoing.find((item) => item.taskId === task.resumeTaskId)!;
      planItems.push({ ...ongoingTask.item, id: ongoingTask.item.id });
    }
    const plans: TaskPlan[] = [];
    const planForResume = new Map<string, ReconTaskAdjudicationInput>();
    for (const task of resumeTasks) planForResume.set(task.resumeTaskId!, task);
    const usedResume = new Set<string>();
    for (const item of planItems) {
      let taskInput: import("./types.js").ReconTaskAdjudicationInput;
      if (item.kind === "recon" && planForResume.has(item.id)) {
        taskInput = planForResume.get(item.id)!;
        usedResume.add(item.id);
      } else if (items.some((frozenItem) => frozenItem.id === item.id)) {
        taskInput = resolvePlanTask(working, item, referee);
      } else {
        const ongoingTask = ongoing.find((candidate) => candidate.taskId === item.id)!;
        const resume = planForResume.get(ongoingTask.taskId);
        if (!resume) {
          // 未被本轮裁定处理的在途任务继续保留。
          continue;
        }
        taskInput = resume;
        usedResume.add(ongoingTask.taskId);
      }
      const plan = buildTaskPlan(working, item, taskInput, {
        openingHour,
        closingHour,
        deadlineHour: referee.deadlineHour,
        decisionEffectiveHour,
        rules,
      });
      if (!items.some((frozenItem) => frozenItem.id === item.id)) {
        plan.resolvedOngoing = item.id;
      }
      plans.push(plan);
    }
    const existingOccupancy = occupancyOfOngoing(ongoing, openingHour, resumedIds);
    const commitments = plans.filter((plan) => plan.resourceUse.minutes >= 0).map(commitmentForPlan);
    assertResourceConflicts(
      working,
      commitments,
      existingOccupancy,
      availableSorties ?? undefined,
    );
    // 同时验证冻结事项的静态计划资源（含未获裁定前的占用）。
    const frozenCheckItems = items.filter(
      (item) => !(item.force.supportFromSeat && !item.force.supportApproved),
    );
    if (frozenCheckItems.length > 0) {
      commitmentsFromItems(working, frozenCheckItems, {
        ...(availableSorties ? { availableSorties } : {}),
        existingOccupancy,
      });
    }

    const events: ReconEvent[] = [];
    const tasks: ReconTaskOutcome[] = [];
    const deliveries: ReconDeliveryRecord[] = [];
    const newOngoing: ReconOngoingTask[] = ongoing.filter(
      (task) => !usedResume.has(task.taskId),
    );
    const applyExecutionPositions = (plan: TaskPlan): void => {
      for (const execution of plan.executions) {
        if (!execution.position) continue;
        for (const unitId of execution.unitIds) {
          const unit = working.units[unitId];
          if (unit) unit.location = { ...execution.position };
          const entity = working.deployments?.entities.find(
            (item) => item.id === unitId || item.formationNodeId === unit?.formationNodeId,
          );
          if (entity) entity.location = { ...execution.position };
        }
      }
    };
    for (const plan of plans) {
      applyExecutionPositions(plan);
      const processed = processTaskObservations(working, plan, {
        openingHour,
        decisionEffectiveHour,
        events,
      });
      deliveries.push(...processed.deliveries);
      const carried = plan.carried
        ? {
            ...plan.carried,
            pendingReportIds: processed.pendingReportIds,
          }
        : undefined;
      if (carried) {
        const originalOngoing = ongoing.find((task) => task.taskId === plan.item.id);
        const carriedItem: FrozenReconItem = {
          ...plan.item,
          constraints: {
            ...plan.item.constraints,
            startHour: closingHour,
            endHour: carried.expiresAtHour,
            allowCrossRound: true,
            allowCrossDeadline: true,
          },
        };
        newOngoing.push({
          taskId: originalOngoing?.taskId ?? plan.item.id,
          requestId: originalOngoing?.requestId ?? plan.item.id,
          campaignId,
          turn: openingHour,
          seat: plan.item.seat,
          side: plan.item.side,
          item: structuredClone(carriedItem),
          remainingMinutes: carried.remainingMinutes,
          resumeAtHour: carried.resumeAtHour,
          expiresAtHour: carried.expiresAtHour,
          actualCoverage: structuredClone(plan.actualCoverage),
          coveredFraction: plan.coveredFraction,
          observations: structuredClone(processed.outcomes),
          ...(plan.observationPositions
            ? { observationPositions: structuredClone(plan.observationPositions) }
            : {}),
          pendingReportIds: [...carried.pendingReportIds],
          authorizationVersion: 1,
          settledThroughHour: closingHour,
          ...(plan.executions.some((execution) => execution.position)
            ? {
                actualPosition: {
                  ...plan.executions
                    .slice()
                    .reverse()
                    .find((execution) => execution.position)!.position!,
                },
              }
            : plan.item.force.unitIds[0] && working.units[plan.item.force.unitIds[0]!]?.location
              ? { actualPosition: { ...working.units[plan.item.force.unitIds[0]!]!.location } }
              : {}),
          remainingResources: {
            airSorties: plan.resourceUse.air.reduce((sum, item) => sum + item.effectiveSorties, 0),
          },
        });
      }
      const outcome: ReconTaskOutcome = {
        requestId: plan.item.id,
        taskId: plan.item.id,
        seat: plan.item.seat,
        side: plan.item.side,
        kind: plan.item.kind,
        ...(plan.item.method ? { method: plan.item.method } : {}),
        ...(plan.item.purpose ? { purpose: plan.item.purpose } : {}),
        ...(plan.item.priority !== undefined ? { priority: plan.item.priority } : {}),
        status: plan.status,
        ...(plan.reason ? { reason: plan.reason } : {}),
        ...(plan.item.area ? { requestArea: structuredClone(plan.item.area) } : {}),
        actualCoverage: structuredClone(plan.actualCoverage),
        coveredFraction: plan.coveredFraction,
        uncovered: plan.coveredFraction < 0.999,
        negativeFinding:
          plan.coveredFraction > 0 && processed.reportVersionIds.length === 0,
        executions: plan.executions.map((execution) => ({
          unitIds: [...execution.unitIds],
          air: execution.air.map((air) => ({ ...air })),
          startHour: execution.startHour,
          endHour: execution.endHour,
          ...(execution.position ? { position: { ...execution.position } } : {}),
        })),
        ...(plan.observationPositions
          ? { observationPositions: structuredClone(plan.observationPositions) }
          : {}),
        observations: processed.outcomes,
        reverseObservationIds: processed.reverseIds,
        resourceUse: structuredClone(plan.resourceUse),
        deliveries: [...processed.deliveries],
        reportVersionIds: [...processed.reportVersionIds],
        ...(plan.taskInput.basis ? { basis: plan.taskInput.basis.slice(0, 500) } : {}),
        ...(carried ? { carried } : {}),
        ...(plan.resolvedOngoing ? { fromCarriedTask: true } : {}),
      };
      tasks.push(outcome);
      events.push({
        type: "recon-task",
        phase: "recon",
        startHour: plan.resourceUse.startHour ?? openingHour,
        endHour: plan.resourceUse.endHour ?? openingHour,
        summary: {
          taskId: plan.item.id,
          status: plan.status,
          coveredPercent: Math.round(plan.coveredFraction * 100),
          reports: processed.reportVersionIds.length,
        },
      });
    }
    const natural = processNaturalObservations(
      working,
      referee,
      decisionEffectiveHour,
      openingHour,
      closingHour,
      events,
    );
    for (const delivery of natural.deliveries) deliveries.push(delivery);
    working.recon = { schemaVersion: 1, ongoingTasks: newOngoing };
    collectDueDeliveries(working, deliveries, openingHour, decisionEffectiveHour);
    const resourceSummary: ReconResourceSummary = {
      unitOccupancy: tasks.flatMap((task) => task.resourceUse.unitOccupancy),
      airUse: tasks.flatMap((task) => task.resourceUse.air),
      effectiveAirSortiesBySide: { red: 0, blue: 0 },
      consumedShareIds: [...new Set(tasks.flatMap((task) => task.resourceUse.air.map((air) => air.shareId)))],
      totalMinutes: tasks.reduce((sum, task) => sum + task.resourceUse.minutes, 0),
    };
    for (const task of tasks) {
      resourceSummary.effectiveAirSortiesBySide.red +=
        task.resourceUse.effectiveAirSortiesBySide.red;
      resourceSummary.effectiveAirSortiesBySide.blue +=
        task.resourceUse.effectiveAirSortiesBySide.blue;
    }
    const result: ReconResult = {
      campaignId,
      openingHour,
      closingHour,
      deadlineHour: referee.deadlineHour,
      decisionEffectiveHour,
      openingDigest: digestOf(openingState),
      reconOrdersDigest: frozenRecon.digest,
      refereeDigest: digestOf(referee),
      rulesDigest: digestOf(rules),
      tasks,
      naturalObservations: natural.outcomes,
      resourceSummary,
      deliveries,
      events,
      stateAfter: working,
    };
    logger?.info("recon.phase.complete", {
      ...logBase,
      result: "ok",
      durationMs: performance.now() - started,
      counts: resultCounts(tasks, deliveries),
    });
    return result;
  } catch (error) {
    const safe =
      error instanceof ReconError
        ? error
        : new ReconError("INVALID_RECON_ADJUDICATION", "侦察裁定输入无效");
    logger?.warn("recon.failed", {
      ...logBase,
      result: "failed",
      durationMs: performance.now() - started,
      errorCode: safe.code,
      counts: { officialStateChanged: false },
    });
    throw safe;
  }
}
