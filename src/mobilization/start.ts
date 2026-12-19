import { performance } from "node:perf_hooks";
import { TrialError } from "../simulation/errors.js";
import type { CampaignState } from "../model/campaign.js";
import { logFailure, type MobilizationOptions } from "./log.js";
import type { MobilizationActivationRecord } from "./types.js";
import { refitEndForNode } from "../reforger/guards.js";

export interface StartMobilizationTarget {
  planId?: string;
  nodeId?: string;
  motherId?: string;
}

export function startMobilizationPlan(
  state: CampaignState,
  target: string | StartMobilizationTarget,
  hour: number = state.hour,
  options: MobilizationOptions = {},
): MobilizationActivationRecord[] {
  const started = performance.now();
  try {
    if (!state.mobilization) {
      return [{
        planId: typeof target === "string" ? target : target.planId ?? target.nodeId ?? target.motherId ?? "unknown",
        hour,
        status: "ignored",
        reason: "not-configured",
      }];
    }
    const input: StartMobilizationTarget =
      typeof target === "string" ? { planId: target } : target;
    const identifiers = Object.entries(input);
    if (identifiers.length === 0 || identifiers.some(([, value]) => typeof value !== "string" || !value.trim())) {
      throw new TrialError("INVALID_RULING", "summary", "动员启动缺少有效目标");
    }
    const matches = state.mobilization.plans.filter(
      (item) =>
        (input.planId === undefined || item.planId === input.planId) &&
        (input.nodeId === undefined || item.nodeId === input.nodeId) &&
        (input.motherId === undefined || item.motherId === input.motherId),
    );
    if (matches.length > 1 || (matches.length === 0 && identifiers.length > 1)) {
      throw new TrialError("INVALID_RULING", "summary", "动员启动目标有歧义或标识冲突，请指定唯一计划");
    }
    const plan = matches[0];
    if (!plan) {
      throw new TrialError("NEEDS_RULING", "summary", "动员启动引用未知目标", {
        missing: [`mobilization.${typeof target === "string" ? target : JSON.stringify(target)}`],
      });
    }
    if (plan.approval !== "approved") {
      throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 尚未核定，不能启动`, {
        missing: [`plans.${plan.planId}.approval`],
        details: { planId: plan.planId, approval: plan.approval },
      });
    }
    if (!Number.isFinite(hour)) {
      throw new TrialError("INVALID_RULING", "summary", "动员启动时刻无效", {
        details: { planId: plan.planId, hour },
      });
    }
    const nodes = Object.values(state.mobilization.nodes)
      .filter((node) => node.planId === plan.planId)
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    if (nodes.length === 0) {
      throw new TrialError("NEEDS_RULING", "summary", `动员计划 ${plan.planId} 未展开到编制节点`, {
        missing: [`plans.${plan.planId}.nodes`],
      });
    }
    const records: MobilizationActivationRecord[] = [];
    for (const node of nodes) {
      const refitEnd = refitEndForNode(state, node.nodeId);
      if (refitEnd !== undefined && hour < refitEnd - 1e-9) {
        throw new TrialError("INVALID_RULING", "summary", `换装未结束，不能提前动员：${plan.planId}`, {
          details: { planId: plan.planId, nodeId: node.nodeId, hour, refitEndHour: refitEnd },
        });
      }
      if (node.status === "active" || node.status === "completed" || node.status === "terminated") {
        records.push({
          planId: plan.planId,
          nodeId: node.nodeId,
          hour,
          status: "duplicate",
          reason: node.status,
          ...(node.firstStartedHour !== undefined ? { firstStartedHour: node.firstStartedHour } : {}),
        } as MobilizationActivationRecord);
        continue;
      }
      node.firstStartedHour = hour;
      node.status = "active";
      node.expectedCompletionHour = hour + node.normalSeconds / 3600;
      node.lastUpdatedHour = hour;
      plan.orderedHour = plan.orderedHour ?? hour;
      records.push({ planId: plan.planId, nodeId: node.nodeId, hour, status: "activated" });
    }
    options.logger?.info("mobilization.started", {
      operation: "mobilization",
      result: records.some((item) => item.status === "activated") ? "ok" : "ignored",
      campaignId: state.campaignId,
      gameHour: hour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      durationMs: performance.now() - started,
      counts: {
        planId: plan.planId,
        nodes: nodes.length,
        activated: records.filter((item) => item.status === "activated").length,
        duplicates: records.filter((item) => item.status === "duplicate").length,
      } as Record<string, string | number | boolean>,
      debug: { unitId: plan.nodeId },
    });
    return records;
  } catch (error) {
    logFailure(options.logger, error, options, started);
    throw error;
  }
}
