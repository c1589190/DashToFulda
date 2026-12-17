import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DeploymentError,
  applyLoss,
  assignTemporaryCommand,
  deployFormationNode,
  getDeploymentStrength,
  getDirectStrength,
  getHeadquartersProfile,
  getPermanentFormationStrength,
  reattachFormation,
  type DeploymentStateView,
} from "../src/deployment/index.js";
import {
  FormationError,
  instantiateTemplate,
  normalizeEquipmentCatalog,
  normalizeTemplateLibrary,
  validateFormationTree,
} from "../src/formations/index.js";
import { Logger } from "../src/logging/index.js";
import { smallCampaignState, smallFormationTree } from "./deployment-fixture.js";
import { MemorySink } from "./helpers.js";

const catalog = normalizeEquipmentCatalog(
  JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/equipment-catalog.json"), "utf8")),
);
const templates = normalizeTemplateLibrary(
  JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/templates/us-army-1980.json"), "utf8")),
);

test("B4 直属节点损失扣减、别名装备解析、拒绝负库存与重复损失", () => {
  const state = smallCampaignState();
  const beforeDigest = JSON.stringify(state);
  const applied = applyLoss(state, {
    id: "loss-direct-1",
    formationNodeId: "co1",
    personnel: 2,
    equipment: { "M1 坦克": 1 },
    hour: 4,
    source: "test",
    note: "PRIVATE_SHOULD_NOT_LOG",
  }, { catalog });
  assert.equal(JSON.stringify(state), beforeDigest, "原始状态不被修改");
  assert.equal(applied.record.allocation, "direct");
  assert.equal(applied.record.targetNodeId, "co1");
  assert.equal(applied.record.personnel, 2);
  assert.deepEqual(applied.record.equipment, { "m1-tank": 1 });
  const co1 = getDirectStrength(applied.state, "co1");
  assert.equal(co1.personnel.total, 8);
  assert.equal(co1.equipment["m1-tank"]?.total, 3);
  const fullBefore = getPermanentFormationStrength(state, "div");
  const fullAfter = getPermanentFormationStrength(applied.state, "div");
  assert.equal(fullAfter.personnel.total, fullBefore.personnel.total - 2);
  assert.equal(fullAfter.equipment["m1-tank"]?.total, (fullBefore.equipment["m1-tank"]?.total ?? 0) - 1);
  const main = getDeploymentStrength(applied.state, "div-main");
  assert.equal(main.personnel.total, fullBefore.personnel.total - 2);
  assert.equal(main.unallocatedLoss.personnel, 0);
  const unit = applied.state.units?.co1 ?? applied.state.units?.["div-main"];
  assert.ok(unit);
  const mainUnit = applied.state.units?.["div-main"];
  assert.equal(mainUnit?.losses.personnel, 2);
  assert.equal(mainUnit?.losses.equipment["m1-tank"], 1);

  assert.throws(
    () => applyLoss(applied.state, { formationNodeId: "co1", personnel: 2, equipment: { "m1-tank": 1 }, id: "loss-direct-1" }, { catalog }),
    (error: unknown) => error instanceof DeploymentError && error.code === "DUPLICATE_LOSS",
  );
  assert.throws(
    () => applyLoss(applied.state, { formationNodeId: "co1", personnel: 999 }, { catalog }),
    (error: unknown) => error instanceof DeploymentError && error.code === "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.throws(
    () => applyLoss(applied.state, { formationNodeId: "co1", equipment: { "m1-tank": 99 } }, { catalog }),
    (error: unknown) => error instanceof DeploymentError && error.code === "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.equal(getDirectStrength(applied.state, "co1").personnel.total, 8);

  const unknownTree = smallFormationTree();
  unknownTree.nodes.find((node) => node.id === "co2")!.direct.personnel = {
    status: "unknown",
    note: "未上报",
  };
  const unknownState: DeploymentStateView = { formations: unknownTree, units: {} };
  assert.throws(
    () => applyLoss(unknownState, { formationNodeId: "co2", personnel: 1 }),
    (error: unknown) => error instanceof DeploymentError && error.code === "LOSS_EXCEEDS_AVAILABLE",
  );
});

test("B4 多节点部署聚合损失不虚构下级分摊，损失反映到汇总且不重复", () => {
  const state = smallCampaignState();
  const beforeCo1 = getDirectStrength(state, "co1");
  const fullBefore = getPermanentFormationStrength(state, "div");
  const applied = applyLoss(state, {
    id: "loss-agg-1",
    deploymentId: "div-main",
    personnel: 10,
    equipment: { "m1-tank": 2 },
    hour: 4,
    source: "3B",
  }, { catalog });
  assert.equal(applied.record.allocation, "aggregate");
  assert.equal(applied.record.targetNodeId, "div");
  assert.equal(applied.record.targetDeploymentId, "div-main");
  // 下级排/连直属数量不被虚构修改。
  assert.deepEqual(getDirectStrength(applied.state, "co1"), beforeCo1);
  assert.equal(getPermanentFormationStrength(applied.state, "div").personnel.total, fullBefore.personnel.total);
  const main = getDeploymentStrength(applied.state, "div-main");
  assert.equal(main.personnel.total, fullBefore.personnel.total - 10);
  assert.equal(main.equipment["m1-tank"]?.total, (fullBefore.equipment["m1-tank"]?.total ?? 0) - 2);
  assert.equal(main.unallocatedLoss.personnel, 10);
  assert.deepEqual(main.unallocatedLoss.equipment, { "m1-tank": 2 });
  assert.equal(main.unallocatedLoss.records.length, 1);
  assert.equal(applied.state.units?.["div-main"]?.personnel, fullBefore.personnel.total - 10);
  assert.equal(applied.state.units?.["div-main"]?.losses.personnel, 10);
  assert.equal(applied.state.units?.["div-main"]?.losses.equipment["m1-tank"], 2);

  // 再叠加一次节点直属损失：两种损失都反映到当前作战兵力，且累计损失一致。
  const combined = applyLoss(applied.state, {
    id: "loss-direct-2",
    formationNodeId: "co1",
    personnel: 2,
    equipment: { "m1-tank": 1 },
  }, { catalog });
  const combinedMain = getDeploymentStrength(combined.state, "div-main");
  assert.equal(combinedMain.personnel.total, fullBefore.personnel.total - 12);
  assert.equal(combinedMain.equipment["m1-tank"]?.total, (fullBefore.equipment["m1-tank"]?.total ?? 0) - 3);
  assert.equal(combinedMain.unallocatedLoss.personnel, 10);
  assert.equal(combined.state.units?.["div-main"]?.losses.personnel, 12);
  assert.equal(combined.state.units?.["div-main"]?.losses.equipment["m1-tank"], 3);

  const currentDiv = combined.state;
  assert.throws(
    () => applyLoss(currentDiv, { deploymentId: "div-main", personnel: 9999 }, { catalog }),
    (error: unknown) => error instanceof DeploymentError && error.code === "LOSS_EXCEEDS_AVAILABLE",
  );
  assert.throws(
    () => applyLoss(currentDiv, { deploymentId: "div-main", equipment: { "m1-tank": 999 } }, { catalog }),
    (error: unknown) => error instanceof DeploymentError && error.code === "LOSS_EXCEEDS_AVAILABLE",
  );
  // 聚合损失不会因查询指挥部所辖兵力而重复扣除。
  const profile = getHeadquartersProfile(combined.state, "div-main", { catalog });
  assert.equal(profile.commandedStrength.personnel.total, fullBefore.personnel.total - 12);
});

test("B4/日志 结构化事件覆盖编制、部署与损失关键路径且不泄露敏感文本", () => {
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  let state = smallCampaignState();
  state = deployFormationNode(state, {
    id: "bde2-det",
    nodeId: "bde2",
    name: "第2旅",
    location: { lon: 9.7, lat: 50.55 },
  }, { logger });
  state = reattachFormation(state, "bde2-det", { logger });
  assert.equal(sink.records.some((record) => record.event === "deployment.detached"), true);
  assert.equal(sink.records.some((record) => record.event === "deployment.reattached"), true);
  try {
    deployFormationNode(state, {
      id: "div-dup",
      nodeId: "div",
      location: { lon: 9.5, lat: 50.5 },
    }, { logger });
  } catch {
    // 预期重复部署失败。
  }
  const rejected = sink.records.find(
    (record) => record.event === "deployment.validation_failed" && record.errorCode === "DUPLICATE_DEPLOYMENT",
  );
  assert.ok(rejected);
  assert.equal(rejected.counts?.officialStateChanged, false);
  assert.equal(rejected.operation, "deployment");

  try {
    assignTemporaryCommand(state.formations, {}, "bde1", "co1", undefined, logger);
  } catch {
    // 预期循环指挥失败。
  }
  assert.equal(
    sink.records.some(
      (record) => record.event === "deployment.validation_failed" && record.errorCode === "COMMAND_CYCLE",
    ),
    true,
  );

  const applied = applyLoss(state, {
    id: "loss-log",
    formationNodeId: "co1",
    personnel: 1,
    note: "PRIVATE_ORDER_SHOULD_NOT_LOG",
  }, { catalog, logger });
  assert.ok(applied.record);
  assert.equal(sink.records.some((record) => record.event === "formation.loss_applied"), true);

  try {
    validateFormationTree(
      {
        root_id: "a",
        nodes: [
          { id: "a", parent_id: null, direct: { personnel: { status: "unknown" } } },
          { id: "b", parent_id: "missing", direct: { personnel: { status: "unknown" } } },
        ],
      },
      logger,
    );
  } catch (error) {
    assert.ok(error instanceof FormationError);
  }
  assert.equal(
    sink.records.some((record) => record.event === "formation.validation_failed" && record.errorCode === "UNKNOWN_FORMATION_PARENT"),
    true,
  );
  instantiateTemplate(templates.templates["us-tank-platoon"]!, { side: "blue" }, logger);
  assert.equal(sink.records.some((record) => record.event === "formation.instantiated"), true);
  const serialized = JSON.stringify(sink.records);
  assert.equal(serialized.includes("PRIVATE_ORDER_SHOULD_NOT_LOG"), false);
  assert.equal(serialized.includes("PRIVATE_"), false);
});
