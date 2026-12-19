import assert from "node:assert/strict";
import type { CampaignState } from "../src/model/campaign.js";
import type { FrozenOrders, OrderAction, OrderCandidate } from "../src/orders/types.js";
import { freezeOrders } from "../src/orders/freeze.js";
import { activeSeats, type SeatId } from "../src/model/types.js";
import { buildMobilizationState, mobilizationReferee } from "./mobilization-helpers.js";
import { attachReforgerPlan } from "../src/reforger/plan.js";
import { runTrial } from "../src/simulation/trial.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { ReforgerPlan, ReforgerRecipientPlan } from "../src/reforger/types.js";

export function makePlan(overrides: Partial<ReforgerPlan> = {}): ReforgerPlan {
  const sites = Array.from({ length: 5 }, (_, index) => ({
    id: `s${index + 1}`,
    name: `Site ${index + 1}`,
    town: `Town ${index + 1}`,
    region: "test",
    location: { lat: 50 + index * 0.1, lon: 9 + index * 0.1 },
    locationAccuracy: "approximate" as const,
    warehouseCount: 12,
    weight: 1,
    weightBasis: "documented" as const,
    era: "1980",
    estimate: true,
    selectable: true,
    evidence: { title: "synthetic test" },
  }));
  const recipients: ReforgerRecipientPlan[] = [
    {
      unitId: "ua",
      name: "Unit A",
      side: "blue",
      groupId: "g",
      nodeId: "ua",
      targetNodeId: "ua",
      arrivalHour: 10,
      refitEndHour: 40,
      assemblyHour: 44,
      availableHour: 44,
      airliftDeliveryHour: 44,
      target: { tank: 100 },
      channels: { carried: {}, prepositioned: { tank: 100 }, airlift: {} },
      location: { lat: 50, lon: 9 },
    },
    {
      unitId: "ub",
      name: "Unit B",
      side: "blue",
      groupId: "g",
      nodeId: "ub",
      targetNodeId: "ub",
      arrivalHour: 20,
      refitEndHour: 40,
      assemblyHour: 44,
      availableHour: 44,
      airliftDeliveryHour: 44,
      target: { tank: 100 },
      channels: { carried: {}, prepositioned: { tank: 100 }, airlift: {} },
      location: { lat: 50.1, lon: 9.1 },
    },
  ];
  return {
    schemaVersion: 1,
    planVersion: "reforger-test-v1",
    coverageRatio: 1.2,
    coverageBasisPoints: 12000,
    era: "1980",
    estimate: true,
    modelClassification: { tank: "prepositioned" },
    sites,
    groups: [{ groupId: "g", side: "blue", siteIds: sites.map((site) => site.id), recipientIds: ["ua", "ub"] }],
    recipients,
    alliedReceivers: [{ nodeId: "ally", name: "Allied Receiver", side: "blue" }],
    ...overrides,
  };
}

export function makeState(plan: ReforgerPlan = makePlan(), hour = 0): CampaignState {
  const state = buildMobilizationState({
    campaignId: "reforger-test",
    hour,
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "blue-command", parent_id: "theater", side: "blue", personnel: 0 },
      { id: "ua", parent_id: "blue-command", side: "blue", personnel: 100 },
      { id: "ub", parent_id: "blue-command", side: "blue", personnel: 100 },
      { id: "ally", parent_id: "blue-command", side: "blue", personnel: 100 },
    ],
    deployments: [{ id: "ally", formationNodeId: "ally", side: "blue" }],
  });
  attachReforgerPlan(state, plan);
  return state;
}

export function ordersWithActions(
  state: CampaignState,
  actionsBySeat: Partial<Record<SeatId, OrderAction[]>> = {},
): FrozenOrders {
  const candidates: OrderCandidate[] = activeSeats(state.formations).map((seat) => {
    const actions = actionsBySeat[seat];
    const base = {
      id: `order-${seat}-${state.hour}`,
      campaignId: state.campaignId,
      turn: state.hour,
      seat,
      units: [] as string[],
      preparedBy: { id: `dm-${seat}`, role: "dm" as const, seat },
    };
    if (actions && actions.length > 0) {
      return { ...base, kind: "command" as const, actions: structuredClone(actions) };
    }
    return { ...base, kind: "hold" as const };
  });
  const confirmations = candidates.map((candidate) => ({
    candidateId: candidate.id,
    confirmedBy: candidate.preparedBy,
    decision: "confirm" as const,
  }));
  return freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates,
    confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
    state,
  });
}

export function runRound(
  state: CampaignState,
  referee: RefereeInput,
  options: {
    trialId?: string;
    orders?: FrozenOrders;
    logger?: import("../src/logging/logger.js").Logger;
  } = {},
) {
  const orders = options.orders ?? ordersWithActions(state);
  const result = runTrial(state, orders, referee, {
    trialId: options.trialId ?? `trial-${state.hour}`,
    ...(options.logger ? { logger: options.logger } : {}),
  });
  return { result, orders };
}

export function stepState(state: CampaignState, endHour: number) {
  const referee = mobilizationReferee(state);
  const { result } = runRound(state, referee, { trialId: `step-${state.hour}-${endHour}` });
  return result.candidateState;
}

export function depotRemaining(state: CampaignState, model?: string): number {
  let total = 0;
  for (const depot of Object.values(state.reforger?.depots ?? {})) {
    for (const [key, modelState] of Object.entries(depot.models)) {
      if (!model || key === model) total += modelState.remaining;
    }
  }
  return total;
}

export function assertConservation(state: CampaignState): void {
  for (const [siteId, depot] of Object.entries(state.reforger?.depots ?? {})) {
    for (const [model, item] of Object.entries(depot.models)) {
      assert.equal(
        item.initial,
        item.remaining + item.destroyed + item.alliedDrawn + item.reforgerIssued,
        `${siteId}/${model}`,
      );
      assert.ok(item.remaining >= 0 && item.destroyed >= 0 && item.alliedDrawn >= 0 && item.reforgerIssued >= 0);
      if (item.remaining === 0) assert.equal(item.residual, 0);
    }
  }
}
