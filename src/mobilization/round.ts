import { performance } from "node:perf_hooks";
import type { CampaignState } from "../model/campaign.js";
import { toGameSeconds } from "../simulation/r1-time.js";
import type { TimeWindow } from "../simulation/types.js";
import { cloneStock, emptyStock } from "./stock.js";
import { issueSeconds } from './curve.js';
import {
  applyStockDeltaToFormation,
  cumulativeIssuedFor,
  effectiveSecondsForInterval,
  stockDifference,
} from "./progress.js";
import { syncUnitProjection } from "../deployment/projection.js";
import { refitEndForNode } from "../reforger/guards.js";

const EPS = 1e-9;
import type {
  MobilizationActivationRecord,
  MobilizationIssue,
  MobilizationNodeRoundResult,
  MobilizationNodeState,
  MobilizationNodeStatus,
  MobilizationRoundResult,
  MobilizationRulingRecord,
  MobilizationStock,
  NodeRoundConfig,
  PrepareMobilizationOptions,
} from "./types.js";

export class MobilizationRuntime {
  readonly planVersion: string;
  readonly window: TimeWindow;
  readonly rulings: MobilizationRulingRecord[];
  readonly activations: MobilizationActivationRecord[];
  private readonly options: PrepareMobilizationOptions;
  private readonly openingNodes: Record<string, MobilizationNodeState>;
  private readonly current: Record<string, MobilizationNodeState>;
  private readonly configs: Map<string, NodeRoundConfig>;
  private readonly openStatus: Record<string, MobilizationNodeStatus>;
  private readonly firstCheckHour: number;
  private lastAppliedHour: number;
  private finalized: MobilizationRoundResult | undefined;
  private readonly issues: MobilizationIssue[] = [];

  constructor(params: {
    planVersion: string;
    window: TimeWindow;
    openingNodes: Record<string, MobilizationNodeState>;
    rulings: MobilizationRulingRecord[];
    activations: MobilizationActivationRecord[];
    configs: Map<string, NodeRoundConfig>;
    firstCheckHour: number;
    options: PrepareMobilizationOptions;
  }) {
    this.planVersion = params.planVersion;
    this.window = params.window;
    this.openingNodes = params.openingNodes;
    this.current = structuredClone(params.openingNodes);
    this.rulings = params.rulings;
    this.activations = params.activations;
    this.configs = params.configs;
    this.firstCheckHour = params.firstCheckHour;
    this.lastAppliedHour = params.window.startHour;
    this.options = params.options;
    this.openStatus = Object.fromEntries(
      Object.entries(params.openingNodes).map(([id, node]) => [id, node.status]),
    );
  }

  applyForReplayEvent(state: CampaignState, hour: number, phase = "summary"): void {
    const bounded = Math.min(hour, this.firstCheckHour);
    this.applyDueUpTo(state, bounded, phase);
  }

  applyDueUpTo(state: CampaignState, hour: number, phase = "summary"): void {
    if (!state.mobilization) return;
    const requestedSecond = toGameSeconds(hour);
    const lastSecond = toGameSeconds(this.lastAppliedHour);
    const effectiveHour = requestedSecond < lastSecond ? this.lastAppliedHour : hour;
    const start = performance.now();
    let progressed = 0;
    let completed = 0;
    let terminated = 0;
    let issuedPersonnel = 0;
    let issuedEquipment = 0;
    const changedNodes: string[] = [];
    let effectiveAppliedHour = effectiveHour;
    for (const nodeId of Object.keys(this.openingNodes).sort()) {
      const opening = this.openingNodes[nodeId]!;
      const current = this.current[nodeId]!;
      const config = this.configs.get(nodeId) ?? {
        reduction: 0,
        stopEventRefs: [],
        interferenceRefs: [],
      };
      const previousStatus = current.status;
      if (opening.status === "pending") {
        current.lastUpdatedHour = Math.min(effectiveHour, this.window.endHour);
        continue;
      }
      if (opening.status === "completed" || opening.status === "terminated") {
        current.status = opening.status;
        continue;
      }
      const windowEnd = Math.min(effectiveHour, this.window.endHour);
      const refitEnd = refitEndForNode(state, nodeId);
      const activeStart = Math.max(
        opening.firstStartedHour ?? this.window.startHour,
        this.window.startHour,
        refitEnd ?? Number.NEGATIVE_INFINITY,
      );
      if (
        refitEnd !== undefined &&
        opening.status === "active" &&
        opening.firstStartedHour !== undefined &&
        opening.firstStartedHour < refitEnd - EPS
      ) {
        current.firstStartedHour = refitEnd;
      }
      const capHour = Math.min(windowEnd, config.stopHour ?? Number.POSITIVE_INFINITY);
      const addedSeconds = effectiveSecondsForInterval(activeStart, capHour, config.reduction);
      const rawEffective = opening.effectiveSeconds + addedSeconds;
      const totalEffective = Math.min(rawEffective, Math.max(0, opening.normalSeconds));
      const desired = cumulativeIssuedFor(
        opening.initial,
        opening.target,
        issueSeconds(totalEffective, opening.normalSeconds, opening.issueCurve),
        opening.normalSeconds,
      );
      const delta = stockDifference(desired, current.cumulativeIssued);
      if (delta.personnel > 0 || Object.keys(delta.equipment).length > 0) {
        applyStockDeltaToFormation(state, nodeId, delta);
        current.cumulativeIssued = cloneStock(desired);
        progressed += 1;
        issuedPersonnel += delta.personnel;
        issuedEquipment += Object.values(delta.equipment).reduce((a, b) => a + b, 0);
        changedNodes.push(nodeId);
      }
      const complete = opening.normalSeconds <= 0 || rawEffective >= opening.normalSeconds;
      const stopped =
        !complete &&
        config.stopHour !== undefined &&
        toGameSeconds(effectiveHour) >= toGameSeconds(config.stopHour) - 1e-6;
      let status: MobilizationNodeStatus = complete ? "completed" : stopped ? "terminated" : "active";
      if (previousStatus === "completed" && status !== "completed") status = "completed";
      current.effectiveSeconds = totalEffective;
      current.status = status;
      if (status === "completed") {
        if (previousStatus !== "completed" || current.completionHour === undefined) {
          const needed = Math.max(0, opening.normalSeconds - opening.effectiveSeconds);
          const rate = 1 - config.reduction;
          const completionHour =
            opening.normalSeconds <= 0 || needed <= 0 || rate <= 0
              ? activeStart
              : Math.min(
                  windowEnd,
                  activeStart + needed / (rate * 3600),
                );
          current.completionHour = Math.max(activeStart, completionHour);
        }
        if (previousStatus !== "completed") completed += 1;
        current.expectedCompletionHour = current.completionHour;
      } else if (status === "terminated") {
        if (previousStatus !== "terminated") terminated += 1;
        current.stoppedAtHour = config.stopHour ?? effectiveHour;
        current.stopReason = config.stopReason ?? "direct-combat";
        current.stopEventRefs = [...new Set(config.stopEventRefs)];
        current.expectedCompletionHour = undefined;
      } else {
        const remaining = Math.max(0, opening.normalSeconds - totalEffective);
        current.expectedCompletionHour = effectiveHour + remaining / 3600;
      }
      current.lastReduction = config.reduction;
      current.lastInterference = config.reduction > 0;
      current.lastInterferenceEventRefs = [...new Set(config.interferenceRefs)];
      current.lastUpdatedHour = effectiveHour;
      state.mobilization.nodes[nodeId] = structuredClone(current);
      if (previousStatus !== status) changedNodes.push(nodeId);
      if (previousStatus !== "completed" && status === "completed") {
        this.options.logger?.info("mobilization.node.completed", {
          operation: "mobilization",
          result: "ok",
          campaignId: state.campaignId,
          gameHour: current.completionHour ?? effectiveHour,
          ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
          phase,
          counts: { nodes: 1 },
          debug: { nodeId },
        });
      } else if (previousStatus !== "terminated" && status === "terminated") {
        this.options.logger?.info("mobilization.node.terminated", {
          operation: "mobilization",
          result: "ok",
          campaignId: state.campaignId,
          gameHour: current.stoppedAtHour ?? effectiveHour,
          ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
          phase,
          counts: { nodes: 1 },
          debug: { nodeId },
        });
      }
    }
    if (changedNodes.length > 0) {
      const synced = syncUnitProjection(state);
      Object.assign(state, synced);
    }
    this.lastAppliedHour = Math.max(this.lastAppliedHour, effectiveHour);
    if (progressed > 0 || completed > 0 || terminated > 0) {
      this.options.logger?.info("mobilization.progress.settled", {
        operation: "mobilization",
        result: "ok",
        campaignId: state.campaignId,
        gameHour: effectiveAppliedHour,
        ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
        phase,
        durationMs: performance.now() - start,
        counts: {
          nodes: Object.keys(this.openingNodes).length,
          progressed,
          completed,
          terminated,
          issuedPersonnel,
          issuedEquipment,
        },
      });
    }
  }

  finalize(state: CampaignState, hour = this.window.endHour, phase = "summary"): MobilizationRoundResult {
    if (this.finalized) return this.finalized;
    this.applyDueUpTo(state, hour, phase);
    const nodeResults: MobilizationNodeRoundResult[] = [];
    const totals = {
      nodes: 0,
      active: 0,
      started: 0,
      progressed: 0,
      completed: 0,
      terminated: 0,
      issuedPersonnel: 0,
      issuedEquipment: 0,
    };
    for (const nodeId of Object.keys(this.openingNodes).sort()) {
      const opening = this.openingNodes[nodeId]!;
      const cur = this.current[nodeId]!;
      const config = this.configs.get(nodeId) ?? {
        reduction: 0,
        stopEventRefs: [],
        interferenceRefs: [],
      };
      const issuedThisRound = stockDifference(cur.cumulativeIssued, opening.cumulativeIssued);
      const result: MobilizationNodeRoundResult = {
        nodeId,
        planId: cur.planId,
        motherId: cur.motherId,
        side: cur.side,
        status: cur.status,
        previousStatus: opening.status,
        initial: cloneStock(opening.initial),
        target: cloneStock(opening.target),
        issuedThisRound,
        cumulativeIssued: cloneStock(cur.cumulativeIssued),
        effectiveSeconds: cur.effectiveSeconds,
        effectiveSecondsAdded: Math.max(0, cur.effectiveSeconds - opening.effectiveSeconds),
        reduction: config.reduction,
        interference: config.reduction > 0,
        ...((cur.firstStartedHour ?? opening.firstStartedHour) !== undefined
          ? { firstStartedHour: cur.firstStartedHour ?? opening.firstStartedHour }
          : {}),
        ...(cur.expectedCompletionHour !== undefined
          ? { expectedCompletionHour: cur.expectedCompletionHour }
          : {}),
        ...(cur.completionHour !== undefined ? { completionHour: cur.completionHour } : {}),
        ...(cur.stoppedAtHour !== undefined ? { stoppedAtHour: cur.stoppedAtHour } : {}),
        ...(cur.stopEventRefs ? { stopEventRefs: [...cur.stopEventRefs] } : {}),
        ...(cur.stopReason ? { stopReason: cur.stopReason } : {}),
      };
      nodeResults.push(result);
      totals.nodes += 1;
      if (cur.status === "active") totals.active += 1;
      if (result.previousStatus === "pending" && cur.status === "active") totals.started += 1;
      if (issuedThisRound.personnel > 0 || Object.keys(issuedThisRound.equipment).length > 0) {
        totals.progressed += 1;
      }
      if (cur.status === "completed" && result.previousStatus !== "completed") totals.completed += 1;
      if (cur.status === "terminated" && result.previousStatus !== "terminated") totals.terminated += 1;
      totals.issuedPersonnel += issuedThisRound.personnel;
      totals.issuedEquipment += Object.values(issuedThisRound.equipment).reduce((a, b) => a + b, 0);
    }
    this.finalized = {
      planVersion: this.planVersion,
      window: { ...this.window },
      nodes: nodeResults,
      rulings: structuredClone(this.rulings),
      activations: structuredClone(this.activations),
      issues: structuredClone(this.issues),
      totals,
    };
    this.options.logger?.info("mobilization.settled", {
      operation: "mobilization",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: hour,
      ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
      phase,
      counts: { ...totals, plans: state.mobilization?.plans.length ?? 0 },
    });
    return this.finalized;
  }
}
