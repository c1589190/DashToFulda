import { performance } from "node:perf_hooks";
import type { CampaignState } from "../model/campaign.js";
import { syncUnitProjection } from "../deployment/projection.js";
import { deriveLegacyDeployments } from "../deployment/deployments.js";
import { TrialError } from "../simulation/errors.js";
import type { OrderAction, FrozenOrders } from "../orders/types.js";
import type { R1RulingRecord, R1StrikeExtension } from "../simulation/r1-types.js";
import type { RefereeInput, StrikeInput, TimeWindow } from "../simulation/types.js";
import { applyStockDeltaToFormation } from "../mobilization/progress.js";
import { ensureReforgerState, validateReforgerState } from "./plan.js";
import { collectPreparedReforgerEvents, applyPreparedEvent, type PreparedReforgerEvent, type ReforgerEventContext } from "./events.js";
import { allocateByRemaining } from "./quota.js";
import { desiredFromSegment, refreshSegmentsAfterExternalChange } from "./segments.js";
import { reforgerGateAt } from "./guards.js";
import type {
  ReforgerAlliedDrawRecord,
  ReforgerDepotDamageRecord,
  ReforgerDepotRoundResult,
  ReforgerRecipientRoundResult,
  ReforgerRoundResult,
  ReforgerRecipientState,
  ReforgerSettlementRecord,
} from "./types.js";
import type { Logger } from "../logging/logger.js";

const EPS = 1e-9;

export interface PrepareReforgerOptions {
  logger?: Logger;
  trialId?: string;
  phase?: string;
  frozenOrders?: FrozenOrders;
  actionLookup?: Map<string, { decision: { seat: string }; action: OrderAction }>;
  rulings?: R1RulingRecord[];
  scheduled?: Array<{
    record: {
      eventId: string;
      type: string;
      effectiveHour: number;
      startHour: number;
      endHour: number;
      actionId?: string;
      payload?: Record<string, unknown>;
    };
    raw?: Record<string, unknown>;
  }>;
}

function typePriority(event: PreparedReforgerEvent): number {
  return event.type === "depotDamage" ? 0 : 1;
}

function roundHour(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function targetOf(recipient: ReforgerRecipientState, model: string): number {
  return recipient.target[model] ?? 0;
}

export class ReforgerRuntime {
  readonly planVersion: string;
  readonly window: TimeWindow;
  private readonly options: PrepareReforgerOptions;
  private readonly externalEvents: PreparedReforgerEvent[];
  private eventIndex = 0;
  private lastAppliedHour: number;
  private readonly opening: CampaignState;
  private readonly records: Array<ReforgerDepotDamageRecord | ReforgerAlliedDrawRecord> = [];
  private readonly settlements: ReforgerSettlementRecord[] = [];
  private readonly arrivals: Array<{ unitId: string; hour: number }> = [];
  private readonly refitCompleted: Array<{ unitId: string; hour: number; shortageReason?: string }> = [];
  private readonly airliftDeliveries: Array<{ unitId: string; hour: number; equipment: Record<string, number> }> = [];
  private finalized: ReforgerRoundResult | undefined;

  constructor(params: {
    planVersion: string;
    window: TimeWindow;
    opening: CampaignState;
    externalEvents: PreparedReforgerEvent[];
    options: PrepareReforgerOptions;
  }) {
    this.planVersion = params.planVersion;
    this.window = params.window;
    this.options = params.options;
    this.externalEvents = [...params.externalEvents].sort(
      (a, b) =>
        a.effectiveHour - b.effectiveHour ||
        typePriority(a) - typePriority(b) ||
        a.eventId.localeCompare(b.eventId),
    );
    this.lastAppliedHour = params.window.startHour;
    this.opening = structuredClone(params.opening);
  }

  applyForReplayEvent(state: CampaignState, hour: number, phase = "summary"): void {
    this.applyDueUpTo(state, hour, phase);
  }

  private logFailure(error: unknown, phase: string, started: number): void {
    if (!(error instanceof TrialError)) return;
    this.options.logger?.warn("reforger.failed", {
      operation: "reforger",
      result: "failed",
      campaignId: this.opening.campaignId,
      gameHour: this.lastAppliedHour,
      ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
      phase,
      durationMs: performance.now() - started,
      errorCode: error.code,
      counts: { officialStateChanged: false },
    });
  }

  applyDueUpTo(state: CampaignState, hour: number, phase = "summary"): void {
    if (!state.reforger) return;
    const started = performance.now();
    try {
      const target = Math.max(
        this.window.startHour,
        Math.min(this.window.endHour, hour),
      );
      if (target < this.lastAppliedHour - EPS) {
        return;
      }
      let guard = 0;
      while (guard < 10000) {
        guard += 1;
        const next = this.nextMilestone(state, target);
        if (next === undefined) break;
        this.processPoint(state, Math.max(this.window.startHour, next), phase);
      }
      this.settleIssuanceUpTo(state, target, phase);
      this.lastAppliedHour = Math.max(this.lastAppliedHour, target);
      validateReforgerState(state);
    } catch (error) {
      this.logFailure(error, phase, started);
      throw error;
    }
  }

  private nextMilestone(state: CampaignState, target: number): number | undefined {
    let next: number | undefined;
    const consider = (value: number): void => {
      if (value <= target + EPS && (next === undefined || value < next - EPS)) next = value;
    };
    const reforger = state.reforger!;
    for (const recipient of Object.values(reforger.recipients)) {
      if (!recipient.arrived) consider(recipient.arrivingHour);
      if (!recipient.refitComplete) consider(recipient.refitEndHour);
      if (!recipient.airlift.delivered && Object.keys(recipient.airlift.remaining).length > 0) {
        consider(recipient.airliftDeliveryHour);
      }
    }
    const event = this.externalEvents[this.eventIndex];
    if (event) consider(event.effectiveHour);
    return next;
  }

  private processPoint(state: CampaignState, time: number, phase: string): void {
    const pointTime = roundHour(time);
    this.settleIssuanceUpTo(state, pointTime, phase);
    const reforger = state.reforger!;
    // 1) arrivals and refit deadlines before same-time external events.
    for (const unitId of Object.keys(reforger.recipients).sort()) {
      const recipient = reforger.recipients[unitId]!;
      if (!recipient.arrived && pointTime >= recipient.arrivingHour - EPS) {
        this.arrive(state, recipient, pointTime, phase);
      }
    }
    for (const unitId of Object.keys(reforger.recipients).sort()) {
      const recipient = reforger.recipients[unitId]!;
      if (!recipient.refitComplete && pointTime >= recipient.refitEndHour - EPS) {
        recipient.refitComplete = true;
        const missing = Object.entries(recipient.target)
          .filter(([model, target]) => (recipient.issued[model] ?? 0) < target)
          .map(([model]) => model);
        if (missing.length > 0) {
          const group = reforger.plan.groups.find((item) => item.groupId === recipient.groupId);
          const stock = group
            ? Object.keys(recipient.target).reduce((sum, model) => {
                return (
                  sum +
                  group.siteIds.reduce(
                    (siteSum, siteId) =>
                      siteSum + (reforger.depots[siteId]?.models[model]?.remaining ?? 0),
                    0,
                  )
                );
              }, 0)
            : 0;
          recipient.shortageReason = stock === 0 ? "depot-empty" : "stock-shortage";
        }
        this.refitCompleted.push({
          unitId,
          hour: recipient.refitEndHour,
          ...(recipient.shortageReason ? { shortageReason: recipient.shortageReason } : {}),
        });
        this.options.logger?.info("reforger.refit_completed", {
          operation: "reforger",
          result: "ok",
          campaignId: state.campaignId,
          gameHour: recipient.refitEndHour,
          ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
          phase,
          counts: { recipients: 1, shortage: missing.length > 0 },
          debug: { unitId },
        });
      }
    }
    for (const unitId of Object.keys(reforger.recipients).sort()) {
      const recipient = reforger.recipients[unitId]!;
      if (
        !recipient.airlift.delivered &&
        Object.keys(recipient.airlift.remaining).length > 0 &&
        pointTime >= recipient.airliftDeliveryHour - EPS
      ) {
        this.deliverAirlift(state, recipient, pointTime, phase);
      }
    }
    // 2) same-time external events: depotDamage first, then alliedDraw; stable ID.
    const due: PreparedReforgerEvent[] = [];
    while (
      this.eventIndex < this.externalEvents.length &&
      this.externalEvents[this.eventIndex]!.effectiveHour <= pointTime + EPS
    ) {
      due.push(this.externalEvents[this.eventIndex]!);
      this.eventIndex += 1;
    }
    if (due.length > 0) {
      let changed = false;
      for (const event of due) {
        if (reforger.appliedEvents[event.eventId]) {
          this.options.logger?.info("reforger.event", {
            operation: "reforger",
            result: "duplicate",
            campaignId: state.campaignId,
            gameHour: event.effectiveHour,
            ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
            phase,
            counts: { events: 0, duplicate: 1 },
          });
          continue;
        }
        const outcome = applyPreparedEvent(state, event, { refreshSegments: false });
        if (outcome.record) {
          this.records.push(outcome.record);
          changed = true;
          if (outcome.record.type === "depotDamage") {
            this.options.logger?.info("reforger.depot_damaged", {
              operation: "reforger",
              result: outcome.status === "ignored" ? "ignored" : "ok",
              campaignId: state.campaignId,
              gameHour: event.effectiveHour,
              ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
              phase,
              counts: {
                depots: 1,
                models: outcome.record.deltas.length,
                destroyed: outcome.record.totals.destroyed,
              },
              debug: { unitId: event.depotId },
            });
          } else {
            this.options.logger?.info("reforger.allied_drawn", {
              operation: "reforger",
              result: "ok",
              campaignId: state.campaignId,
              gameHour: event.effectiveHour,
              ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
              phase,
              counts: { depots: 1, transferred: event.quantity ?? 0 },
              debug: { unitId: event.receivingNodeId ?? event.depotId },
            });
          }
        }
      }
      if (changed) refreshSegmentsAfterExternalChange(state, pointTime);
      if (due.some((event) => event.type === "alliedDraw")) {
        const receiverIds = new Set<string>();
        for (const record of this.records) {
          if (record.type === "alliedDraw" && record.effectiveHour <= pointTime + EPS) {
            receiverIds.add(record.receivingNodeId);
          }
        }
        for (const nodeId of receiverIds) {
          const node = state.formations.nodes.find((item) => item.id === nodeId);
          const unit = node
            ? Object.values(state.units).find(
                (item) => item.formationNodeId === nodeId,
              )
            : undefined;
          if (unit && node) {
            // Defer full projection reconciliation to battle boundaries; update direct
            // receiver stock so events at the same time see the transfer atomically.
            const record = [...this.records].reverse().find(
              (item) => item.type === "alliedDraw" && item.receivingNodeId === nodeId,
            );
            if (record && record.type === "alliedDraw") {
              unit.equipment[record.model] = (unit.equipment[record.model] ?? 0) + record.quantity;
            }
          } else {
            this.syncDeployedState(state);
          }
        }
      }
    }
  }

  private syncDeployedState(state: CampaignState): void {
    const synced = syncUnitProjection(state);
    Object.assign(state, synced);
  }

  private arrive(state: CampaignState, recipient: ReforgerRecipientState, time: number, phase: string): void {
    const reforger = state.reforger!;
    recipient.arrived = true;
    recipient.arrivedHour = recipient.arrivingHour;
    const node = state.formations.nodes.find((item) => item.id === recipient.nodeId);
    if (!node) throw new TrialError("UNKNOWN_UNIT", "summary", `返德者到达节点不存在：${recipient.nodeId}`);
    const parent = state.formations.nodes.find((item) => item.id === `${recipient.side}-command`);
    if (parent) node.parent_id = parent.id;
    node.metadata = {
      ...(node.metadata ?? {}),
      reinforcement: {
        hour: recipient.arrivingHour,
        recordedAt: time,
        phase: "personnel-arrived",
        reforger: true,
      },
    };
    delete node.metadata.offMap;
    state.commandAssignments[recipient.unitId] = `${recipient.side}:hq` as CampaignState["commandAssignments"][string];
    const planRecipient = reforger.plan.recipients.find((item) => item.unitId === recipient.unitId);
    if (!state.deployments) state.deployments = deriveLegacyDeployments(state.units);
    if (state.deployments) {
      const existing = state.deployments.entities.find(
        (entity) => entity.id === recipient.unitId || entity.formationNodeId === recipient.nodeId,
      );
      const location = planRecipient?.location ?? { lat: 50.5, lon: 9.5 };
      if (existing) {
        existing.location = { ...location };
        existing.side = recipient.side;
        existing.formationNodeId = recipient.nodeId;
      } else {
        state.deployments.entities.push({
          id: recipient.unitId,
          formationNodeId: recipient.nodeId,
          name: node.name ?? planRecipient?.name ?? recipient.unitId,
          side: recipient.side,
          kind: "formation",
          location: { ...location },
          source: "reforger",
          metadata: { arriveHour: recipient.arrivingHour, phase: "personnel-arrived" },
        });
      }
    }
    this.arrivals.push({ unitId: recipient.unitId, hour: recipient.arrivingHour });
    this.options.logger?.info("reforger.arrived", {
      operation: "reforger",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: recipient.arrivingHour,
      ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
      phase,
      counts: { arrivals: 1, prepositioned: 0 },
      debug: { unitId: recipient.unitId },
    });
    this.syncDeployedState(state);
  }

  private deliverAirlift(
    state: CampaignState,
    recipient: ReforgerRecipientState,
    time: number,
    phase: string,
  ): void {
    const delivered: Record<string, number> = {};
    for (const model of Object.keys(recipient.airlift.remaining).sort()) {
      const amount = recipient.airlift.remaining[model] ?? 0;
      if (amount <= 0) {
        delete recipient.airlift.remaining[model];
        continue;
      }
      const distribution = nodeDistributionForAirlift(recipient, model, amount);
      for (const [nodeId, count] of Object.entries(distribution)) {
        if (count <= 0) continue;
        applyStockDeltaToFormation(state, nodeId, {
          personnel: 0,
          equipment: { [model]: count },
        });
      }
      delivered[model] = amount;
      recipient.airlift.remaining[model] = 0;
    }
    recipient.airlift.delivered = true;
    recipient.airlift.deliveredHour = time;
    this.airliftDeliveries.push({
      unitId: recipient.unitId,
      hour: recipient.airliftDeliveryHour,
      equipment: delivered,
    });
    this.options.logger?.info("reforger.airlift_delivered", {
      operation: "reforger",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: recipient.airliftDeliveryHour,
      ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
      phase,
      counts: {
        models: Object.keys(delivered).length,
        equipment: Object.values(delivered).reduce((sum, value) => sum + value, 0),
      },
      debug: { unitId: recipient.unitId },
    });
    if (recipient.arrived) {
      const unit = state.units[recipient.unitId];
      if (unit && unit.formationNodeId === recipient.nodeId) {
        for (const [model, amount] of Object.entries(delivered)) {
          if (amount <= 0) continue;
          unit.equipment[model] = (unit.equipment[model] ?? 0) + amount;
        }
      } else {
        this.syncDeployedState(state);
      }
    }
  }

  private settleIssuanceUpTo(state: CampaignState, hour: number, phase: string): void {
    const reforger = state.reforger;
    if (!reforger) return;
    let issuedTotal = 0;
    let issuedRecipients = new Set<string>();
    let issuedModels = new Set<string>();
    const groupIds = new Set(Object.values(reforger.recipients).map((item) => item.groupId));
    for (const groupId of [...groupIds].sort()) {
      const group = reforger.plan.groups.find((item) => item.groupId === groupId);
      if (!group) continue;
      const recipients = Object.values(reforger.recipients)
        .filter((recipient) => recipient.groupId === groupId)
        .sort((a, b) => a.unitId.localeCompare(b.unitId));
      const models = new Set<string>();
      for (const recipient of recipients) {
        for (const model of Object.keys(recipient.segments)) models.add(model);
      }
      for (const model of [...models].sort()) {
        const pending: Array<{
          recipient: typeof recipients[number];
          oldIssued: number;
          newIssued: number;
          delta: number;
        }> = [];
        for (const recipient of recipients) {
          const segment = recipient.segments[model];
          if (!segment) continue;
          const oldIssued = recipient.issued[model] ?? 0;
          const target = recipient.target[model] ?? 0;
          const desired = Math.min(target, desiredFromSegment(segment, hour));
          const delta = Math.max(0, desired - oldIssued);
          if (delta > 0) {
            pending.push({ recipient, oldIssued, newIssued: oldIssued + delta, delta });
          }
        }
        if (pending.length === 0) continue;
        const totalDelta = pending.reduce((sum, item) => sum + item.delta, 0);
        const siteEntries = group.siteIds
          .map((siteId) => ({
            id: siteId,
            remaining: reforger.depots[siteId]?.models[model]?.remaining ?? 0,
          }))
          .filter((entry) => entry.remaining > 0);
        const aggregate = allocateByRemaining(totalDelta, siteEntries);
        const siteBudgets = { ...aggregate };
        const planned: Array<{
          recipient: typeof recipients[number];
          oldIssued: number;
          newIssued: number;
          deductions: Array<{ siteId: string; before: number; after: number; quantity: number }>;
        }> = [];
        for (const item of pending) {
          let need = item.delta;
          const deductions: Array<{ siteId: string; before: number; after: number; quantity: number }> = [];
          for (const siteId of group.siteIds) {
            if (need <= 0) break;
            const budget = siteBudgets[siteId] ?? 0;
            if (budget <= 0) continue;
            const take = Math.min(need, budget);
            const modelState = reforger.depots[siteId]!.models[model]!;
            const before = modelState.remaining;
            if (take > before) throw new TrialError("RESOURCE_CONFLICT", "summary", "返德者仓库扣减超出余量");
            siteBudgets[siteId] = budget - take;
            // 同刻按全组合并扣库：记录逐受领方分配视图，实际库存在循环后统一扣减一次。
            deductions.push({
              siteId,
              before: before - (aggregate[siteId] ?? 0) + budget,
              after: before - (aggregate[siteId] ?? 0) + budget - take,
              quantity: take,
            });
            need -= take;
          }
          if (need > 0) {
            throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者仓库余量不足：${groupId}/${model}`);
          }
          planned.push({
            recipient: item.recipient,
            oldIssued: item.oldIssued,
            newIssued: item.newIssued,
            deductions,
          });
        }
        for (const [siteId, quantity] of Object.entries(aggregate)) {
          if (quantity <= 0) continue;
          const modelState = reforger.depots[siteId]!.models[model]!;
          if (quantity > modelState.remaining) {
            throw new TrialError("RESOURCE_CONFLICT", "summary", "返德者仓库扣减超出余量");
          }
          modelState.remaining -= quantity;
          modelState.reforgerIssued += quantity;
          if (modelState.remaining === 0) modelState.residual = 0;
        }
        for (const item of planned) {
          const recipient = item.recipient;
          recipient.issued[model] = item.newIssued;
          const deltaTotal = item.newIssued - item.oldIssued;
          const nodeTargets = recipient.nodeTargets[model] ?? { [recipient.nodeId]: targetOf(recipient, model) };
          const previousNodeIssued = recipient.nodeIssued[model] ?? {};
          const nodeEntries = Object.entries(nodeTargets)
            .map(([nodeId, target]) => ({
              id: nodeId,
              remaining: Math.max(0, target - (previousNodeIssued[nodeId] ?? 0)),
            }))
            .filter((entry) => entry.remaining > 0);
          const nodeDelta =
            deltaTotal > 0
              ? allocateByRemaining(deltaTotal, nodeEntries)
              : {};
          const nextNodeIssued: Record<string, number> = { ...previousNodeIssued };
          for (const [nodeId, amount] of Object.entries(nodeDelta)) {
            if (amount <= 0) continue;
            applyStockDeltaToFormation(state, nodeId, {
              personnel: 0,
              equipment: { [model]: amount },
            });
            nextNodeIssued[nodeId] = (nextNodeIssued[nodeId] ?? 0) + amount;
          }
          if (deltaTotal > 0) recipient.nodeIssued[model] = nextNodeIssued;
          if (recipient.arrived) {
            const unit = state.units[recipient.unitId];
            if (unit && unit.formationNodeId === recipient.nodeId) {
              unit.equipment[model] = (unit.equipment[model] ?? 0) + (item.newIssued - item.oldIssued);
            } else {
              this.syncDeployedState(state);
            }
          }
          issuedTotal += item.newIssued - item.oldIssued;
          issuedRecipients.add(recipient.unitId);
          issuedModels.add(model);
          this.settlements.push({
            hour,
            recipientId: recipient.unitId,
            model,
            quantity: item.newIssued - item.oldIssued,
            depotDeductions: item.deductions,
            issuedBefore: item.oldIssued,
            issuedAfter: item.newIssued,
            nodeDelta: { ...nodeDelta },
          });
        }
      }
    }
    if (issuedTotal > 0) {
      this.options.logger?.info("reforger.issued", {
        operation: "reforger",
        result: "ok",
        campaignId: state.campaignId,
        gameHour: hour,
        ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
        phase,
        counts: {
          recipients: issuedRecipients.size,
          models: issuedModels.size,
          issued: issuedTotal,
        },
      });
    }
  }

  private currentStatus(recipient: ReforgerRecipientState, hour: number): string {
    if (hour < recipient.arrivingHour - EPS) return "off-map";
    if (hour < recipient.refitEndHour - EPS) return "refit";
    if (hour < recipient.assemblyHour - EPS) return "assembly";
    return "available";
  }

  finalize(state: CampaignState, hour = this.window.endHour, phase = "summary"): ReforgerRoundResult {
    if (this.finalized) return this.finalized;
    const started = performance.now();
    try {
      this.applyDueUpTo(state, hour, phase);
      const reforger = state.reforger!;
      validateReforgerState(state);
      const openingReforger = this.opening.reforger!;
      const recipients: ReforgerRecipientRoundResult[] = [];
      for (const unitId of Object.keys(reforger.recipients).sort()) {
        const current = reforger.recipients[unitId]!;
        const before = openingReforger.recipients[unitId]!;
        const issuedThisRound: Record<string, number> = {};
        for (const [model, issued] of Object.entries(current.issued)) {
          const delta = issued - (before.issued[model] ?? 0);
          if (delta !== 0) issuedThisRound[model] = delta;
        }
        const gate = reforgerGateAt(state, current, hour);
        recipients.push({
          unitId,
          status: this.currentStatus(current, hour),
          arrived: current.arrived,
          ...(current.arrivedHour !== undefined ? { arrivedHour: current.arrivedHour } : {}),
          refitComplete: current.refitComplete,
          assembled: hour >= current.assemblyHour - EPS,
          refitEndHour: current.refitEndHour,
          assemblyHour: current.assemblyHour,
          availableHour: current.availableHour,
          issuedThisRound,
          issued: { ...current.issued },
          target: { ...current.target },
          ...(current.shortageReason ? { shortageReason: current.shortageReason } : {}),
          mobilizationAllowed: gate.mobilizeAllowed,
          actionAllowed: gate.allowed,
        });
      }
      const depots: ReforgerDepotRoundResult[] = [];
      for (const siteId of Object.keys(reforger.depots).sort()) {
        const current = reforger.depots[siteId]!;
        const before = openingReforger.depots[siteId] ?? { siteId, models: {} };
        const destroyedThisRound: Record<string, number> = {};
        const alliedDrawnThisRound: Record<string, number> = {};
        const reforgerIssuedThisRound: Record<string, number> = {};
        const models: ReforgerDepotRoundResult["models"] = {};
        for (const model of Object.keys(current.models).sort()) {
          const modelState = current.models[model]!;
          const previous = before.models[model];
          models[model] = structuredClone(modelState);
          const destroyed = modelState.destroyed - (previous?.destroyed ?? 0);
          const drawn = modelState.alliedDrawn - (previous?.alliedDrawn ?? 0);
          const issued = modelState.reforgerIssued - (previous?.reforgerIssued ?? 0);
          if (destroyed > 0) destroyedThisRound[model] = destroyed;
          if (drawn > 0) alliedDrawnThisRound[model] = drawn;
          if (issued > 0) reforgerIssuedThisRound[model] = issued;
        }
        depots.push({ siteId, models, destroyedThisRound, alliedDrawnThisRound, reforgerIssuedThisRound });
      }
      const totals = {
        depots: depots.length,
        recipients: recipients.length,
        arrived: this.arrivals.length,
        issued: this.settlements.reduce((sum, item) => sum + item.quantity, 0),
        destroyed: this.records.reduce(
          (sum, record) => sum + (record.type === "depotDamage" ? record.totals.destroyed : 0),
          0,
        ),
        alliedDrawn: this.records.reduce(
          (sum, record) => sum + (record.type === "alliedDraw" ? record.quantity : 0),
          0,
        ),
        events: this.records.length,
      };
      this.finalized = {
        planVersion: this.planVersion,
        window: { ...this.window },
        arrivals: [...this.arrivals],
        refitCompleted: [...this.refitCompleted],
        airliftDeliveries: [...this.airliftDeliveries],
        events: structuredClone(this.records),
        settlements: structuredClone(this.settlements),
        recipients,
        depots,
        issues: [],
        totals,
      };
      this.options.logger?.info("reforger.settled", {
        operation: "reforger",
        result: "ok",
        campaignId: state.campaignId,
        gameHour: hour,
        ...(this.options.trialId ? { trialId: this.options.trialId } : {}),
        phase,
        durationMs: performance.now() - started,
        counts: { ...totals },
      });
      return this.finalized;
    } catch (error) {
      this.logFailure(error, phase, started);
      throw error;
    }
  }
}

function nodeDistributionForAirlift(
  recipient: ReforgerRecipientState,
  model: string,
  amount: number,
): Record<string, number> {
  const targets = recipient.airliftNodeTargets[model];
  if (!targets || Object.entries(targets).every(([, count]) => count <= 0)) {
    return amount > 0 ? { [recipient.nodeId]: amount } : {};
  }
  const weights = Object.entries(targets)
    .filter(([, count]) => count > 0)
    .map(([id, weight]) => ({ id, weight }));
  const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0);
  const output: Record<string, number> = {};
  let left = amount;
  if (totalWeight <= 0) return amount > 0 ? { [recipient.nodeId]: amount } : {};
  // distribute exactly by frozen node targets via largest remainder
  const fractions: Array<{ id: string; fraction: number; base: number }> = [];
  for (const item of weights) {
    const exact = (amount * item.weight) / totalWeight;
    const base = Math.floor(exact + 1e-12);
    output[item.id] = base;
    left -= base;
    fractions.push({ id: item.id, fraction: exact - base, base });
  }
  fractions.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
  let index = 0;
  while (left > 0 && fractions.length > 0) {
    output[fractions[index % fractions.length]!.id] += 1;
    left -= 1;
    index += 1;
  }
  return output;
}

export function prepareReforgerRound(
  state: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  options: PrepareReforgerOptions = {},
): ReforgerRuntime | undefined {
  const started = performance.now();
  try {
    const reforger = ensureReforgerState(state);
    if (!reforger) return undefined;
    const actionLookup =
      options.actionLookup ??
      new Map<string, { decision: { seat: string }; action: OrderAction }>();
    const scheduled = options.scheduled ?? [];
    const context: ReforgerEventContext = {
      state,
      window,
      rulings: options.rulings ?? [],
      frozenOrders: options.frozenOrders,
      actionLookup,
      strikes: (referee.strikes ?? []) as Array<StrikeInput & R1StrikeExtension>,
      interceptions: (referee.air?.interceptions ?? []) as unknown as Array<Record<string, unknown>>,
      airShares: (referee.air?.shares ?? []).map((share) => ({
        shareId: share.shareId,
        sorties: share.sorties,
      })),
    };
    const externalEvents = collectPreparedReforgerEvents(scheduled, context);
    const runtime = new ReforgerRuntime({
      planVersion: reforger.planVersion,
      window,
      opening: state,
      externalEvents,
      options,
    });
    options.logger?.info("reforger.prepared", {
      operation: "reforger",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: window.startHour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      durationMs: performance.now() - started,
      counts: {
        recipients: Object.keys(reforger.recipients).length,
        depots: Object.keys(reforger.depots).length,
        events: externalEvents.length,
      },
    });
    return runtime;
  } catch (error) {
    if (error instanceof TrialError) {
      options.logger?.warn("reforger.failed", {
        operation: "reforger",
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
