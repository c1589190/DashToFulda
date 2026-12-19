import type { CampaignState } from "../src/model/campaign.js";
import type { DeploymentDocument } from "../src/deployment/types.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import { attachMobilizationFile } from "../src/mobilization/plan.js";
import { freezeOrders, type FrozenOrders } from "../src/orders/index.js";
import { activeSeats, type SeatId } from "../src/model/types.js";
import { digestOf } from "../src/storage/digest.js";
import { runTrial } from "../src/simulation/trial.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { R1Rules } from "../src/simulation/r1-types.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";

export const R1_RULES: R1Rules = {
  version: "R1",
  roundMinutes: 240,
  air: {
    baseRate: { red: 0.5, blue: 0.5 },
    weatherBadMultiplier: 0.8,
    idleSupportFactor: 0.7,
    closeSupportStepSorties: 10,
    closeSupportStepBonus: 0.1,
    closeSupportCap: 0.3,
    repairLightHours: 4,
    repairHeavyHours: 8,
    mainBaseFloor: 0.1,
  },
  initialSuperiority: { fulda: "contested", northag: "contested" },
  initialSupportCoefficients: {
    red: { fulda: 1, northag: 1 },
    blue: { fulda: 1, northag: 1 },
  },
  ground: { contactKm: 30 },
};

export interface NodeSpec {
  id: string;
  parent_id: string | null;
  personnel: number;
  equipment?: Record<string, number>;
  side?: "red" | "blue";
}

export interface DeploymentSpec {
  id?: string;
  formationNodeId: string;
  side?: "red" | "blue";
  location?: { lon: number; lat: number };
}

export function buildMobilizationState(options: {
  nodes: NodeSpec[];
  deployments: DeploymentSpec[];
  plan?: MobilizationPlan;
  plans?: MobilizationPlan[];
  hour?: number;
  campaignId?: string;
  commandAssignments?: Record<string, SeatId>;
}): CampaignState {
  const root = options.nodes.find((node) => node.parent_id === null);
  if (!root) throw new Error("sample requires root node");
  const sideOf = (node: NodeSpec, nodes: NodeSpec[]): "red" | "blue" | undefined => {
    if (node.side) return node.side;
    const parent = nodes.find((item) => item.id === node.parent_id);
    return parent ? sideOf(parent, nodes) : undefined;
  };
  const formations = {
    schemaVersion: 2,
    root_id: root.id,
    nodes: options.nodes.map((node) => ({
      id: node.id,
      parent_id: node.parent_id,
      name: node.id,
      ...(sideOf(node, options.nodes) ? { side: sideOf(node, options.nodes) } : {}),
      direct: {
        personnel: { status: "known" as const, value: node.personnel },
        equipment: Object.fromEntries(
          Object.entries(node.equipment ?? {}).map(([model, value]) => [
            model,
            { status: "known" as const, value },
          ]),
        ),
      },
    })),
  };
  const deployments: DeploymentDocument = {
    schemaVersion: 1,
    entities: options.deployments.map((deployment) => ({
      id: deployment.id ?? deployment.formationNodeId,
      name: deployment.id ?? deployment.formationNodeId,
      side:
        deployment.side ??
        options.nodes.find((node) => node.id === deployment.formationNodeId)?.side ??
        "blue",
      kind: "formation" as const,
      formationNodeId: deployment.formationNodeId,
      location: deployment.location ?? { lon: 9.9, lat: 50.6 },
      source: "explicit",
    })),
  };
  const assignments: Record<string, SeatId> = {
    ...Object.fromEntries(
      options.nodes.map((node) => [
        node.id,
        `${sideOf(node, options.nodes) ?? "blue"}:fulda` as SeatId,
      ]),
    ),
    ...(options.commandAssignments ?? {}),
  };
  const state: CampaignState = {
    campaignId: options.campaignId ?? "mobilization-sample",
    hour: options.hour ?? 0,
    formations,
    commandAssignments: assignments,
    deployments,
    units: {},
    airbases: {},
  };
  const projected = syncUnitProjection(state);
  for (const unit of Object.values(projected.units)) {
    const raw = unit as unknown as Record<string, unknown>;
    raw.initialCombatPower = 100;
    raw.baseCombatPower = 100;
    raw.currentCombatPower = 100;
    raw.morale = "high";
    raw.equipmentWeights = { tank: 3, apc: 1, artillery: 2 };
  }
  Object.assign(state, projected);
  const plans = options.plans ?? (options.plan ? [options.plan] : []);
  if (plans.length > 0) {
    attachMobilizationFile(state, {
      schemaVersion: 1,
      planVersion: plans[0]?.planVersion ?? "test-plan-v1",
      plans,
    });
  }
  return state;
}

export function holdOrders(state: CampaignState): FrozenOrders {
  const candidates = activeSeats(state.formations).map((seat) => ({
    id: `hold-${seat}`,
    campaignId: state.campaignId,
    turn: state.hour,
    seat,
    kind: "hold" as const,
    units: [],
    preparedBy: { id: `dm-${seat}`, role: "dm" as const, seat },
  }));
  const confirmations = candidates.map((candidate) => ({
    candidateId: candidate.id,
    confirmedBy: { id: `dm-${candidate.seat}`, role: "dm" as const, seat: candidate.seat },
    decision: "confirm" as const,
  }));
  return freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates,
    confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
}

export function mobilizationReferee(
  state: CampaignState,
  options: {
    events?: unknown[];
    rulings?: unknown[];
    engagements?: unknown[];
    strikes?: unknown[];
    activations?: unknown[];
    worksheet?: Record<string, unknown>;
  } = {},
): RefereeInput {
  const r1: Record<string, unknown> = {
    events: options.events ?? [],
    rulings: [],
    ...(options.rulings
      ? { mobilizationRulings: options.rulings }
      : {}),
    ...(options.activations
      ? { mobilization: { activations: options.activations } }
      : {}),
    ...(options.worksheet ?? {}),
  };
  return {
    turn: state.hour,
    targetTurn: state.hour + 4,
    synthetic: true,
    rulesVersion: "R1",
    rulesDigest: digestOf(R1_RULES),
    rules: R1_RULES,
    air: {
      adjudication: {
        superiority: { fulda: "contested", northag: "contested" },
        availableSorties: { red: 0, blue: 0 },
      },
      shares: [],
    },
    ground: {
      movements: [],
      engagements: (options.engagements ?? []) as never[],
    },
    strikes: (options.strikes ?? []) as never[],
    r1: r1 as never,
  } as RefereeInput;
}

export function runMobilizationTrial(
  state: CampaignState,
  referee: RefereeInput,
  options: { trialId?: string; logger?: import("../src/logging/logger.js").Logger } = {},
) {
  const frozenOrders = holdOrders(state);
  const result = runTrial(state, frozenOrders, referee, {
    trialId: options.trialId ?? "trial-mobilization",
    ...(options.logger ? { logger: options.logger } : {}),
  });
  return { frozenOrders, result };
}

export function twoUnitPlan(normalHours = 8): MobilizationPlan {
  return {
    planId: "two-unit",
    planVersion: "two-v1",
    motherId: "div",
    nodeId: "div",
    side: "blue",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: { personnel: 200, equipment: {} },
    target: { personnel: 400, equipment: {} },
    normalHours,
    source: { kind: "synthetic" },
  };
}

export function twoUnitState() {
  return buildMobilizationState({
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "alpha", parent_id: "div", personnel: 100, side: "blue" },
      { id: "bravo", parent_id: "div", personnel: 100, side: "blue" },
      { id: "enemy", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "unit-alpha", formationNodeId: "alpha" },
      { id: "unit-bravo", formationNodeId: "bravo" },
      { id: "unit-enemy", formationNodeId: "enemy", side: "red" },
    ],
    plan: twoUnitPlan(),
  });
}
