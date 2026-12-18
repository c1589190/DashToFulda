import test from "node:test";
import assert from "node:assert/strict";
import { MOBILIZATION_RULES, evaluateMobilizationEligibility } from "../src/mobilization/rules.js";
import { allocateInteger } from "../src/mobilization/progress.js";
import {
  buildMobilizationState,
  mobilizationReferee,
  runMobilizationTrial,
  type NodeSpec,
} from "./mobilization-helpers.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";

function sampleNodes(): NodeSpec[] {
  return [
    { id: "div", parent_id: null, personnel: 0 },
    { id: "bde1", parent_id: "div", personnel: 100, equipment: { tank: 10, apc: 10 } },
    { id: "bde1-bn1", parent_id: "bde1", personnel: 100, equipment: { tank: 10 } },
    { id: "bde1-bn2", parent_id: "bde1", personnel: 100, equipment: { apc: 10 } },
    { id: "bde2", parent_id: "div", personnel: 100, equipment: { tank: 10, apc: 10 } },
    { id: "bde2-bn1", parent_id: "bde2", personnel: 100, equipment: { tank: 10 } },
    { id: "art", parent_id: "div", personnel: 100, equipment: { artillery: 10 } },
    { id: "det", parent_id: "bde1", personnel: 100, equipment: { tank: 10 } },
  ];
}

function samplePlan(): MobilizationPlan {
  return {
    planId: "sample-div",
    planVersion: "sample-v1",
    motherId: "div",
    nodeId: "div",
    side: "blue",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: {
      personnel: 700,
      equipment: { tank: 50, apc: 30, artillery: 10 },
    },
    target: {
      personnel: 1400,
      equipment: { tank: 100, apc: 60, artillery: 20 },
    },
    normalHours: 8,
    source: { kind: "synthetic", note: "一师两旅、直属炮兵与抽调营合成样例" },
  };
}

test("1.1 规则表区分已确认与待评审，剧本选取只看计划纳入与完成状态", () => {
  assert.ok(MOBILIZATION_RULES.confirmed["direct-frontline-stop"]);
  assert.ok(MOBILIZATION_RULES.confirmed["rear-support-continues"]);
  assert.ok(MOBILIZATION_RULES.confirmed["harassment-interference"]);
  assert.ok(MOBILIZATION_RULES.pending.eligibility);
  assert.ok(MOBILIZATION_RULES.pending["multi-interference"]);
  assert.equal(
    evaluateMobilizationEligibility({ includedInPlan: false, fullness: 0.6, understrength: true }).reason,
    "not-in-plan",
  );
  assert.equal(
    evaluateMobilizationEligibility({ includedInPlan: true, fullness: 0.95, completed: false }).eligible,
    true,
  );
  assert.equal(
    evaluateMobilizationEligibility({ includedInPlan: true, fullness: 1, completed: true }).reason,
    "already-completed",
  );
});

test("1.2 合成一师两旅样例按直属库存分配且 H+0/H+4/H+8 余额符合母账", () => {
  // 整数余数按小数部分降序、稳定 ID 破同分。
  assert.deepEqual(
    allocateInteger(10, [
      { id: "b", weight: 1 },
      { id: "a", weight: 1 },
    ]),
    { a: 5, b: 5 },
  );
  assert.deepEqual(
    allocateInteger(7, [
      { id: "b", weight: 1 },
      { id: "a", weight: 2 },
    ]),
    { a: 5, b: 2 },
  );

  const state = buildMobilizationState({
    nodes: sampleNodes(),
    deployments: [
      { id: "dep-div", formationNodeId: "div" },
      { id: "dep-det", formationNodeId: "det" },
    ],
    plan: samplePlan(),
    commandAssignments: { det: "blue:northag" },
  });
  const nodes = Object.values(state.mobilization!.nodes);
  assert.equal(nodes.reduce((sum, node) => sum + node.initial.personnel, 0), 700);
  assert.equal(nodes.reduce((sum, node) => sum + (node.initial.equipment.tank || 0), 0), 50);
  assert.equal(nodes.reduce((sum, node) => sum + node.target.personnel, 0), 1400);
  assert.equal(nodes.reduce((sum, node) => sum + (node.target.equipment.artillery || 0), 0), 20);
  // 抽调营沿用原库存身份，不出现在父级部署实体汇总中。
  assert.equal(state.units["dep-div"]!.personnel, 600);
  assert.equal(state.units["dep-det"]!.personnel, 100);
  assert.equal(state.units["dep-div"]!.equipment.tank, 40);
  assert.equal(state.units["dep-det"]!.equipment.tank, 10);

  const round1 = runMobilizationTrial(state, mobilizationReferee(state, {}), {
    trialId: "sample-r1",
  });
  const state4 = round1.result.candidateState;
  assert.equal(state4.units["dep-div"]!.personnel, 900);
  assert.equal(state4.units["dep-det"]!.personnel, 150);
  assert.equal(state4.units["dep-div"]!.equipment.tank, 60);
  assert.equal(state4.units["dep-det"]!.equipment.tank, 15);
  assert.equal(state4.units["dep-div"]!.equipment.apc, 45);
  assert.equal(state4.units["dep-div"]!.equipment.artillery, 15);
  assert.equal(round1.result.r1?.mobilization?.totals.issuedPersonnel, 350);

  const round2 = runMobilizationTrial(state4, mobilizationReferee(state4, {}), {
    trialId: "sample-r2",
  });
  const state8 = round2.result.candidateState;
  assert.equal(state8.units["dep-div"]!.personnel, 1200);
  assert.equal(state8.units["dep-det"]!.personnel, 200);
  assert.equal(state8.units["dep-div"]!.equipment.tank, 80);
  assert.equal(state8.units["dep-det"]!.equipment.tank, 20);
  assert.equal(state8.units["dep-div"]!.equipment.apc, 60);
  assert.equal(state8.units["dep-div"]!.equipment.artillery, 20);
  const sumPersonnel = Object.values(state8.units).reduce((sum, unit) => sum + unit.personnel, 0);
  const sumTank = Object.values(state8.units).reduce((sum, unit) => sum + (unit.equipment.tank ?? 0), 0);
  assert.equal(sumPersonnel, 1400);
  assert.equal(sumTank, 100);
  const allComplete = Object.values(state8.mobilization!.nodes).every(
    (node) => node.status === "completed",
  );
  assert.equal(allComplete, true);
});
