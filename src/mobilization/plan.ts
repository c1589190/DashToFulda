import { performance } from "node:perf_hooks";
import { TrialError } from "../simulation/errors.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { normalizeMobilizationFile, normalizeMobilizationPlan } from "./normalize.js";
import { cloneStock, emptyStock, parseRatio } from "./stock.js";
import { gapStock } from "./progress.js";
import { logFailure, type MobilizationOptions } from "./log.js";
import { nodeAllocations, statusForPlan, stockGapZero } from "./nodes.js";
import { validateCurve } from './curve.js';
import type {
  MobilizationFile,
  MobilizationNodeState,
  MobilizationNodeStatus,
  MobilizationPlan,
  MobilizationState,
} from "./types.js";

export function initializeMobilizationState(
  state: CampaignState,
  source: MobilizationFile | { plans?: unknown[]; planVersion?: string } | MobilizationPlan[] | unknown,
  options: MobilizationOptions = {},
): MobilizationState {
  const started = performance.now();
  try {
    const rawFile = Array.isArray(source) ? { schemaVersion: 1, planVersion: options.planVersion ?? "unversioned", plans: source } : source;
    const file = normalizeMobilizationFile(rawFile);
    const planVersion = options.planVersion ?? file.planVersion;
    const plans = file.plans.map((plan) => normalizeMobilizationPlan(plan, planVersion));
    const nodes: Record<string, MobilizationNodeState> = {};
    const ownerByNode = new Map<string, string>();
    let approvedCount = 0;
    for (const plan of plans) {
      if (plan.approval !== "approved") continue;
      if (plan.issueCurve !== undefined) validateCurve(plan.issueCurve);
      approvedCount += 1;
      const side =
        plan.side ??
        state.formations.nodes.find((node) => node.id === plan.nodeId)?.side ??
        Object.values(state.units).find((unit) => unit.formationNodeId === plan.nodeId)?.side;
      if (!side) {
        throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 缺少阵营`, {
          missing: [`plans.${plan.planId}.side`],
        });
      }
      const allocations = nodeAllocations(state, plan);
      const gapZero = allocations.every((item) => stockGapZero(item.arrived, item.target));
      const statusInfo = statusForPlan(plan, gapZero);
      for (const allocation of allocations) {
        const existingOwner = ownerByNode.get(allocation.nodeId);
        if (existingOwner && existingOwner !== plan.planId) {
          throw new TrialError("NEEDS_RULING", "summary", `动员计划节点范围重叠：${allocation.nodeId}`, {
            missing: [`plans.${allocation.nodeId}.owner`],
            details: { nodeId: allocation.nodeId, planIds: [existingOwner, plan.planId] },
          });
        }
        ownerByNode.set(allocation.nodeId, plan.planId);
        const normalSeconds =
          plan.normalHours !== undefined && Number.isFinite(plan.normalHours) && plan.normalHours > 0
            ? Math.round(plan.normalHours * 3600)
            : 0;
        const gap = gapStock(allocation.arrived, allocation.target);
        const complete = gapZero || statusInfo.status === "completed";
        const status: MobilizationNodeStatus = complete
          ? "completed"
          : statusInfo.status === "terminated"
            ? "terminated"
            : statusInfo.status === "active"
              ? "active"
              : "pending";
        const firstStartedHour =
          status === "completed" ? plan.orderedHour ?? undefined : statusInfo.firstStartedHour;
        const initial: MobilizationNodeState = {
          planId: plan.planId,
          planVersion: plan.planVersion,
          motherId: plan.motherId,
          nodeId: allocation.nodeId,
          side: side as Side,
          status,
          normalSeconds,
          ...(plan.issueCurve ? { issueCurve: plan.issueCurve } : {}),
          effectiveSeconds: complete ? normalSeconds : 0,
          initial: cloneStock(allocation.arrived),
          target: cloneStock(allocation.target),
          cumulativeIssued: complete ? cloneStock(gap) : emptyStock(),
          ...(firstStartedHour !== undefined ? { firstStartedHour } : {}),
          ...(complete
            ? { completionHour: firstStartedHour ?? 0, expectedCompletionHour: firstStartedHour ?? 0 }
            : firstStartedHour !== undefined
              ? { expectedCompletionHour: firstStartedHour + (normalSeconds / 3600) }
              : {}),
          ...(status === "terminated" ? { stopReason: "config-terminated" } : {}),
          ...(plan.arrivedEstimated ? { arrivedEstimated: true } : {}),
        };
        nodes[allocation.nodeId] = initial;
      }
    }
    const mobilization: MobilizationState = {
      schemaVersion: 1,
      planVersion,
      plans,
      nodes,
    };
    options.logger?.info("mobilization.loaded", {
      operation: "mobilization",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: state.hour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      durationMs: performance.now() - started,
      counts: {
        plans: plans.length,
        approvedPlans: approvedCount,
        nodes: Object.keys(nodes).length,
        active: Object.values(nodes).filter((item) => item.status === "active").length,
        pending: Object.values(nodes).filter((item) => item.status === "pending").length,
      },
    });
    return mobilization;
  } catch (error) {
    logFailure(options.logger, error, options, started);
    throw error;
  }
}

export function attachMobilizationFile(
  state: CampaignState,
  raw: unknown,
  options: MobilizationOptions = {},
): MobilizationState {
  const mobilization = initializeMobilizationState(state, raw, options);
  state.mobilization = mobilization;
  return mobilization;
}

export function ensureMobilizationState(
  state: CampaignState,
  options: MobilizationOptions = {},
): MobilizationState | undefined {
  if (!state.mobilization) return undefined;
  const existing = state.mobilization;
  if (existing.nodes && Object.keys(existing.nodes).length > 0) return existing;
  state.mobilization = initializeMobilizationState(state, existing, {
    ...options,
    planVersion: options.planVersion ?? existing.planVersion,
  });
  return state.mobilization;
}

export function mobilizationPlanDigestInput(state: CampaignState): unknown {
  if (!state.mobilization) return undefined;
  return {
    planVersion: state.mobilization.planVersion,
    plans: state.mobilization.plans.map((plan) => ({
      planId: plan.planId,
      planVersion: plan.planVersion,
      motherId: plan.motherId,
      nodeId: plan.nodeId,
      approval: plan.approval,
      ...(plan.issueCurve ? { issueCurve: plan.issueCurve, normalHours: plan.normalHours } : {}),
    })),
  };
}

export function parseMobilizationRatio(raw: unknown): number | undefined {
  return parseRatio(raw);
}
