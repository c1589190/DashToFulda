import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  applyLoss,
  deployFormationNode,
  getDeploymentStrength,
  getDirectStrength,
  reattachFormation,
  syncUnitProjection,
  validateOperationalConsistency,
} from "../src/deployment/index.js";
import {
  normalizeEquipmentCatalog,
  type EquipmentCatalog,
} from "../src/formations/index.js";
import {
  initializeStore,
  loadPublishedCampaign,
} from "../src/storage/campaign-store.js";
import { smallCampaignState, smallFormationTree } from "./deployment-fixture.js";
import {
  deployedTotals,
  expectDeploymentError,
  snapshot,
} from "./deployment-helpers.js";
import { makeTempDir } from "./helpers.js";

const catalog: EquipmentCatalog = normalizeEquipmentCatalog(
  JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/equipment-catalog.json"), "utf8")),
);

test("G1 聚合损失后再直属扣损不能超过部署实际余额", () => {
  const damaged = applyLoss(smallCampaignState(), {
    id: "agg-64",
    deploymentId: "div-main",
    personnel: 64,
  }).state;
  const before = snapshot(damaged);
  expectDeploymentError(
    () => applyLoss(damaged, { formationNodeId: "co1", personnel: 5 }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(damaged), before);
  assert.equal(getDirectStrength(damaged, "co1").personnel.total, 10);

  // 恰好用尽剩余 1 人允许，之后任何额外损失都被拒绝。
  const exhausted = applyLoss(damaged, { formationNodeId: "co1", personnel: 1 }).state;
  assert.equal(getDirectStrength(exhausted, "co1").personnel.total, 9);
  assert.equal(getDeploymentStrength(exhausted, "div-main").personnel.total, 0);
  assert.equal(deployedTotals(exhausted).personnel, 0);
  const exhaustedBefore = snapshot(exhausted);
  expectDeploymentError(
    () => applyLoss(exhausted, { formationNodeId: "co1", personnel: 1 }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(exhausted, { deploymentId: "div-main", personnel: 1 }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(exhausted), exhaustedBefore);
  assert.equal(validateOperationalConsistency(exhausted).ok, true);
});

test("G1 先直属损失再聚合超额拒绝，合计恰等于初始库存通过", () => {
  let state = applyLoss(smallCampaignState(), {
    id: "direct-5",
    formationNodeId: "co1",
    personnel: 5,
  }).state;
  const before = snapshot(state);
  expectDeploymentError(
    () => applyLoss(state, { deploymentId: "div-main", personnel: 61 }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(state), before);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, 60);
  state = applyLoss(state, { id: "agg-60", deploymentId: "div-main", personnel: 60 }).state;
  assert.equal(deployedTotals(state).personnel, 0);
  assert.equal(getDirectStrength(state, "co1").personnel.total, 5);
  assert.equal(state.units?.["div-main"]?.losses.personnel, 65);
  assert.equal(validateOperationalConsistency(state).ok, true);
});

test("G2 人员合法但装备超额时整笔拒绝且不改动人员或装备", () => {
  const state = smallCampaignState();
  const before = snapshot(state);
  expectDeploymentError(
    () => applyLoss(state, {
      formationNodeId: "co1",
      personnel: 2,
      equipment: { "m1-tank": 5 },
    }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(state, {
      deploymentId: "div-main",
      personnel: 5,
      equipment: { "m1-tank": 999 },
    }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(state), before);
  assert.equal(getDirectStrength(state, "co1").personnel.total, 10);
  assert.equal(getDirectStrength(state, "co1").equipment["m1-tank"]?.total, 4);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, 65);
  assert.equal(getDeploymentStrength(state, "div-main").equipment["m1-tank"]?.total, 9);
});

test("G2 某型号装备全部损失后再次扣减（聚合或直属）均拒绝", () => {
  let state = applyLoss(smallCampaignState(), {
    id: "all-tanks",
    deploymentId: "div-main",
    equipment: { "m1-tank": 9 },
  }, { catalog }).state;
  assert.equal(getDeploymentStrength(state, "div-main").equipment["m1-tank"]?.total, 0);
  assert.equal(getDirectStrength(state, "co1").equipment["m1-tank"]?.total, 4);
  const before = snapshot(state);
  expectDeploymentError(
    () => applyLoss(state, { deploymentId: "div-main", equipment: { "m1-tank": 1 } }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(state, { formationNodeId: "co1", equipment: { "m1-tank": 1 } }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(state), before);
  assert.equal(validateOperationalConsistency(state).ok, true);
});

test("G2 重复损失事件 ID 拒绝重复扣减，聚合与直属路径一致", () => {
  const first = applyLoss(smallCampaignState(), {
    id: "dup-direct",
    formationNodeId: "co1",
    personnel: 1,
    equipment: { "m1-tank": 1 },
  }, { catalog });
  const before = snapshot(first.state);
  expectDeploymentError(
    () => applyLoss(first.state, {
      id: "dup-direct",
      formationNodeId: "co1",
      personnel: 1,
      equipment: { "m1-tank": 1 },
    }, { catalog }),
    "DUPLICATE_LOSS",
  );
  assert.equal(snapshot(first.state), before);
  assert.equal(first.state.lossLedger?.records.length, 1);
  assert.equal(getDirectStrength(first.state, "co1").personnel.total, 9);

  const second = applyLoss(first.state, {
    id: "dup-agg",
    deploymentId: "div-main",
    personnel: 2,
  });
  const beforeAgg = snapshot(second.state);
  expectDeploymentError(
    () => applyLoss(second.state, {
      id: "dup-agg",
      deploymentId: "div-main",
      personnel: 2,
    }),
    "DUPLICATE_LOSS",
  );
  assert.equal(snapshot(second.state), beforeAgg);
  assert.equal(second.state.lossLedger?.records.length, 2);
  assert.equal(getDeploymentStrength(second.state, "div-main").personnel.total, 62);
});

test("G2 不同装备别名指向同一型号时合并校验，不能绕过库存限制", () => {
  const state = smallCampaignState();
  const before = snapshot(state);
  expectDeploymentError(
    () => applyLoss(state, {
      formationNodeId: "co1",
      equipment: { "M1 坦克": 3, "m1-tank": 2 },
    }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(state, {
      deploymentId: "div-main",
      equipment: { "M1 坦克": 5, "m1-tank": 5 },
    }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(state), before);

  const direct = applyLoss(state, {
    id: "alias-direct",
    formationNodeId: "co1",
    equipment: { "M1 坦克": 2, "m1-tank": 1 },
  }, { catalog });
  assert.deepEqual(direct.record.equipment, { "m1-tank": 3 });
  assert.equal(getDirectStrength(direct.state, "co1").equipment["m1-tank"]?.total, 1);

  const aggregate = applyLoss(state, {
    id: "alias-agg",
    deploymentId: "div-main",
    equipment: { "M1 坦克": 1, "m1-tank": 2 },
  }, { catalog });
  assert.deepEqual(aggregate.record.equipment, { "m1-tank": 3 });
  assert.equal(getDeploymentStrength(aggregate.state, "div-main").equipment["m1-tank"]?.total, 6);
  assert.equal(aggregate.state.units?.["div-main"]?.losses.equipment["m1-tank"], 3);
  assert.equal(validateOperationalConsistency(aggregate.state).ok, true);
});

test("G2 未知数量装备不得按零或无限库存处理", () => {
  const tree = smallFormationTree();
  const co1 = tree.nodes.find((node) => node.id === "co1")!;
  co1.direct.equipment!["m1-tank"] = { status: "unknown", note: "未上报" };
  const base = smallCampaignState();
  base.formations = tree;
  const state = syncUnitProjection(base, { catalog });
  const summary = getDeploymentStrength(state, "div-main", { catalog });
  assert.equal(summary.complete, false);
  assert.equal(summary.equipment["m1-tank"]?.complete, false);
  assert.equal(summary.equipment["m1-tank"]?.hasUnknown, true);
  const before = snapshot(state);
  expectDeploymentError(
    () => applyLoss(state, { formationNodeId: "co1", equipment: { "m1-tank": 1 } }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(state, { deploymentId: "div-main", equipment: { "m1-tank": 1 } }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(state), before);
  assert.equal(validateOperationalConsistency(state, { catalog }).ok, true);
});

test("G2 受损单位归建后累计损失一致，再次归建/扣损不重复计算", () => {
  let state = deployFormationNode(smallCampaignState(), {
    id: "det-bde2",
    nodeId: "bde2",
    location: { lon: 10, lat: 51 },
  });
  state = applyLoss(state, {
    id: "det-agg",
    deploymentId: "det-bde2",
    personnel: 4,
    equipment: { "m2-ifv": 1 },
  }, { catalog }).state;
  const beforeMerge = deployedTotals(state, { catalog });
  state = reattachFormation(state, "det-bde2");
  assert.deepEqual(deployedTotals(state, { catalog }), beforeMerge);
  assert.equal(state.units?.["div-main"]?.losses.personnel, 4);
  assert.equal(state.units?.["div-main"]?.losses.equipment["m2-ifv"], 1);
  state = applyLoss(state, {
    id: "direct-co3-after-merge",
    formationNodeId: "co3",
    personnel: 2,
  }, { catalog }).state;
  assert.equal(state.units?.["div-main"]?.losses.personnel, 6);
  assert.equal(getDeploymentStrength(state, "div-main", { catalog }).personnel.total, 59);
  expectDeploymentError(
    () => applyLoss(state, { id: "det-agg", formationNodeId: "co3", personnel: 1 }, { catalog }),
    "DUPLICATE_LOSS",
  );
  assert.equal(validateOperationalConsistency(state, { catalog }).ok, true);
});

test("G2 存档恢复后使用实际余额扣损，超额拒绝且合法扣减守恒", () => {
  const saved = applyLoss(smallCampaignState(), {
    id: "saved-agg",
    deploymentId: "div-main",
    personnel: 30,
    equipment: { "m1-tank": 2 },
  }, { catalog }).state;
  const saveDir = makeTempDir("loss-bounds");
  initializeStore(saveDir, saved);
  const restored = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(JSON.stringify(restored), JSON.stringify(saved));
  assert.equal(validateOperationalConsistency(restored, { catalog }).ok, true);
  const before = snapshot(restored);
  expectDeploymentError(
    () => applyLoss(restored, { deploymentId: "div-main", personnel: 36 }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  expectDeploymentError(
    () => applyLoss(restored, { formationNodeId: "co1", personnel: 40 }, { catalog }),
    "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(snapshot(restored), before);
  const exhausted = applyLoss(restored, {
    id: "consume-rest",
    deploymentId: "div-main",
    personnel: 35,
    equipment: { "m1-tank": 7 },
  }, { catalog }).state;
  assert.equal(deployedTotals(exhausted, { catalog }).personnel, 0);
  assert.equal(getDeploymentStrength(exhausted, "div-main", { catalog }).equipment["m1-tank"]?.total, 0);
  assert.equal(exhausted.units?.["div-main"]?.equipment["m1-tank"], undefined);
  assert.equal(validateOperationalConsistency(exhausted, { catalog }).ok, true);
});
