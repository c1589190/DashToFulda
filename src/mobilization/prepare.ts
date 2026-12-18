import { performance } from "node:perf_hooks";
import type { CampaignState } from "../model/campaign.js";
import { TrialError } from "../simulation/errors.js";
import { toGameSeconds } from "../simulation/r1-time.js";
import type { TimeWindow } from "../simulation/types.js";
import {
  expandScopeToPlanNodes,
  validateMobilizationRulings,
  type RoundEventReference,
} from "./adjudication.js";
import { extractMobilizationRulingInputs } from "./extract.js";
import { ensureMobilizationState } from "./plan.js";
import { startMobilizationPlan } from "./start.js";
import { MobilizationRuntime } from "./round.js";
import type {
  MobilizationActivationRecord,
  NodeRoundConfig,
  PrepareMobilizationOptions,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function numericHour(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function buildEventReferences(
  rawEvents: unknown[],
  referee: Record<string, unknown>,
  window: TimeWindow,
): RoundEventReference[] {
  const output: RoundEventReference[] = [];
  for (const item of rawEvents) {
    if (!isRecord(item)) continue;
    const eventId =
      (typeof item.eventId === "string" && item.eventId) ||
      (typeof item.id === "string" && item.id);
    if (!eventId) continue;
    const startHour = numericHour(item.startHour ?? item.effectiveHour ?? item.endHour, window.startHour);
    const endHour = numericHour(item.endHour ?? item.effectiveHour ?? item.startHour, startHour);
    const effectiveHour = typeof item.effectiveHour === "number" ? item.effectiveHour : undefined;
    output.push({ eventId, startHour, endHour, ...(effectiveHour !== undefined ? { effectiveHour } : {}) });
  }
  const ground = isRecord(referee.ground) ? referee.ground : undefined;
  if (Array.isArray(ground?.engagements)) {
    for (const item of ground.engagements) {
      if (!isRecord(item) || typeof item.id !== "string") continue;
      output.push({
        eventId: item.id,
        startHour: numericHour(item.startHour, window.startHour),
        endHour: numericHour(item.endHour, window.startHour),
      });
    }
  }
  if (Array.isArray(referee.strikes)) {
    for (const item of referee.strikes) {
      if (!isRecord(item) || typeof item.id !== "string") continue;
      const startHour = numericHour(item.startHour, window.startHour);
      const endHour = numericHour(item.endHour, startHour);
      const effective = numericHour(item.effectiveHour ?? endHour, endHour);
      output.push({ eventId: item.id, startHour, endHour, effectiveHour: effective });
    }
  }
  return output;
}

function extractActivations(
  referee: Record<string, unknown>,
  worksheet: Record<string, unknown>,
): unknown[] {
  const mobilization = isRecord(worksheet.mobilization) ? worksheet.mobilization : undefined;
  const output: unknown[] = [];
  for (const source of [
    mobilization?.activations,
    worksheet.mobilizationActivations,
    referee.mobilizationActivations,
  ]) {
    if (Array.isArray(source)) output.push(...source);
  }
  return output;
}

export function prepareMobilizationRound(
  state: CampaignState,
  referee: Record<string, unknown>,
  window: TimeWindow,
  options: PrepareMobilizationOptions = {},
): MobilizationRuntime | undefined {
  const started = performance.now();
  try {
    const mobilization = ensureMobilizationState(state, options);
    if (!mobilization) return undefined;
    options.logger?.info("mobilization.loaded", {
      operation: "mobilization",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: window.startHour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      counts: {
        plans: mobilization.plans.length,
        approvedPlans: mobilization.plans.filter((plan) => plan.approval === "approved").length,
        nodes: Object.keys(mobilization.nodes).length,
        active: Object.values(mobilization.nodes).filter((node) => node.status === "active").length,
        pending: Object.values(mobilization.nodes).filter((node) => node.status === "pending").length,
      },
    });
    const worksheet = isRecord(referee.r1) ? referee.r1 : {};
    const activations: MobilizationActivationRecord[] = [];
    for (const raw of extractActivations(referee, worksheet)) {
      const target =
        typeof raw === "string"
          ? raw
          : isRecord(raw)
            ? {
                ...(typeof raw.planId === "string" ? { planId: raw.planId } : {}),
                ...(typeof raw.nodeId === "string" ? { nodeId: raw.nodeId } : {}),
                ...(typeof raw.motherId === "string" ? { motherId: raw.motherId } : {}),
              }
            : undefined;
      if (!target) throw new TrialError("INVALID_RULING", "summary", "动员启动目标无效");
      const hour = isRecord(raw) && raw.hour !== undefined ? raw.hour : window.startHour;
      if (typeof hour !== "number" || !Number.isFinite(hour) || hour < window.startHour || hour > window.endHour) {
        throw new TrialError("INVALID_RULING", "summary", "动员启动时刻必须在当前回合内");
      }
      activations.push(...startMobilizationPlan(state, target, hour, options));
    }
    const activeNodes = Object.values(mobilization.nodes);
    if (activeNodes.length === 0) return undefined;
    const openingNodes = structuredClone(mobilization.nodes);
    const rawEvents = Array.isArray(worksheet.events)
      ? worksheet.events
      : Array.isArray(referee.events)
        ? referee.events
        : [];
    const eventRefs = buildEventReferences(rawEvents, referee, window);
    const rawRulings = extractMobilizationRulingInputs(referee, worksheet, rawEvents);
    const rulings = validateMobilizationRulings(state, rawRulings, eventRefs, window);
    const configs = new Map<string, NodeRoundConfig>();
    for (const nodeId of Object.keys(openingNodes).sort()) {
      configs.set(nodeId, { reduction: 0, stopEventRefs: [], interferenceRefs: [] });
    }
    const addStop = (nodeId: string, hour: number, eventRefs: string[], reason: string): void => {
      const config = configs.get(nodeId);
      if (!config) return;
      if (config.stopHour === undefined || hour < config.stopHour) {
        config.stopHour = hour;
        config.stopEventRefs = [...new Set(eventRefs)];
        config.stopReason = reason;
      } else if (Math.abs(hour - config.stopHour) < 1e-9) {
        config.stopEventRefs = [...new Set([...config.stopEventRefs, ...eventRefs])];
      }
    };
    for (const ruling of rulings) {
      if (ruling.stopHour === undefined) continue;
      for (const nodeId of ruling.nodeIds) {
        addStop(nodeId, ruling.stopHour, ruling.eventIds, "direct-combat");
      }
    }
    const ground = isRecord(referee.ground) ? referee.ground : undefined;
    if (Array.isArray(ground?.engagements)) {
      for (const raw of ground.engagements) {
        if (!isRecord(raw)) continue;
        if (raw.noMobilizationStop === true || raw.supportOnly === true || raw.rearSupport === true) continue;
        if (typeof raw.participation === "string" && /rear|support|后方|支援/.test(raw.participation)) continue;
        if (typeof raw.startHour !== "number" || !Number.isFinite(raw.startHour)) continue;
        if (
          toGameSeconds(raw.startHour) < toGameSeconds(window.startHour) ||
          toGameSeconds(raw.startHour) > toGameSeconds(window.endHour)
        ) {
          continue;
        }
        const eventId = typeof raw.id === "string" ? raw.id : undefined;
        const unitIds = [raw.attackerUnit, raw.defenderUnit].filter((item): item is string => typeof item === "string");
        const scope = new Set<string>();
        for (const unitId of unitIds) {
          const unit = state.units[unitId];
          if (!unit) continue;
          try {
            for (const nodeId of expandScopeToPlanNodes(state, [unit.formationNodeId])) scope.add(nodeId);
          } catch {
            // 未知编制节点由后续阶段给出正式错误。
          }
        }
        for (const nodeId of scope) {
          addStop(nodeId, raw.startHour, eventId ? [eventId] : [], "direct-combat");
        }
      }
    }
    const eventIndex = new Map(eventRefs.map((item) => [item.eventId, item]));
    for (const ruling of rulings) {
      if (ruling.reduction === undefined) continue;
      const eventStarts = ruling.eventIds
        .map((eventId) => eventIndex.get(eventId)?.startHour)
        .filter((value): value is number => typeof value === "number");
      const earliestEventStart = eventStarts.length > 0 ? Math.min(...eventStarts) : undefined;
      for (const nodeId of ruling.nodeIds) {
        const config = configs.get(nodeId);
        if (!config) continue;
        if (
          config.stopHour !== undefined &&
          earliestEventStart !== undefined &&
          toGameSeconds(earliestEventStart) >= toGameSeconds(config.stopHour) - 1e-6
        ) {
          continue;
        }
        config.reduction = Math.max(config.reduction, ruling.reduction);
        if (ruling.reduction > 0) {
          config.interferenceRefs = [...new Set([...config.interferenceRefs, ...ruling.eventIds])];
        }
      }
    }
    let firstCheckHour = window.endHour;
    if (Array.isArray(ground?.engagements)) {
      for (const raw of ground.engagements) {
        if (isRecord(raw) && typeof raw.startHour === "number" && Number.isFinite(raw.startHour)) {
          if (raw.startHour >= window.startHour && raw.startHour < firstCheckHour) {
            firstCheckHour = raw.startHour;
          }
        }
      }
    }
    if (Array.isArray(referee.strikes)) {
      for (const raw of referee.strikes) {
        if (!isRecord(raw)) continue;
        const hour = numericHour(raw.effectiveHour ?? raw.endHour ?? raw.startHour, window.endHour);
        if (hour >= window.startHour && hour < firstCheckHour) firstCheckHour = hour;
      }
    }
    options.logger?.info("mobilization.prepared", {
      operation: "mobilization",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: window.startHour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      durationMs: performance.now() - started,
      counts: {
        nodes: Object.keys(openingNodes).length,
        rulings: rulings.length,
        activations: activations.length,
        stoppedScopes: [...configs.values()].filter((item) => item.stopHour !== undefined).length,
      },
    });
    return new MobilizationRuntime({
      planVersion: mobilization.planVersion,
      window,
      openingNodes,
      rulings,
      activations,
      configs,
      firstCheckHour,
      options,
    });
  } catch (error) {
    if (error instanceof TrialError) {
      options.logger?.warn("mobilization.failed", {
        operation: "mobilization",
        result: "failed",
        campaignId: state.campaignId,
        gameHour: window.startHour,
        ...(options.trialId ? { trialId: options.trialId } : {}),
        ...(options.phase ? { phase: options.phase } : {}),
        durationMs: performance.now() - started,
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
    }
    throw error;
  }
}
