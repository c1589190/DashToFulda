import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  DeploymentError,
  applyTemporaryAssignment,
  assignTemporaryCommand,
  commandableNodes,
  deployFormationNode,
  effectiveCommandRelation,
  effectiveSeat,
  getCurrentOperationalStrength,
  getDeploymentStrength,
  getDirectStrength,
  getEffectiveDeploymentLocation,
  getEffectiveHeadquarters,
  getFormationNodesInMapEntity,
  getFormationSubtree,
  getHeadquartersCommandedUnits,
  getHeadquartersProfile,
  getMapEntityForUnit,
  getPermanentFormationStrength,
  listIndependentDeployments,
  moveDeployment,
  reattachFormation,
  releaseTemporaryAssignment,
  releaseTemporaryCommand,
  type DeploymentStateView,
} from "../src/deployment/index.js";
import { loadScenario } from "../src/scenario/index.js";
import { smallCampaignState } from "./deployment-fixture.js";

test("B1 整师集中部署、旅/营/连独立部署、多级嵌套、归建与兵力去重", () => {
  let state = smallCampaignState();
  const full = getPermanentFormationStrength(state, "div");
  assert.equal(getDeploymentStrength(state, "div-main").includedNodeIds.length, 9);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, full.personnel.total);

  state = deployFormationNode(state, {
    id: "bde2-det",
    nodeId: "bde2",
    name: "第2旅独立部署",
    location: { lon: 9.7, lat: 50.55 },
  });
  state = deployFormationNode(state, {
    id: "bn1-det",
    nodeId: "bn1",
    name: "第1坦克营独立部署",
    location: { lon: 9.8, lat: 50.6 },
  });
  state = deployFormationNode(state, {
    id: "co1-det",
    nodeId: "co1",
    name: "第1坦克连独立部署",
    location: { lon: 9.85, lat: 50.62 },
  });
  const entities = listIndependentDeployments(state);
  assert.deepEqual(entities.map((entity) => entity.id).sort(), ["bde2-det", "bn1-det", "co1-det", "div-main"]);

  const main = getDeploymentStrength(state, "div-main");
  const bde2 = getDeploymentStrength(state, "bde2-det");
  const bn1 = getDeploymentStrength(state, "bn1-det");
  const co1 = getDeploymentStrength(state, "co1-det");
  assert.equal(main.includedNodeIds.includes("bde2"), false);
  assert.equal(main.includedNodeIds.includes("bn3"), false);
  assert.equal(main.includedNodeIds.includes("bn1"), false);
  assert.equal(main.includedNodeIds.includes("co1"), false);
  assert.equal(main.includedNodeIds.includes("co2"), false);
  assert.equal(main.includedNodeIds.includes("bn2"), true);
  assert.equal(bn1.includedNodeIds.includes("co1"), false);
  assert.equal(bn1.includedNodeIds.includes("co2"), true);
  assert.deepEqual(co1.includedNodeIds, ["co1"]);
  const totals = [main, bde2, bn1, co1];
  assert.equal(totals.reduce((sum, item) => sum + item.personnel.total, 0), full.personnel.total);
  for (const key of Object.keys(full.equipment)) {
    const sum = totals.reduce((acc, item) => acc + (item.equipment[key]?.total ?? 0), 0);
    assert.equal(sum, full.equipment[key]?.total, key);
  }
  // 永久编制查询仍能找到全部下级且不受部署影响。
  assert.equal(getPermanentFormationStrength(state, "div").includedNodeIds.length, 9);
  assert.equal(getFormationSubtree(state, "bde1").nodes.length, 5);
  assert.deepEqual(getCurrentOperationalStrength(state, "div").includedNodeIds.sort(), main.includedNodeIds.sort());

  // 未独立部署节点继承最近祖先部署位置。
  assert.deepEqual(getEffectiveDeploymentLocation(state, "co2"), {
    deploymentId: "bn1-det",
    location: { lon: 9.8, lat: 50.6 },
    inherited: true,
  });
  assert.deepEqual(getEffectiveDeploymentLocation(state, "bn2"), {
    deploymentId: "div-main",
    location: { lon: 9.5, lat: 50.5 },
    inherited: true,
  });
  assert.deepEqual(getEffectiveDeploymentLocation(state, "co1"), {
    deploymentId: "co1-det",
    location: { lon: 9.85, lat: 50.62 },
    inherited: false,
  });
  // 节点永久 parent_id 未改变。
  assert.equal(state.formations.nodes.find((node) => node.id === "co1")?.parent_id, "bn1");
  assert.equal(state.formations.nodes.find((node) => node.id === "bde2")?.parent_id, "div");

  // 归建后兵力恢复且不重复。
  const reattached = reattachFormation(state, "bde2-det");
  assert.equal(getDeploymentStrength(reattached, "div-main").includedNodeIds.includes("bde2"), true);
  assert.equal(getDeploymentStrength(reattached, "div-main").includedNodeIds.includes("bn1"), false);
  assert.equal(
    getDeploymentStrength(reattached, "div-main").personnel.total +
      getDeploymentStrength(reattached, "bn1-det").personnel.total +
      getDeploymentStrength(reattached, "co1-det").personnel.total,
    full.personnel.total,
  );
  assert.throws(
    () => deployFormationNode(state, { nodeId: "bde2", location: { lon: 9, lat: 50 } }),
    (error: unknown) => error instanceof DeploymentError && error.code === "DUPLICATE_DEPLOYMENT",
  );
  const moved = moveDeployment(state, "bde2-det", { lon: 9.75, lat: 50.58 });
  assert.deepEqual(getEffectiveDeploymentLocation(moved, "bn3")?.location, { lon: 9.75, lat: 50.58 });
  assert.equal(moved.units?.["bde2-det"]?.location.lon, 9.75);
});

test("B2 指挥部直属兵力与所辖兵力区分（显式与旧版状态）", () => {
  let state = smallCampaignState();
  state = deployFormationNode(state, {
    id: "bde2-det",
    nodeId: "bde2",
    name: "第2旅独立部署",
    location: { lon: 9.7, lat: 50.55 },
  });
  const profile = getHeadquartersProfile(state, "div-main");
  assert.equal(profile.headquarters.id, "div-main");
  assert.equal(profile.organicStrength.personnel.total, 10);
  assert.equal(profile.organicStrength.equipment["m577-command"]?.total, 1);
  assert.equal(profile.commandedUnits.length, 1);
  assert.equal(profile.commandedUnits[0]?.deployment.id, "bde2-det");
  assert.equal(profile.commandedStrength.personnel.total, 65);
  assert.equal(profile.commandedStrength.personnel.total > profile.organicStrength.personnel.total, true);
  assert.equal(profile.seatId, "blue:fulda");
  assert.deepEqual(getHeadquartersCommandedUnits(state, "div-main").map((item) => item.deployment.id), ["bde2-det"]);
  const effectiveHq = getEffectiveHeadquarters(state, "co3");
  assert.equal(effectiveHq?.deploymentId, "div-main");
  assert.equal(effectiveHq?.hq.echelon, "division");
  assert.equal(effectiveHq?.inherited, true);

  // 旧版无 deployments 状态：从 units 推导，不写盘。
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const legacy = scenario.openingState as DeploymentStateView;
  assert.equal(legacy.deployments, undefined);
  const legacyHq = getEffectiveHeadquarters(legacy, "blue-11acr");
  assert.equal(legacyHq?.deploymentId, "blue-central-hq");
  assert.equal(legacyHq?.inherited, true);
  const legacyProfile = getHeadquartersProfile(legacy, "blue-central-hq");
  assert.equal(legacyProfile.organicStrength.personnel.total, 32);
  assert.deepEqual(
    legacyProfile.commandedUnits.map((item) => item.deployment.id),
    ["blue-11acr", "blue-3ad"],
  );
  assert.equal(legacyProfile.commandedStrength.personnel.total, 32 + 140 + 130);
  assert.equal(listIndependentDeployments(legacy).length, 12);
  assert.equal(getMapEntityForUnit(legacy, "blue-11acr")?.id, "map:blue-11acr");
  assert.equal(getMapEntityForUnit(legacy, "blue-3ad")?.deploymentId, "blue-3ad");
  const nodesInMap = getFormationNodesInMapEntity(legacy, "map:blue-11acr");
  assert.deepEqual(nodesInMap.map((node) => node.id), ["blue-11acr"]);
  assert.equal(getEffectiveDeploymentLocation(legacy, "blue-11acr")?.location.lon, 9.64);
  assert.equal(getFormationNodesInMapEntity(legacy, "map:blue-3ad").length, 1);
  assert.equal(getDirectStrength(legacy, "blue-11acr").personnel.total, 140);
});

test("B3 临时指挥配属、解除、重复/循环/跨阵营拒绝与有效指挥链", () => {
  const state = smallCampaignState();
  const tree = state.formations;
  let assignments = { ...state.commandAssignments };
  assert.equal(effectiveSeat(tree, assignments, "co1"), "blue:fulda");
  assignments = applyTemporaryAssignment(tree, assignments, "bde2", "blue:northag");
  assert.equal(effectiveSeat(tree, assignments, "co3"), "blue:northag");
  assert.equal(effectiveSeat(tree, assignments, "bde1"), "blue:fulda");
  assert.equal(commandableNodes(tree, assignments, "blue:northag").includes("co3"), true);
  assert.equal(tree.nodes.find((node) => node.id === "bde2")?.parent_id, "div");
  assert.throws(
    () => applyTemporaryAssignment(tree, assignments, "bde2", "blue:northag"),
    (error: unknown) => (error as { code?: string }).code === "DUPLICATE_ASSIGNMENT",
  );
  assert.throws(
    () => applyTemporaryAssignment(tree, assignments, "bde2", "red:fulda"),
    (error: unknown) => (error as { code?: string }).code === "ILLEGAL_CROSS_SIDE_ASSIGNMENT",
  );
  assert.throws(
    () => applyTemporaryAssignment(tree, assignments, "missing", "blue:fulda"),
    (error: unknown) => (error as { code?: string }).code === "UNKNOWN_ASSIGNMENT_NODE",
  );
  const released = releaseTemporaryAssignment(assignments, "bde2");
  assert.equal(effectiveSeat(tree, released, "co3"), "blue:fulda");

  let relations: Record<string, import("../src/formations/command-links.js").TemporaryCommandLink> = {};
  relations = assignTemporaryCommand(tree, relations, "bde2", "bde1", "临时加强");
  assert.equal(relations["bde2"]?.superiorNodeId, "bde1");
  assert.equal(effectiveCommandRelation(tree, relations, "bde2").source, "temporary");
  assert.equal(effectiveCommandRelation(tree, relations, "bde2").effectiveSuperiorId, "bde1");
  assert.equal(tree.nodes.find((node) => node.id === "bde2")?.parent_id, "div");
  assert.throws(
    () => assignTemporaryCommand(tree, relations, "bde2", "bde1"),
    (error: unknown) => (error as { code?: string }).code === "DUPLICATE_COMMAND_LINK",
  );
  assert.throws(
    () => assignTemporaryCommand(tree, relations, "bde1", "co1"),
    (error: unknown) => (error as { code?: string }).code === "COMMAND_CYCLE",
  );
  assert.throws(
    () => assignTemporaryCommand(tree, relations, "div", "div"),
    (error: unknown) => (error as { code?: string }).code === "COMMAND_CYCLE",
  );
  assert.throws(
    () => assignTemporaryCommand(tree, relations, "div", "missing"),
    (error: unknown) => (error as { code?: string }).code === "UNKNOWN_COMMAND_NODE",
  );
  const releasedRelations = releaseTemporaryCommand(relations, "bde2");
  assert.equal(effectiveCommandRelation(tree, releasedRelations, "bde2").source, "permanent");

  // 跨阵营指挥链接拒绝：以无阵营战区根连接蓝红双方。
  const mixedTree = {
    root_id: "theater",
    nodes: [
      {
        id: "theater",
        parent_id: null,
        direct: { personnel: { status: "known" as const, value: 0 }, equipment: {} },
      },
      {
        id: "blue-unit",
        parent_id: "theater",
        side: "blue" as const,
        echelon: "company" as const,
        direct: { personnel: { status: "known" as const, value: 1 }, equipment: {} },
      },
      {
        id: "red-unit",
        parent_id: "theater",
        side: "red" as const,
        echelon: "company" as const,
        direct: { personnel: { status: "known" as const, value: 1 }, equipment: {} },
      },
    ],
  };
  assert.throws(
    () => assignTemporaryCommand(mixedTree, {}, "blue-unit", "red-unit"),
    (error: unknown) => (error as { code?: string }).code === "CROSS_SIDE_COMMAND_LINK",
  );
});
