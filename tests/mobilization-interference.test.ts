import test from "node:test";
import assert from "node:assert/strict";
import { applyLoss } from "../src/deployment/ledger.js";
import { TrialError } from "../src/simulation/errors.js";
import {
  buildMobilizationState,
  mobilizationReferee,
  runMobilizationTrial,
} from "./mobilization-helpers.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";

function rearPlan(targetTotal = 600, normalHours = 4): MobilizationPlan {
  return {
    planId: "rear-plan",
    planVersion: "test-v1",
    motherId: "div",
    nodeId: "div",
    side: "blue",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: { personnel: 300, equipment: {} },
    target: { personnel: targetTotal, equipment: {} },
    normalHours,
    source: { kind: "synthetic" },
  };
}

function threeRearState() {
  return buildMobilizationState({
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "bde1", parent_id: "div", personnel: 100, side: "blue" },
      { id: "bde2", parent_id: "div", personnel: 100, side: "blue" },
      { id: "art", parent_id: "div", personnel: 100, side: "blue" },
      { id: "enemy", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "unit-bde1", formationNodeId: "bde1" },
      { id: "unit-bde2", formationNodeId: "bde2" },
      { id: "unit-art", formationNodeId: "art" },
      { id: "unit-enemy", formationNodeId: "enemy", side: "red" },
    ],
    plan: rearPlan(),
  });
}

test("4.3 渗透/炮击/空袭/导弹三档当轮降幅 67/34/0，下轮无干扰恢复正常", () => {
  const state = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "n-general", parent_id: "div", personnel: 100, side: "blue" },
      { id: "n-medium", parent_id: "div", personnel: 100, side: "blue" },
      { id: "n-severe", parent_id: "div", personnel: 100, side: "blue" },
    ],
    deployments: [
      { id: "u-general", formationNodeId: "n-general" },
      { id: "u-medium", formationNodeId: "n-medium" },
      { id: "u-severe", formationNodeId: "n-severe" },
    ],
    plan: {
      ...rearPlan(900, 8),
      arrived: { personnel: 300, equipment: {} },
      target: { personnel: 900, equipment: {} },
    },
  });
  const events = [
    { eventId: "infil-1", startHour: 0, endHour: 4, type: "mobilization-interference" },
    { eventId: "arty-1", startHour: 0, endHour: 4, type: "mobilization-interference" },
    { eventId: "air-1", startHour: 0, endHour: 4, type: "mobilization-interference" },
    { eventId: "missile-1", startHour: 0, endHour: 4, type: "mobilization-interference" },
  ];
  const ruled = runMobilizationTrial(
    state,
    mobilizationReferee(state, {
      events,
      rulings: [
        { rulingId: "r-general", nodeIds: ["n-general"], eventIds: ["infil-1"], severity: "general", basis: "零星渗透" },
        { rulingId: "r-medium", nodeIds: ["n-medium"], eventIds: ["arty-1"], severity: "medium", basis: "炮击" },
        { rulingId: "r-severe", nodeIds: ["n-severe"], eventIds: ["air-1", "missile-1"], severity: "severe", basis: "空袭与导弹" },
      ],
    }),
  );
  const issued = Object.fromEntries(
    (ruled.result.r1?.mobilization?.nodes ?? []).map((node) => [node.nodeId, node.issuedThisRound.personnel]),
  );
  assert.equal(issued["n-general"], 67);
  assert.equal(issued["n-medium"], 34);
  assert.equal(issued["n-severe"], 0);
  const after = ruled.result.candidateState;
  for (const id of ["n-general", "n-medium", "n-severe"]) {
    assert.equal(after.mobilization!.nodes[id]!.status, "active");
  }
  // 战损保留，下一轮无干扰各按正常速度再新增 100。
  const withLoss = applyLoss(after, {
    id: "loss-general",
    formationNodeId: "n-general",
    personnel: 5,
    hour: 2,
    source: "test",
  }).state;
  const next = runMobilizationTrial(withLoss, mobilizationReferee(withLoss));
  const issued2 = Object.fromEntries(
    (next.result.r1?.mobilization?.nodes ?? []).map((node) => [node.nodeId, node.issuedThisRound.personnel]),
  );
  assert.equal(issued2["n-general"], 100);
  assert.equal(issued2["n-medium"], 100);
  assert.equal(issued2["n-severe"], 100);
  assert.equal(next.result.candidateState.units["u-general"]!.personnel, 262);
  assert.equal(next.result.candidateState.units["u-general"]!.losses.personnel, 5);
  assert.equal(next.result.candidateState.units["u-medium"]!.personnel, 234);
  assert.equal(next.result.candidateState.units["u-severe"]!.personnel, 200);
});

test("4.4 同刻完成优先、先受袭后参战、先参战后受袭、重复袭扰取最高降幅", () => {
  // 同刻完成保留完成状态。
  const completion = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "node", parent_id: "div", personnel: 0, side: "blue" },
    ],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: {
      ...rearPlan(100, 2),
      arrived: { personnel: 0, equipment: {} },
      target: { personnel: 100, equipment: {} },
      nodeId: "node",
      motherId: "node",
      planId: "node-plan",
    },
  });
  const completionRun = runMobilizationTrial(
    completion,
    mobilizationReferee(completion, {
      events: [{ eventId: "engage", startHour: 1, endHour: 2 }],
      rulings: [
        { rulingId: "stop-at-2", nodeIds: ["node"], eventIds: ["engage"], directCombatHour: 2, basis: "第2小时参战" },
      ],
    }),
  );
  const completedNode = completionRun.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "node");
  assert.equal(completedNode?.status, "completed");
  assert.equal(completedNode?.completionHour, 2);

  // 先受一般干扰，至第2小时参战：floor(100 × 2/4 × 0.67)=33。
  const mixed = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "node", parent_id: "div", personnel: 100, side: "blue" },
    ],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: {
      ...rearPlan(200, 4),
      arrived: { personnel: 100, equipment: {} },
      target: { personnel: 200, equipment: {} },
      nodeId: "node",
      motherId: "node",
      planId: "node-plan",
    },
  });
  const mixedRun = runMobilizationTrial(
    mixed,
    mobilizationReferee(mixed, {
      events: [{ eventId: "harass", startHour: 0, endHour: 4 }],
      rulings: [
        {
          rulingId: "mix-1",
          nodeIds: ["node"],
          eventIds: ["harass"],
          reduction: 0.33,
          directCombatHour: 2,
          basis: "先受袭后参战",
        },
      ],
    }),
  );
  const mixedNode = mixedRun.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "node");
  assert.equal(mixedNode?.issuedThisRound.personnel, 33);
  assert.equal(mixedNode?.status, "terminated");
  assert.equal(mixedNode?.stoppedAtHour, 2);
  assert.equal(mixedRun.result.candidateState.units["unit"]!.personnel, 133);

  // 先参战后受袭：之后的事件不影响此前进度，按正常速度结算至第2小时 +50。
  const after = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "node", parent_id: "div", personnel: 100, side: "blue" },
    ],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: {
      ...rearPlan(200, 4),
      arrived: { personnel: 100, equipment: {} },
      target: { personnel: 200, equipment: {} },
      nodeId: "node",
      motherId: "node",
      planId: "node-plan",
    },
  });
  const afterRun = runMobilizationTrial(
    after,
    mobilizationReferee(after, {
      events: [
        { eventId: "combat-2", startHour: 1, endHour: 2 },
        { eventId: "late-harass", startHour: 3, endHour: 4 },
      ],
      rulings: [
        { rulingId: "stop-2", nodeIds: ["node"], eventIds: ["combat-2"], directCombatHour: 2, basis: "参战行动" },
        { rulingId: "late-reduce", nodeIds: ["node"], eventIds: ["late-harass"], reduction: 0.66, basis: "参战后遭袭" },
      ],
    }),
  );
  const afterNode = afterRun.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "node");
  assert.equal(afterNode?.status, "terminated");
  assert.equal(afterNode?.reduction, 0);
  assert.equal(afterNode?.issuedThisRound.personnel, 50);

  // 多条袭扰同轮不重复相乘，取最高降幅 66%：floor(100×4/4×0.34)=34。
  const duplicate = buildMobilizationState({
    nodes: [
      { id: "div", parent_id: null, personnel: 0, side: "blue" },
      { id: "node", parent_id: "div", personnel: 100, side: "blue" },
    ],
    deployments: [{ id: "unit", formationNodeId: "node" }],
    plan: {
      ...rearPlan(200, 4),
      arrived: { personnel: 100, equipment: {} },
      target: { personnel: 200, equipment: {} },
      nodeId: "node",
      motherId: "node",
      planId: "node-plan",
    },
  });
  const duplicateRun = runMobilizationTrial(
    duplicate,
    mobilizationReferee(duplicate, {
      events: [
        { eventId: "h1", startHour: 0, endHour: 4 },
        { eventId: "h2", startHour: 1, endHour: 2 },
      ],
      rulings: [
        { rulingId: "d1", nodeIds: ["node"], eventIds: ["h1"], reduction: 0.33, basis: "袭扰1" },
        { rulingId: "d2", nodeIds: ["node"], eventIds: ["h2"], reduction: 0.66, basis: "袭扰2" },
      ],
    }),
  );
  const duplicateNode = duplicateRun.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "node");
  assert.equal(duplicateNode?.reduction, 0.66);
  assert.equal(duplicateNode?.issuedThisRound.personnel, 34);
});

test("4.4 3B 与 3C 事件交错：交战时可用量不含未来增量，轮末余额正确", () => {
  const state = buildMobilizationState({
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "node-a", parent_id: "div", personnel: 100, side: "blue" },
      { id: "node-b", parent_id: "div", personnel: 100, side: "blue" },
      { id: "enemy", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "unit-a", formationNodeId: "node-a" },
      { id: "unit-b", formationNodeId: "node-b" },
      { id: "unit-enemy", formationNodeId: "enemy", side: "red" },
    ],
    plan: {
      ...rearPlan(400, 4),
      arrived: { personnel: 200, equipment: {} },
      target: { personnel: 400, equipment: {} },
    },
  });
  state.airbases["red-ab"] = {
    id: "red-ab",
    name: "红方机场",
    side: "red",
    location: { lon: 11, lat: 51 },
    status: "normal",
    repairHoursRemaining: 0,
  };
  state.airbases["blue-ab"] = {
    id: "blue-ab",
    name: "蓝方机场",
    side: "blue",
    location: { lon: 9, lat: 50 },
    status: "normal",
    repairHoursRemaining: 0,
  };
  const referee = mobilizationReferee(state, {
    engagements: [
      {
        id: "E-b-at-1",
        theater: "fulda",
        attackerUnit: "unit-enemy",
        defenderUnit: "unit-b",
        startHour: 1,
        endHour: 1.5,
        noLoss: true,
      },
      {
        id: "E-a-at-2",
        theater: "fulda",
        attackerUnit: "unit-a",
        defenderUnit: "unit-enemy",
        startHour: 2,
        endHour: 2.5,
        noLoss: true,
      },
    ],
    strikes: [
      {
        id: "C-a-at-1",
        theater: "fulda",
        side: "red",
        shareIds: ["S1"],
        targetKind: "unit",
        targetId: "unit-a",
        target: { kind: "unit", id: "unit-a" },
        startHour: 0.5,
        endHour: 1,
        effectiveHour: 1,
        status: "completed",
        outcome: "hit",
        losses: [{ unitId: "unit-a", personnel: 10 }],
      },
      {
        id: "C-b-at-2",
        theater: "fulda",
        side: "red",
        shareIds: ["S2"],
        targetKind: "unit",
        targetId: "unit-b",
        target: { kind: "unit", id: "unit-b" },
        startHour: 1.5,
        endHour: 2,
        effectiveHour: 2,
        status: "completed",
        outcome: "hit",
        losses: [{ unitId: "unit-b", personnel: 10 }],
      },
    ],
  });
  referee.air = {
    adjudication: {
      superiority: { fulda: "contested", northag: "contested" },
      availableSorties: { red: 10, blue: 0 },
    },
    shares: [
      { shareId: "S1", side: "red", theater: "fulda", mission: "independent-strike", sorties: 2, baseId: "red-ab" },
      { shareId: "S2", side: "red", theater: "fulda", mission: "independent-strike", sorties: 2, baseId: "red-ab" },
    ],
  };
  const run = runMobilizationTrial(state, referee);
  const ground = run.result.phases[1].outcome;
  const eA = ground.engagements.find((item) => item.id === "E-a-at-2")!;
  const eB = ground.engagements.find((item) => item.id === "E-b-at-1")!;
  assert.equal(eA.combatants?.[0]?.before.personnel, 140);
  assert.equal(eB.combatants?.[1]?.before.personnel, 125);
  const nodes = Object.fromEntries(
    (run.result.r1?.mobilization?.nodes ?? []).map((node) => [node.nodeId, node]),
  );
  assert.equal(nodes["node-a"]?.issuedThisRound.personnel, 50);
  assert.equal(nodes["node-b"]?.issuedThisRound.personnel, 25);
  assert.equal(run.result.candidateState.units["unit-a"]!.personnel, 140);
  assert.equal(run.result.candidateState.units["unit-b"]!.personnel, 115);
});
