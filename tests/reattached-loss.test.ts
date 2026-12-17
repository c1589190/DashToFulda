import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLoss,
  checkOperationalConsistency,
  deployFormationNode,
  getCurrentOperationalStrength,
  reattachFormation,
  syncUnitProjection,
} from "../src/deployment/index.js";
import { smallCampaignState } from "./deployment-fixture.js";

function rejoined() {
  const detached = deployFormationNode(smallCampaignState(), {
    id: "det",
    nodeId: "bde2",
    location: { lon: 10, lat: 51 },
  });
  const damaged = applyLoss(detached, {
    deploymentId: "det",
    personnel: 19,
    equipment: { "m2-ifv": 6 },
  }).state;
  return reattachFormation(damaged, "det");
}

for (const [label, amounts] of [
  ["人员", { personnel: 5 }],
  ["步战车", { personnel: 1, equipment: { "m2-ifv": 2 } }],
] as const) {
  test(`归建后旅级${label}余额仍约束直属扣损，关闭事后校验也不能透支`, () => {
    const state = rejoined();
    const original = structuredClone(state);
    assert.throws(() => applyLoss(state, { formationNodeId: "co3", ...amounts }, { validateConsistency: false }), {
      code: "LOSS_EXCEEDS_AVAILABLE",
    });
    assert.deepEqual(state, original);
  });
}

test("归建后允许恰好用完余额，其他旅不受该旅损失约束", () => {
  const state = applyLoss(rejoined(), {
    formationNodeId: "co3",
    personnel: 1,
    equipment: { "m2-ifv": 1 },
  }).state;
  const local = getCurrentOperationalStrength(state, "bde2");
  assert.equal(local.personnel.total, 0);
  assert.equal(local.equipment["m2-ifv"]?.total, 0);
  const next = applyLoss(state, { formationNodeId: "co2", personnel: 5, equipment: { "m2-ifv": 2 } }).state;
  assert.equal(next.units["div-main"]?.personnel, 40);
  assert.equal(checkOperationalConsistency(next).ok, true);
});

test("营和旅先后归建后分别检查各级余额，不借用兄弟单位库存", () => {
  const location = { lon: 10, lat: 51 };
  let state = deployFormationNode(smallCampaignState(), { id: "brigade", nodeId: "bde1", location });
  state = deployFormationNode(state, { id: "battalion", nodeId: "bn1", location });
  state = applyLoss(state, { deploymentId: "battalion", personnel: 20 }).state;
  state = reattachFormation(state, "battalion");
  state = applyLoss(state, { deploymentId: "brigade", personnel: 13 }).state;
  state = reattachFormation(state, "brigade");
  assert.equal(getCurrentOperationalStrength(state, "bn1").personnel.total, 5);
  assert.equal(getCurrentOperationalStrength(state, "bde1").personnel.total, 2);
  assert.throws(() => applyLoss(state, { formationNodeId: "co1", personnel: 3 }), {
    code: "LOSS_EXCEEDS_AVAILABLE",
  });
  const next = applyLoss(state, { formationNodeId: "co1", personnel: 2 }).state;
  assert.equal(getCurrentOperationalStrength(next, "bde1").personnel.total, 0);
  assert.equal(next.units["div-main"]?.personnel, 30);
});

test("旧档中全师余额充足也能检出归建旅的人员和装备透支", () => {
  const state = rejoined();
  const direct = state.formations.nodes.find((n) => n.id === "co3")!.direct;
  direct.personnel.value = 5;
  direct.equipment!["m2-ifv"]!.value = 2;
  const report = checkOperationalConsistency(syncUnitProjection(state));
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.issues
      .filter((i) => i.code === "NEGATIVE_BALANCE" && i.nodeId === "bde2")
      .map((i) => i.item)
      .sort(),
    ["m2-ifv", "personnel"],
  );
});
