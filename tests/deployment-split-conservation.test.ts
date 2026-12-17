import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLoss,
  deployFormationNode,
  getCurrentOperationalStrength,
  getDeploymentStrength,
  getDirectStrength,
  getPermanentFormationStrength,
  reattachFormation,
  validateOperationalConsistency,
} from "../src/deployment/index.js";
import { smallCampaignState } from "./deployment-fixture.js";
import {
  deployedTotals,
  expectDeploymentError,
  snapshot,
} from "./deployment-helpers.js";

const location = { lon: 10, lat: 51 };

test("F1 无损拆分、嵌套独立部署、归建与再次拆分严格守恒且节点集合互斥", () => {
  let state = smallCampaignState();
  const initial = deployedTotals(state);
  const initialPermanent = getPermanentFormationStrength(state, "div");
  assert.equal(initial.personnel, 65);

  state = deployFormationNode(state, { id: "det-bde2", nodeId: "bde2", location });
  assert.deepEqual(deployedTotals(state), initial);
  state = deployFormationNode(state, { id: "det-bn1", nodeId: "bn1", location });
  assert.deepEqual(deployedTotals(state), initial);
  state = deployFormationNode(state, { id: "det-co1", nodeId: "co1", location });
  assert.deepEqual(deployedTotals(state), initial);

  const bde1Current = getCurrentOperationalStrength(state, "bde1");
  const bn1Det = getDeploymentStrength(state, "det-bn1");
  const co1Det = getDeploymentStrength(state, "det-co1");
  assert.deepEqual([...bde1Current.includedNodeIds].sort(), ["bde1", "bn2"]);
  assert.deepEqual([...bn1Det.includedNodeIds].sort(), ["bn1", "co2"]);
  assert.deepEqual(co1Det.includedNodeIds, ["co1"]);
  assert.deepEqual(
    bde1Current.includedNodeIds.filter((id) => bn1Det.includedNodeIds.includes(id)),
    [],
  );
  assert.deepEqual(
    bn1Det.includedNodeIds.filter((id) => co1Det.includedNodeIds.includes(id)),
    [],
  );
  assert.equal(getCurrentOperationalStrength(state, "bde1").personnel.total, 10);
  assert.equal(getCurrentOperationalStrength(state, "bn1").personnel.total, 15);
  assert.equal(getCurrentOperationalStrength(state, "co1").personnel.total, 10);
  assert.equal(getPermanentFormationStrength(state, "bde1").includedNodeIds.length, 5);
  assert.equal(getPermanentFormationStrength(state, "bde1").personnel.total, 35);
  assert.deepEqual(
    [getDeploymentStrength(state, "div-main"), getDeploymentStrength(state, "det-bn1"), getDeploymentStrength(state, "det-co1"), getDeploymentStrength(state, "det-bde2")]
      .map((item) => item.personnel.total)
      .reduce((left, right) => left + right, 0),
    65,
  );
  assert.equal(initialPermanent.personnel.total, 65);

  let reattached = reattachFormation(state, "det-co1");
  assert.deepEqual(deployedTotals(reattached), initial);
  assert.deepEqual([...getDeploymentStrength(reattached, "det-bn1").includedNodeIds].sort(), ["bn1", "co1", "co2"]);
  reattached = reattachFormation(reattached, "det-bn1");
  assert.deepEqual(deployedTotals(reattached), initial);
  assert.deepEqual([...getDeploymentStrength(reattached, "div-main").includedNodeIds].sort(), ["bde1", "bn1", "bn2", "co1", "co2", "div"]);
  reattached = reattachFormation(reattached, "det-bde2");
  assert.deepEqual(deployedTotals(reattached), initial);
  reattached = deployFormationNode(reattached, { id: "det-again", nodeId: "bde2", location });
  assert.deepEqual(deployedTotals(reattached), initial);
  assert.equal(validateOperationalConsistency(reattached).ok, true);
});

test("F1 明确下级直属战损后允许拆分，拆分前后总兵力与装备守恒", () => {
  let state = applyLoss(smallCampaignState(), {
    id: "direct-before-split",
    formationNodeId: "co1",
    personnel: 3,
    equipment: { "m1-tank": 1 },
  }).state;
  const before = deployedTotals(state);
  const permanentBefore = getPermanentFormationStrength(state, "div");
  state = deployFormationNode(state, { id: "det-bn1", nodeId: "bn1", location });
  const after = deployedTotals(state);
  assert.deepEqual(after, before);
  assert.equal(after.personnel, 62);
  assert.equal(after.equipment["m1-tank"], 8);
  assert.equal(getDirectStrength(state, "co1").personnel.total, 7);
  assert.equal(getDirectStrength(state, "co1").equipment["m1-tank"]?.total, 3);
  assert.equal(getDeploymentStrength(state, "det-bn1").personnel.total, 22);
  assert.equal(getPermanentFormationStrength(state, "div").personnel.total, permanentBefore.personnel.total);
  assert.equal(validateOperationalConsistency(state).ok, true);
});

test("F2 聚合战损后拆分拒绝并保留未分配损失，不改变原状态", () => {
  const damaged = applyLoss(smallCampaignState(), {
    id: "agg-64",
    deploymentId: "div-main",
    personnel: 64,
  }).state;
  assert.equal(getDeploymentStrength(damaged, "div-main").personnel.total, 1);
  const before = snapshot(damaged);
  const error = expectDeploymentError(
    () => deployFormationNode(damaged, { id: "det", nodeId: "bde2", location }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  assert.equal(error.entityId, "div-main");
  for (const fragment of ["div-main", "bde2", "人员损失 64", "装备损失 无", "无法安全拆分"]) {
    assert.equal(error.message.includes(fragment), true, fragment);
  }
  assert.deepEqual(error.details?.unallocatedLoss, { personnel: 64, equipment: {} });
  assert.equal(snapshot(damaged), before);
  assert.equal(validateOperationalConsistency(damaged).ok, true);
});

test("F2 聚合损失涉及多型号装备、超过剩余人数或全员损失时均拒绝拆分并报告明细", () => {
  const damaged = applyLoss(smallCampaignState(), {
    id: "agg-multi",
    deploymentId: "div-main",
    personnel: 64,
    equipment: { "m1-tank": 2, "m2-ifv": 1 },
  }).state;
  const before = snapshot(damaged);
  const error = expectDeploymentError(
    () => deployFormationNode(damaged, { id: "det", nodeId: "bde2", location }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  for (const fragment of ["人员损失 64", "m1-tank×2", "m2-ifv×1", "bde2", "div-main"]) {
    assert.equal(error.message.includes(fragment), true, fragment);
  }
  assert.deepEqual(error.details?.unallocatedLoss, {
    personnel: 64,
    equipment: { "m1-tank": 2, "m2-ifv": 1 },
  });
  assert.equal(snapshot(damaged), before);
  assert.equal(getDeploymentStrength(damaged, "div-main").personnel.total, 1);

  const wiped = applyLoss(smallCampaignState(), {
    id: "agg-all-personnel",
    deploymentId: "div-main",
    personnel: 65,
  }).state;
  const wipedBefore = snapshot(wiped);
  expectDeploymentError(
    () => deployFormationNode(wiped, { id: "det", nodeId: "bde2", location }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  assert.equal(snapshot(wiped), wipedBefore);
  assert.equal(getDeploymentStrength(wiped, "div-main").personnel.total, 0);
});

test("F2 已独立部署实体上的聚合损失不阻碍拆分其他独立部署内部的子树", () => {
  let state = deployFormationNode(smallCampaignState(), {
    id: "det-bde2",
    nodeId: "bde2",
    location,
  });
  state = applyLoss(state, {
    id: "agg-main-only",
    deploymentId: "div-main",
    personnel: 10,
    equipment: { "m1-tank": 1 },
  }).state;
  const before = deployedTotals(state);
  state = deployFormationNode(state, { id: "det-bn3", nodeId: "bn3", location });
  assert.deepEqual(deployedTotals(state), before);
  assert.equal(getDeploymentStrength(state, "det-bde2").personnel.total, 5);
  assert.equal(getDeploymentStrength(state, "det-bn3").personnel.total, 15);
  assert.equal(getDeploymentStrength(state, "div-main").unallocatedLoss.personnel, 10);
  const splitBefore = snapshot(state);
  expectDeploymentError(
    () => deployFormationNode(state, { id: "det-bde1", nodeId: "bde1", location }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  assert.equal(snapshot(state), splitBefore);
  assert.equal(validateOperationalConsistency(state).ok, true);
});

test("F2 独立部署聚合损失归建后只计一次，再次拆分同锚点随损失守恒", () => {
  let state = deployFormationNode(smallCampaignState(), {
    id: "det-bde2",
    nodeId: "bde2",
    location,
  });
  state = applyLoss(state, {
    id: "agg-det",
    deploymentId: "det-bde2",
    personnel: 5,
    equipment: { "m2-ifv": 1 },
  }).state;
  assert.equal(getDeploymentStrength(state, "det-bde2").personnel.total, 15);
  assert.equal(getDeploymentStrength(state, "det-bde2").equipment["m2-ifv"]?.total, 6);
  const beforeReattach = deployedTotals(state);
  state = reattachFormation(state, "det-bde2");
  assert.deepEqual(deployedTotals(state), beforeReattach);
  const merged = getDeploymentStrength(state, "div-main");
  assert.equal(merged.personnel.total, 60);
  assert.equal(merged.equipment["m2-ifv"]?.total, 10);
  assert.equal(merged.unallocatedLoss.records.length, 1);
  assert.equal(merged.unallocatedLoss.personnel, 5);
  assert.equal(state.units?.["div-main"]?.losses.personnel, 5);
  assert.equal(validateOperationalConsistency(state).ok, true);

  // 再次拆分已归建实体锚点：损失明确锚定在 bde2 本身，随拆分带走且只扣一次。
  state = deployFormationNode(state, { id: "det-again", nodeId: "bde2", location });
  assert.deepEqual(deployedTotals(state), beforeReattach);
  assert.equal(getDeploymentStrength(state, "det-again").personnel.total, 15);
  assert.equal(getDeploymentStrength(state, "det-again").unallocatedLoss.records.length, 1);
  assert.equal(state.units?.["det-again"]?.losses.personnel, 5);
  assert.equal(state.units?.["div-main"]?.losses.personnel, 0);
  // 但拆分 bde2 内部下级仍会被未分配损失约束。
  const beforeNested = snapshot(state);
  expectDeploymentError(
    () => deployFormationNode(state, { id: "det-bn3", nodeId: "bn3", location }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  assert.equal(snapshot(state), beforeNested);
  assert.equal(validateOperationalConsistency(state).ok, true);
});

test("F2 上级与下级分别存在损失时拆分/归建守恒且累计损失一致", () => {
  let state = deployFormationNode(smallCampaignState(), {
    id: "det-bde2",
    nodeId: "bde2",
    location,
  });
  state = applyLoss(state, {
    id: "direct-co3",
    formationNodeId: "co3",
    personnel: 2,
    equipment: { "m2-ifv": 1 },
  }).state;
  state = applyLoss(state, {
    id: "agg-main",
    deploymentId: "div-main",
    personnel: 5,
    equipment: { "m1-tank": 1 },
  }).state;
  state = applyLoss(state, {
    id: "agg-det",
    deploymentId: "det-bde2",
    personnel: 3,
    equipment: { "m2-ifv": 1 },
  }).state;
  const before = deployedTotals(state);
  assert.equal(before.personnel, 65 - 2 - 5 - 3);
  assert.equal(before.equipment["m1-tank"], 8);
  assert.equal(before.equipment["m2-ifv"], 9);
  assert.equal(getDeploymentStrength(state, "det-bde2").personnel.total, 15);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, 40);
  const merged = reattachFormation(state, "det-bde2");
  assert.deepEqual(deployedTotals(merged), before);
  assert.equal(merged.units?.["div-main"]?.personnel, 55);
  assert.equal(merged.units?.["div-main"]?.losses.personnel, 10);
  assert.equal(merged.units?.["div-main"]?.losses.equipment["m2-ifv"], 2);
  assert.equal(merged.units?.["div-main"]?.losses.equipment["m1-tank"], 1);
  assert.equal(getDeploymentStrength(merged, "div-main").unallocatedLoss.records.length, 2);
  assert.equal(validateOperationalConsistency(merged).ok, true);
});
