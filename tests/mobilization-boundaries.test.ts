import test from "node:test";
import assert from "node:assert/strict";
import { unitMobilizationView } from "../src/review/r1-projection.js";
import { TrialError } from "../src/simulation/errors.js";
import { buildMobilizationState, mobilizationReferee, runMobilizationTrial, twoUnitPlan } from "./mobilization-helpers.js";

function detachedState(orderedHour: number | null = 0) {
  return buildMobilizationState({
    nodes: [
      { id: "root", parent_id: null, personnel: 0 },
      { id: "div", parent_id: "root", personnel: 100, side: "blue" },
      { id: "detached", parent_id: "div", personnel: 100, side: "blue" },
      { id: "enemy", parent_id: "root", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "main", formationNodeId: "div" },
      { id: "rear", formationNodeId: "detached" },
      { id: "opponent", formationNodeId: "enemy", side: "red" },
    ],
    plan: { ...twoUnitPlan(), orderedHour },
  });
}

test("上级直接参战不影响已独立部署的后方分队，兵牌分别核算", () => {
  const state = detachedState();
  const referee = mobilizationReferee(state, {
    engagements: [{
      id: "front", theater: "fulda", attackerUnit: "main", defenderUnit: "opponent",
      startHour: 2, endHour: 3, noLoss: true,
    }],
  });
  const result = runMobilizationTrial(state, referee).result.candidateState;
  assert.equal(result.units.main!.personnel, 125);
  assert.equal(result.units.rear!.personnel, 150);
  assert.equal(unitMobilizationView(result, "div")?.status, "terminated");
  assert.equal(unitMobilizationView(result, "detached")?.status, "active");
});

test("动员命令拒绝跨轮、非法时间与互相矛盾的目标，合法的轮中启动只计剩余时间", () => {
  const state = detachedState(null);
  for (const activation of [
    { planId: "two-unit", hour: -1 }, { planId: "two-unit", hour: 5 },
    { planId: "two-unit", hour: "2" }, { planId: "two-unit", nodeId: "enemy" },
  ]) {
    assert.throws(
      () => runMobilizationTrial(state, mobilizationReferee(state, { activations: [activation] })),
      (error: unknown) => error instanceof TrialError && error.code === "INVALID_RULING",
    );
    assert.equal(state.mobilization!.nodes.div!.status, "pending");
  }
  const referee = mobilizationReferee(state, { activations: [{ planId: "two-unit", hour: 2 }] });
  assert.equal(runMobilizationTrial(state, referee).result.candidateState.units.main!.personnel, 125);
});
