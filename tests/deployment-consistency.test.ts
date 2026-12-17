import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLoss,
  checkOperationalConsistency,
  deployFormationNode,
  reattachFormation,
  validateOperationalConsistency,
} from "../src/deployment/index.js";
import { loadScenario } from "../src/scenario/index.js";
import { resolve } from "node:path";
import { smallCampaignState } from "./deployment-fixture.js";
import { deployedTotals, expectDeploymentError, snapshot } from "./deployment-helpers.js";

test("H2 validateOperationalConsistency 校验有效状态并给出可核对的总量报告", () => {
  let state = smallCampaignState();
  state = applyLoss(state, { id: "d1", formationNodeId: "co1", personnel: 2 }).state;
  state = deployFormationNode(state, { id: "det-bde2", nodeId: "bde2", location: { lon: 10, lat: 51 } });
  state = applyLoss(state, { id: "a1", deploymentId: "div-main", personnel: 5 }).state;
  const report = validateOperationalConsistency(state);
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.deployedStrength, {
    personnel: 58,
    equipment: { "m1-tank": 9, "m2-ifv": 11, "m577-command": 1 },
    complete: true,
  });
  assert.equal(report.deployedStrength.personnel, deployedTotals(state).personnel);
  assert.equal(report.totalStrength.personnel, report.deployedStrength.personnel + report.unassignedStrength.personnel);
  assert.equal(report.permanentStrength.personnel, 63);
  assert.deepEqual(report.entityIds.sort(), ["det-bde2", "div-main"]);
  assert.deepEqual(report.includedNodeIds.sort(), state.formations.nodes.map((node) => node.id).sort());
  assert.deepEqual(report.unassignedNodeIds, []);
});

test("H2 重复部署 ID、未知引用与重复占有均被一致性校验发现", () => {
  const state = structuredClone(smallCampaignState());
  state.deployments!.entities.push(structuredClone(state.deployments!.entities[0]!));
  const duplicateId = expectDeploymentError(
    () => validateOperationalConsistency(state),
    "INCONSISTENT_OPERATIONAL_STATE",
  );
  assert.equal(duplicateId.issues?.some((issue) => issue.code === "DUPLICATE_DEPLOYMENT_ID"), true);

  const unknownNode = structuredClone(smallCampaignState());
  unknownNode.deployments!.entities.push({
    id: "ghost",
    name: "幽灵部署",
    side: "blue",
    kind: "detachment",
    formationNodeId: "missing-node",
    location: { lon: 10, lat: 51 },
  });
  const ghostError = expectDeploymentError(
    () => validateOperationalConsistency(unknownNode),
    "INCONSISTENT_OPERATIONAL_STATE",
  );
  assert.equal(ghostError.issues?.some((issue) => issue.code === "UNKNOWN_FORMATION_NODE"), true);

  const duplicateAnchor = structuredClone(smallCampaignState());
  duplicateAnchor.deployments!.entities.push({
    id: "same-node",
    name: "重复锚定",
    side: "blue",
    kind: "detachment",
    formationNodeId: "div",
    location: { lon: 10, lat: 51 },
  });
  const anchorError = expectDeploymentError(
    () => validateOperationalConsistency(duplicateAnchor),
    "INCONSISTENT_OPERATIONAL_STATE",
  );
  assert.equal(anchorError.issues?.some((issue) => issue.code === "DUPLICATE_DEPLOYMENT"), true);
});

test("H2 超额聚合损失、重复损失与投影不一致均被一致性校验发现", () => {
  const overLoss = structuredClone(smallCampaignState());
  overLoss.lossLedger = {
    schemaVersion: 1,
    records: [
      {
        id: "bad-agg",
        allocation: "aggregate",
        targetNodeId: "div",
        targetDeploymentId: "div-main",
        personnel: 66,
        equipment: { "m1-tank": 20 },
      },
    ],
  };
  const report = checkOperationalConsistency(overLoss);
  assert.equal(report.ok, false);
  assert.equal(report.issues.some((issue) => issue.code === "NEGATIVE_BALANCE" && issue.item === "personnel"), true);
  assert.equal(report.issues.some((issue) => issue.code === "NEGATIVE_BALANCE" && issue.item === "m1-tank"), true);
  expectDeploymentError(() => validateOperationalConsistency(overLoss), "INCONSISTENT_OPERATIONAL_STATE");

  const duplicateLoss = structuredClone(smallCampaignState());
  duplicateLoss.lossLedger = {
    schemaVersion: 1,
    records: [
      { id: "dup", allocation: "aggregate", targetNodeId: "div", targetDeploymentId: "div-main", personnel: 1, equipment: {} },
      { id: "dup", allocation: "aggregate", targetNodeId: "div", targetDeploymentId: "div-main", personnel: 1, equipment: {} },
    ],
  };
  const dup = checkOperationalConsistency(duplicateLoss);
  assert.equal(dup.ok, false);
  assert.equal(dup.issues.some((issue) => issue.code === "DUPLICATE_LOSS"), true);

  const projection = structuredClone(smallCampaignState());
  projection.units!["div-main"]!.personnel = 64;
  projection.units!["ghost"] = structuredClone(projection.units!["div-main"]!);
  projection.units!["ghost"]!.id = "ghost";
  const projectionReport = checkOperationalConsistency(projection);
  assert.equal(projectionReport.ok, false);
  assert.equal(projectionReport.issues.some((issue) => issue.code === "PROJECTION_MISMATCH"), true);
  assert.equal(projectionReport.issues.some((issue) => issue.code === "STALE_UNIT_PROJECTION"), true);
});

test("H2 聚合损失错配多个部署实体可被追踪，非法操作保持原状态", () => {
  let state = deployFormationNode(smallCampaignState(), {
    id: "det-bde2",
    nodeId: "bde2",
    location: { lon: 10, lat: 51 },
  });
  state = applyLoss(state, { id: "agg-det", deploymentId: "det-bde2", personnel: 3 }).state;
  const before = snapshot(state);
  // 构造旧版/损坏的错配记录：目标节点属于 div-main，却声明属于 det-bde2。
  const corrupted = structuredClone(state);
  corrupted.lossLedger!.records[0] = {
    ...corrupted.lossLedger!.records[0]!,
    targetNodeId: "co1",
    targetDeploymentId: "det-bde2",
  };
  const report = checkOperationalConsistency(corrupted);
  assert.equal(report.ok, false);
  assert.equal(report.issues.some((issue) => issue.code === "DUPLICATE_LOSS_ACCOUNTING"), true);
  assert.equal(report.issues.some((issue) => issue.code === "LOSS_DEPLOYMENT_MISMATCH"), true);
  assert.equal(snapshot(state), before);
  assert.equal(validateOperationalConsistency(state).ok, true);

  const damaged = structuredClone(state);
  const invalidSplit = snapshot(damaged);
  expectDeploymentError(
    () => deployFormationNode(damaged, { id: "det-bn3", nodeId: "bn3", location: { lon: 10, lat: 51 } }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  assert.equal(snapshot(damaged), invalidSplit);
});

test("H2 未部署/预备部队单独核算，旧版状态可兼容校验", () => {
  let state = smallCampaignState();
  state = reattachFormation(state, "div-main");
  const unassigned = validateOperationalConsistency(state);
  assert.equal(unassigned.ok, true);
  assert.deepEqual(unassigned.entityIds, []);
  assert.equal(unassigned.deployedStrength.personnel, 0);
  assert.equal(unassigned.unassignedNodeIds.length, state.formations.nodes.length);
  assert.equal(unassigned.unassignedStrength.personnel, 65);
  assert.equal(unassigned.totalStrength.personnel, 65);
  assert.equal(unassigned.permanentStrength.personnel, 65);

  const partial = deployFormationNode(state, {
    id: "prep-bn1",
    nodeId: "bn1",
    location: { lon: 10, lat: 51 },
  });
  const report = validateOperationalConsistency(partial);
  assert.equal(report.ok, true);
  assert.equal(report.deployedStrength.personnel, 25);
  assert.equal(report.unassignedStrength.personnel, 40);
  assert.equal(report.totalStrength.personnel, 65);
  assert.equal(report.unassignedNodeIds.includes("bn1"), false);
  assert.equal(report.unassignedNodeIds.includes("co1"), false);

  const legacy = loadScenario(resolve(process.cwd(), "assets")).openingState;
  const legacyReport = validateOperationalConsistency(legacy);
  assert.equal(legacyReport.ok, true);
  assert.ok(legacyReport.deployedStrength.personnel > 0);
});
