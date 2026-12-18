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

test("4.1 裁定校验节点、事件、时刻、降幅与理由，拒绝缺依据/跨轮/越界", () => {
  const state = threeRearState();
  const events = [
    { eventId: "harass-1", startHour: 0, endHour: 4, type: "harassment" },
  ];
  const base = {
    rulingId: "r1",
    nodeIds: ["bde1"],
    eventIds: ["harass-1"],
    severity: "general",
    basis: "裁判依据",
  };
  // 缺依据/跨轮/越界在试算阶段被拒绝。
  for (const [ruling, code] of [
    [{ ...base, basis: "" }, "NEEDS_RULING"],
    [{ ...base, eventIds: ["previous-round-event"] }, "INVALID_RULING"],
    [{ ...base, reduction: 1.5 }, "INVALID_RULING"],
    [{ ...base, nodeIds: ["unknown-node"] }, "NEEDS_RULING"],
    [{ ...base, severity: "unknown" }, "INVALID_RULING"],
  ] as const) {
    assert.throws(
      () =>
        runMobilizationTrial(
          structuredClone(state),
          mobilizationReferee(structuredClone(state), { events, rulings: [ruling] }),
        ),
      (error: unknown) => error instanceof TrialError && error.code === code,
    );
  }
  const valid = runMobilizationTrial(
    structuredClone(state),
    mobilizationReferee(structuredClone(state), { events, rulings: [base] }),
  );
  assert.equal(valid.result.r1?.mobilization?.rulings.length, 1);
  assert.equal(valid.result.r1?.mobilization?.rulings[0]?.kind, "interference");
  assert.equal(valid.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "bde1")?.issuedThisRound.personnel, 67);
});

test("4.2 一线参战永久中止，后方支援继续，炮兵遭突袭与单营出动不连带全师", () => {
  // 第一旅全出、第二旅留驻、炮兵后方支援继续。
  const state = threeRearState();
  const referee = mobilizationReferee(state, {
    rulings: [
      {
        rulingId: "rear-support",
        nodeIds: ["art"],
        eventIds: ["E1"],
        participation: "rear-support",
        basis: "炮兵仅后方火力支援",
      },
    ],
    engagements: [
      {
        id: "E1",
        theater: "fulda",
        attackerUnit: "unit-bde1",
        defenderUnit: "unit-enemy",
        startHour: 1,
        endHour: 2,
        noLoss: true,
      },
    ],
  });
  const run = runMobilizationTrial(state, referee);
  const nodes = Object.fromEntries(
    (run.result.r1?.mobilization?.nodes ?? []).map((node) => [node.nodeId, node]),
  );
  assert.equal(nodes.bde1?.status, "terminated");
  assert.equal(nodes.bde1?.stoppedAtHour, 1);
  assert.equal(nodes.bde1?.issuedThisRound.personnel, 25);
  assert.equal(nodes.bde2?.status, "completed");
  assert.equal(nodes.bde2?.issuedThisRound.personnel, 100);
  assert.equal(nodes.art?.status, "completed");
  assert.equal(nodes.art?.issuedThisRound.personnel, 100);
  assert.equal(run.result.candidateState.units["unit-bde1"]!.personnel, 125);
  assert.equal(run.result.candidateState.units["unit-bde2"]!.personnel, 200);
  assert.equal(run.result.candidateState.units["unit-art"]!.personnel, 200);

  // 炮兵在无干扰回合第 2 小时遭成建制突袭并直接参战：本轮 +50，余下永久中止，战损另扣。
  const artillery = buildMobilizationState({
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "art", parent_id: "div", personnel: 100, side: "blue" },
      { id: "airborne", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "unit-art", formationNodeId: "art" },
      { id: "unit-airborne", formationNodeId: "airborne", side: "red" },
    ],
    plan: {
      ...rearPlan(200, 4),
      arrived: { personnel: 100, equipment: {} },
      target: { personnel: 200, equipment: {} },
      nodeId: "art",
      motherId: "art",
      planId: "art-plan",
      side: "blue",
    },
  });
  const attacked = runMobilizationTrial(
    artillery,
    mobilizationReferee(artillery, {
      engagements: [
        {
          id: "AIRBORNE-1",
          theater: "fulda",
          attackerUnit: "unit-airborne",
          defenderUnit: "unit-art",
          startHour: 2,
          endHour: 3,
          defenderLoss: { personnel: 10 },
        },
      ],
    }),
  );
  const artNode = attacked.result.r1?.mobilization?.nodes.find((n) => n.nodeId === "art");
  assert.equal(artNode?.status, "terminated");
  assert.equal(artNode?.stoppedAtHour, 2);
  assert.equal(artNode?.issuedThisRound.personnel, 50);
  assert.equal(attacked.result.candidateState.units["unit-art"]!.personnel, 140);
  assert.equal(attacked.result.candidateState.units["unit-art"]!.losses.personnel, 10);

  // 单营出动不连带全师：抽调营子树停止，另一个营继续。
  const battalion = buildMobilizationState({
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "bde", parent_id: "div", personnel: 0, side: "blue" },
      { id: "bn1", parent_id: "bde", personnel: 100, side: "blue" },
      { id: "bn2", parent_id: "bde", personnel: 100, side: "blue" },
      { id: "enemy", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "dep-bn1", formationNodeId: "bn1" },
      { id: "dep-bn2", formationNodeId: "bn2" },
      { id: "unit-enemy", formationNodeId: "enemy", side: "red" },
    ],
    plan: {
      ...rearPlan(400, 4),
      arrived: { personnel: 200, equipment: {} },
      target: { personnel: 400, equipment: {} },
    },
  });
  const bnRun = runMobilizationTrial(
    battalion,
    mobilizationReferee(battalion, {
      engagements: [
        {
          id: "BN1-ACTION",
          theater: "fulda",
          attackerUnit: "dep-bn1",
          defenderUnit: "unit-enemy",
          startHour: 1,
          endHour: 2,
          noLoss: true,
        },
      ],
    }),
  );
  const bnNodes = Object.fromEntries(
    (bnRun.result.r1?.mobilization?.nodes ?? []).map((node) => [node.nodeId, node]),
  );
  assert.equal(bnNodes.bn1?.status, "terminated");
  assert.equal(bnNodes.bn2?.status, "completed");
  assert.equal(bnRun.result.candidateState.units["dep-bn1"]!.personnel, 125);
  assert.equal(bnRun.result.candidateState.units["dep-bn2"]!.personnel, 200);
});
