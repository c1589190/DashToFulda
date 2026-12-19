import test from "node:test";
import assert from "node:assert/strict";
import { deployFormationNode, reattachFormation } from "../src/deployment/state-ops.js";
import { applyLoss } from "../src/deployment/ledger.js";
import { initializeMobilizationState } from "../src/mobilization/plan.js";
import { startMobilizationPlan } from "../src/mobilization/start.js";
import { applyReinforcementSchedule, assertUnitAvailableAtHour } from "../src/simulation/r1-settlement.js";
import { TrialError } from "../src/simulation/errors.js";
import {
  buildMobilizationState,
  mobilizationReferee,
  runMobilizationTrial,
} from "./mobilization-helpers.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";
import { loadScenario } from "../src/scenario/loader.js";
import { reforgerGateAt } from "../src/reforger/guards.js";

function singleNodePlan(overrides: Partial<MobilizationPlan> = {}): MobilizationPlan {
  return {
    planId: "single",
    planVersion: "test-v1",
    motherId: "node",
    nodeId: "node",
    side: "blue",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: { personnel: 0, equipment: { tank: 5 } },
    target: { personnel: 0, equipment: { tank: 8 } },
    normalHours: 8,
    ...overrides,
  };
}

test("3.1 未配置/未下令不改变余额，重复启动不重置，未知目标与缺目标拒绝", () => {
  const plain = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 60, equipment: { tank: 60 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
  });
  const oldRun = runMobilizationTrial(plain, mobilizationReferee(plain));
  assert.equal(oldRun.result.r1?.mobilization, undefined);
  assert.equal(oldRun.result.candidateState.units["unit"]!.equipment.tank, 60);

  const standby = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 60, equipment: { tank: 60 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan({
      arrived: { personnel: 60, equipment: { tank: 60 } },
      target: { personnel: 70, equipment: { tank: 70 } },
      orderedHour: null,
      normalHours: 4,
    }),
  });
  assert.equal(standby.mobilization!.nodes.node!.status, "pending");
  const pendingRun = runMobilizationTrial(standby, mobilizationReferee(standby));
  assert.equal(pendingRun.result.candidateState.units["unit"]!.equipment.tank, 60);
  assert.equal(pendingRun.result.r1?.mobilization?.totals.issuedEquipment, 0);

  const activated = runMobilizationTrial(
    standby,
    mobilizationReferee(standby, {
      activations: [{ planId: "single", hour: 0 }],
    }),
  );
  assert.equal(activated.result.candidateState.units["unit"]!.equipment.tank, 70);
  const after = activated.result.candidateState;
  const duplicate = startMobilizationPlan(after, "single", 0);
  assert.equal(duplicate[0]?.status, "duplicate");
  assert.equal(after.mobilization!.nodes.node!.firstStartedHour, 0);
  assert.equal(after.mobilization!.nodes.node!.cumulativeIssued.equipment.tank, 10);

  assert.throws(
    () =>
      runMobilizationTrial(
        standby,
        mobilizationReferee(standby, { activations: ["missing-plan"] }),
      ),
    (error: unknown) => error instanceof TrialError && error.code === "NEEDS_RULING",
  );

  const missingTarget = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 60, equipment: { tank: 60 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
  });
  assert.throws(
    () =>
      initializeMobilizationState(missingTarget, {
        schemaVersion: 1,
        planVersion: "test-v1",
        plans: [
          {
            ...singleNodePlan(),
            arrived: { personnel: 60, equipment: { tank: 60 } },
            target: undefined,
            initialRatio: 0.6,
          },
        ],
      }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("target")),
  );
  assert.equal(missingTarget.formations.nodes[0]!.direct.equipment!.tank!.value, 60);

  // 已有到位量优先，不再按比例重复折算。
  const explicitArrived = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 55, equipment: { tank: 55 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan({
      arrived: { personnel: 55, equipment: { tank: 55 } },
      target: { personnel: 100, equipment: { tank: 100 } },
      initialRatio: 0.6,
      normalHours: 4,
    }),
  });
  assert.equal(explicitArrived.mobilization!.nodes.node!.initial.equipment.tank, 55);
  assert.equal(explicitArrived.mobilization!.nodes.node!.arrivedEstimated === true, false);
});

test("3.2 拆分、归建、跨席调拨与父子重叠只发一份库存", () => {
  const state = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "bde1", side: "blue", parent_id: "div", personnel: 100, equipment: { tank: 10 } },
      { id: "bde1-bn1", side: "blue", parent_id: "bde1", personnel: 100, equipment: { tank: 10 } },
      { id: "bde2", side: "blue", parent_id: "div", personnel: 100, equipment: { tank: 10 } },
      { id: "bde2-bn1", side: "blue", parent_id: "bde2", personnel: 100, equipment: { tank: 10 } },
      { id: "art", side: "blue", parent_id: "div", personnel: 100, equipment: { artillery: 10 } },
      { id: "det", side: "blue", parent_id: "bde1", personnel: 100, equipment: { tank: 10 } },
    ],
    deployments: [
      { id: "dep-div", formationNodeId: "div" },
      { id: "dep-det", formationNodeId: "det" },
    ],
    plan: {
      ...singleNodePlan(),
      planId: "div-plan",
      motherId: "div",
      nodeId: "div",
      arrived: { personnel: 600, equipment: { tank: 50, artillery: 10 } },
      target: { personnel: 1200, equipment: { tank: 100, artillery: 20 } },
      normalHours: 8,
    },
    commandAssignments: { det: "blue:northag" },
  });
  // 父子节点均有直属库存，但各自只按直属量计一次。
  const nodes = Object.values(state.mobilization!.nodes);
  assert.equal(nodes.reduce((sum, node) => sum + node.initial.personnel, 0), 600);
  assert.equal(nodes.reduce((sum, node) => sum + (node.initial.equipment.tank ?? 0), 0), 50);

  const split = deployFormationNode(state, {
    id: "dep-bde2",
    nodeId: "bde2",
    location: { lon: 10.1, lat: 50.7 },
  });
  const round1 = runMobilizationTrial(split, mobilizationReferee(split));
  const after = round1.result.candidateState;
  const totalPersonnel = Object.values(after.units).reduce((sum, unit) => sum + unit.personnel, 0);
  const totalTank = Object.values(after.units).reduce((sum, unit) => sum + unit.equipment.tank, 0);
  assert.equal(totalPersonnel, 900);
  assert.equal(totalTank, 75);
  assert.equal(after.units["dep-bde2"]!.personnel, 300);
  assert.equal(after.units["dep-div"]!.personnel, 450);

  const rejoined = reattachFormation(after, "dep-bde2");
  assert.equal(Object.values(rejoined.units).reduce((sum, unit) => sum + unit.personnel, 0), 900);
  assert.equal(rejoined.units["dep-div"]!.personnel, 750);
  assert.equal(rejoined.commandAssignments.det, "blue:northag");
  // 跨席调拨不改变原库存身份与节点进度。
  const transferred = structuredClone(rejoined);
  transferred.commandAssignments.det = "blue:fulda";
  const round2 = runMobilizationTrial(transferred, mobilizationReferee(transferred));
  assert.equal(
    Object.values(round2.result.candidateState.units).reduce((sum, unit) => sum + unit.personnel, 0),
    1200,
  );
  assert.equal(round2.result.candidateState.units["dep-det"]!.personnel, 200);
});

test("3.3 累计有效工时、尾数、非整回合完成、目标低于满编与战损分账", () => {
  // 5 -> 8，正常 8 小时，两轮分别新增 1 和 2，损失 1 后最终 7。
  const state = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 0, equipment: { tank: 5 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan(),
  });
  const r1 = runMobilizationTrial(state, mobilizationReferee(state));
  assert.equal(r1.result.candidateState.units["unit"]!.equipment.tank, 6);
  assert.equal(r1.result.r1?.mobilization?.nodes[0]?.issuedThisRound.equipment.tank, 1);
  const withLoss = applyLoss(r1.result.candidateState, {
    id: "loss-tank-1",
    formationNodeId: "node",
    equipment: { tank: 1 },
    hour: 2,
    source: "test",
  }).state;
  const r2 = runMobilizationTrial(withLoss, mobilizationReferee(withLoss));
  const state8 = r2.result.candidateState;
  assert.equal(state8.units["unit"]!.equipment.tank, 7);
  assert.equal(r2.result.r1?.mobilization?.nodes[0]?.issuedThisRound.equipment.tank, 2);
  assert.equal(state8.mobilization!.nodes.node!.status, "completed");
  assert.equal(state8.mobilization!.nodes.node!.cumulativeIssued.equipment.tank, 3);
  const r3 = runMobilizationTrial(state8, mobilizationReferee(state8));
  assert.equal(r3.result.candidateState.units["unit"]!.equipment.tank, 7);
  assert.equal(r3.result.r1?.mobilization?.totals.issuedEquipment, 0);

  // 非整回合完成、尾数补齐：缺口 10，正常 6 小时，首轮 4 小时发 6，次轮补齐 4。
  const tail = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 10, equipment: { tank: 5 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan({
      arrived: { personnel: 10, equipment: { tank: 5 } },
      target: { personnel: 20, equipment: { tank: 15 } },
      normalHours: 6,
    }),
  });
  const t1 = runMobilizationTrial(tail, mobilizationReferee(tail));
  assert.equal(t1.result.candidateState.units["unit"]!.personnel, 16);
  assert.equal(t1.result.candidateState.units["unit"]!.equipment.tank, 11);
  const t2 = runMobilizationTrial(
    t1.result.candidateState,
    mobilizationReferee(t1.result.candidateState),
  );
  assert.equal(t2.result.candidateState.units["unit"]!.personnel, 20);
  assert.equal(t2.result.candidateState.units["unit"]!.equipment.tank, 15);
  assert.equal(t2.result.candidateState.mobilization!.nodes.node!.status, "completed");
  assert.equal(t2.result.candidateState.mobilization!.nodes.node!.completionHour, 6);

  // 目标低于满编仍按目标为限，不多发。
  const below = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 0, equipment: { tank: 5 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan({
      target: { personnel: 0, equipment: { tank: 6 } },
      normalHours: 4,
    }),
  });
  const b1 = runMobilizationTrial(below, mobilizationReferee(below));
  assert.equal(b1.result.candidateState.units["unit"]!.equipment.tank, 6);
  const b2 = runMobilizationTrial(b1.result.candidateState, mobilizationReferee(b1.result.candidateState));
  assert.equal(b2.result.candidateState.units["unit"]!.equipment.tank, 6);
});

test("3.4 初始缺编不产生战损，战力不重复折减，离图/增援不得提前使用", () => {
  const state = buildMobilizationState({
    nodes: [{ id: "node", parent_id: null, personnel: 60, equipment: { tank: 6 } }],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: singleNodePlan({
      arrived: { personnel: 60, equipment: { tank: 6 } },
      target: { personnel: 100, equipment: { tank: 10 } },
      normalHours: 8,
    }),
  });
  for (const unit of Object.values(state.units)) {
    const raw = unit as unknown as Record<string, unknown>;
    raw.initialCombatPower = 60;
    raw.baseCombatPower = 60;
    raw.currentCombatPower = 60;
  }
  const result = runMobilizationTrial(state, mobilizationReferee(state));
  const unit = result.result.candidateState.units["unit"]!;
  assert.equal(unit.losses.personnel, 0);
  assert.deepEqual(unit.losses.equipment, {});
  const profile = result.result.candidateState.r1?.units?.unit;
  assert.equal(profile?.baselineLossesPersonnel, 0);
  assert.equal(profile?.baseCombatPower, 60);
  assert.equal(profile?.currentCombatPower, 60);
  assert.equal(profile?.weightedLossRate ?? 0, 0);

  const late = structuredClone(state);
  applyReinforcementSchedule(late, mobilizationReferee(late, {
    worksheet: { reinforcements: [{ unitId: "unit", arriveHour: 8 }] },
  }));
  assert.throws(
    () => assertUnitAvailableAtHour(late, "unit", 1, "3B"),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_REFEREE_INPUT",
  );
});

test("5.3 返德者换装门槛与 1980 动员计划兼容", () => {
  const state = loadScenario().openingState;
  const reforger = state.reforger!;
  assert.equal(reforger.planVersion, "reforger-1980-v1");
  const fourId = reforger.recipients["NATO-4ID"]!;
  assert.equal(reforgerGateAt(state, fourId, 60).mobilizeAllowed, false);
  assert.equal(reforgerGateAt(state, fourId, 60).allowed, false);
  assert.equal(reforgerGateAt(state, fourId, 72).mobilizeAllowed, true);
  assert.equal(reforgerGateAt(state, fourId, 72).allowed, false);
  assert.equal(reforgerGateAt(state, fourId, 96).allowed, true);
  const approvedPlans = state.mobilization!.plans.filter((plan) => plan.approval === "approved");
  assert.equal(approvedPlans.length, 12);
  assert.equal(approvedPlans.some((plan) => plan.motherId === "NATO-4ID"), false);
  assert.equal(reforger.reconciliation.some((item) => item.scope === "group"), true);
});
