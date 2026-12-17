import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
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
import {
  buildConcentratedDeployment,
  buildSampleState,
  buildSyntheticUsArmoredDivision,
  SAMPLE_DIVISION_ROOT_ID,
} from "../src/orbat/sample-division.js";
import { loadSampleResources } from "../src/orbat/sample-builder.js";
import {
  initializeStore,
  loadPublishedCampaign,
} from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import type { EquipmentCatalog } from "../src/formations/index.js";
import {
  deployedTotals,
  ledgerTotals,
  permanentTotals,
  snapshot,
  unitsTotals,
  type Totals,
} from "./deployment-helpers.js";
import { expectDeploymentError } from "./deployment-helpers.js";
import { makeTempDir } from "./helpers.js";

const assetsDir = resolve(process.cwd(), "assets");
const resources = loadSampleResources(assetsDir);
const catalog: EquipmentCatalog = resources.catalog;
const location = { lon: 9.7, lat: 50.55 };

function subtractTotals(left: Totals, right: Totals): Totals {
  const equipment: Record<string, number> = {};
  const keys = new Set([...Object.keys(left.equipment), ...Object.keys(right.equipment)]);
  for (const key of [...keys].sort()) {
    const value = (left.equipment[key] ?? 0) - (right.equipment[key] ?? 0);
    assert.ok(value >= 0, `装备 ${key} 不应为负`);
    if (value !== 0) equipment[key] = value;
  }
  return { personnel: left.personnel - right.personnel, equipment };
}

function directLedgerTotals(state: Parameters<typeof ledgerTotals>[0]): Totals {
  const equipment: Record<string, number> = {};
  let personnel = 0;
  for (const record of state.lossLedger?.records ?? []) {
    if (record.allocation !== "direct") continue;
    personnel += record.personnel;
    for (const [key, count] of Object.entries(record.equipment ?? {})) {
      if (count !== 0) equipment[key] = (equipment[key] ?? 0) + count;
    }
  }
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) sorted[key] = equipment[key]!;
  return { personnel, equipment: sorted };
}

function checkConservation(
  state: ReturnType<typeof buildSampleState>,
  initial: { deployed: Totals; permanent: Totals },
  log: string[],
): void {
  const suffix = `\n操作序列:\n${log.join("\n")}`;
  const report = validateOperationalConsistency(state, { catalog });
  assert.equal(report.ok, true, `一致性校验失败${suffix}`);
  const deployed = deployedTotals(state, { catalog });
  const permanent = permanentTotals(state, SAMPLE_DIVISION_ROOT_ID, { catalog });
  const ledger = ledgerTotals(state);
  const expectedDeployed = subtractTotals(initial.deployed, ledger);
  const expectedPermanent = subtractTotals(initial.permanent, directLedgerTotals(state));
  assert.deepEqual(deployed, expectedDeployed, `部署总兵力应等于期初减全部损失${suffix}`);
  assert.deepEqual(permanent, expectedPermanent, `永久编制总量应等于期初减直属损失${suffix}`);
  assert.deepEqual(
    report.deployedStrength,
    { ...deployed, complete: true },
    `一致性报告部署总量应与逐实体查询一致${suffix}`,
  );
  assert.deepEqual(unitsTotals(state), deployed, `兼容投影应与部署实体总量一致${suffix}`);
}

test("H3 连续操作：直属战损→逐级拆分→聚合战损→拒绝歧义拆分→归建→存档恢复→全师兵力守恒", () => {
  const log: string[] = [];
  const document = buildSyntheticUsArmoredDivision({ assetsDir }).document;
  let state = buildSampleState({
    document,
    deployments: buildConcentratedDeployment(document),
  });
  const initial = {
    deployed: deployedTotals(state, { catalog }),
    permanent: permanentTotals(state, SAMPLE_DIVISION_ROOT_ID, { catalog }),
  };
  assert.equal(initial.deployed.personnel, 6704);
  checkConservation(state, initial, log);

  const initialSnapshot = snapshot(state);
  const platoonId = "us-3ad-1bde-1bn-a-2";
  const platoonBefore = getDirectStrength(state, platoonId, { catalog });
  const direct = applyLoss(state, {
    id: "chain-direct-platoon",
    formationNodeId: platoonId,
    personnel: 2,
    equipment: { "m1-tank": 1 },
    hour: 1,
    source: "scenario",
  }, { catalog });
  log.push("1 明确排级直属损失 2 人 / m1-tank 1");
  assert.equal(snapshot(state), initialSnapshot, "原始输入状态不应被操作污染");
  state = direct.state;
  assert.equal(direct.record.allocation, "direct");
  assert.equal(getDirectStrength(state, platoonId, { catalog }).personnel.total, platoonBefore.personnel.total - 2);
  assert.equal(state.lossLedger?.records.length, 1);
  checkConservation(state, initial, log);

  const beforeDetachBde = deployedTotals(state, { catalog });
  state = deployFormationNode(state, {
    id: "det-2bde",
    nodeId: "us-3ad-2bde",
    name: "第2旅独立部署",
    location,
  }, { catalog });
  log.push("2 第2旅独立部署");
  assert.deepEqual(deployedTotals(state, { catalog }), beforeDetachBde);
  assert.equal(getDeploymentStrength(state, "blue-3ad-main", { catalog }).includedNodeIds.includes("us-3ad-2bde"), false);
  assert.equal(getDeploymentStrength(state, "det-2bde", { catalog }).includedNodeIds.includes("us-3ad-2bde"), true);
  assert.equal(getCurrentOperationalStrength(state, "us-3ad-2bde", { catalog }).includedNodeIds.includes("us-3ad-2bde-3bn"), true);
  checkConservation(state, initial, log);

  const beforeDetachBn = deployedTotals(state, { catalog });
  state = deployFormationNode(state, {
    id: "det-3bde-1bn",
    nodeId: "us-3ad-3bde-1bn",
    name: "第3旅第1坦克营独立部署",
    location: { lon: 9.85, lat: 50.61 },
  }, { catalog });
  log.push("3 第3旅第1坦克营独立部署");
  assert.deepEqual(deployedTotals(state, { catalog }), beforeDetachBn);
  assert.deepEqual(
    getDeploymentStrength(state, "blue-3ad-main", { catalog }).includedNodeIds
      .filter((id) => getDeploymentStrength(state, "det-2bde", { catalog }).includedNodeIds.includes(id)),
    [],
  );
  checkConservation(state, initial, log);

  const detBeforeAgg = getDeploymentStrength(state, "det-2bde", { catalog });
  const mainBeforeAgg = getDeploymentStrength(state, "blue-3ad-main", { catalog });
  state = applyLoss(state, {
    id: "chain-agg-2bde",
    deploymentId: "det-2bde",
    personnel: 20,
    equipment: { "m1-tank": 2 },
    hour: 3,
    source: "scenario",
  }, { catalog }).state;
  log.push("4 第2旅独立部署发生聚合损失 20 人 / m1-tank 2");
  assert.equal(state.lossLedger?.records.length, 2);
  assert.equal(state.lossLedger?.records[1]?.allocation, "aggregate");
  assert.equal(getDeploymentStrength(state, "det-2bde", { catalog }).personnel.total, detBeforeAgg.personnel.total - 20);
  assert.equal(getDeploymentStrength(state, "blue-3ad-main", { catalog }).personnel.total, mainBeforeAgg.personnel.total);
  checkConservation(state, initial, log);

  const beforeBadSplit = snapshot(state);
  const error = expectDeploymentError(
    () => deployFormationNode(state, {
      id: "det-2bde-1bn",
      nodeId: "us-3ad-2bde-1bn",
      location: { lon: 9.9, lat: 50.6 },
    }, { catalog }),
    "UNRESOLVED_AGGREGATE_LOSS",
  );
  log.push("5 尝试拆分第2旅所属营：按预期拒绝（未分配聚合损失）");
  for (const fragment of ["det-2bde", "us-3ad-2bde-1bn", "人员损失 20", "m1-tank×2"]) {
    assert.equal(error.message.includes(fragment), true, fragment);
  }
  assert.equal(snapshot(state), beforeBadSplit);
  checkConservation(state, initial, log);

  const beforeDetach1bde = deployedTotals(state, { catalog });
  state = deployFormationNode(state, {
    id: "det-1bde",
    nodeId: "us-3ad-1bde",
    location: { lon: 9.6, lat: 50.5 },
  }, { catalog });
  log.push("6 第1旅携带明确排级战损独立部署（允许）");
  assert.deepEqual(deployedTotals(state, { catalog }), beforeDetach1bde);
  assert.deepEqual(
    getCurrentOperationalStrength(state, "us-3ad-1bde", { catalog }).includedNodeIds.sort(),
    getDeploymentStrength(state, "det-1bde", { catalog }).includedNodeIds.sort(),
  );
  checkConservation(state, initial, log);

  for (const id of ["det-3bde-1bn", "det-1bde", "det-2bde"]) {
    const before = deployedTotals(state, { catalog });
    state = reattachFormation(state, id, { catalog });
    log.push(`7 归建 ${id}`);
    assert.deepEqual(deployedTotals(state, { catalog }), before);
  }
  assert.deepEqual(
    state.deployments?.entities.map((entity) => entity.id),
    ["blue-3ad-main"],
  );
  const main = getDeploymentStrength(state, "blue-3ad-main", { catalog });
  assert.equal(main.unallocatedLoss.personnel, 20);
  assert.equal(main.unallocatedLoss.records.length, 1);
  assert.equal(state.units?.["blue-3ad-main"]?.personnel, 6704 - 2 - 20);
  assert.equal(state.units?.["blue-3ad-main"]?.losses.personnel, 22);
  assert.equal(state.units?.["blue-3ad-main"]?.losses.equipment["m1-tank"], 3);
  assert.equal(getPermanentFormationStrength(state, SAMPLE_DIVISION_ROOT_ID, { catalog }).personnel.total, 6702);
  checkConservation(state, initial, log);

  const saveDir = makeTempDir("operational-continuity");
  initializeStore(saveDir, state, undefined, resources);
  const restored = loadPublishedCampaign(saveDir, { log: false }).state;
  log.push("8 跨进程保存与恢复");
  assert.equal(digestOf(restored), digestOf(state));
  assert.equal(snapshot(restored), snapshot(state));
  assert.equal(getDeploymentStrength(restored, "blue-3ad-main", { catalog }).personnel.total, 6682);
  assert.equal(getPermanentFormationStrength(restored, SAMPLE_DIVISION_ROOT_ID, { catalog }).personnel.total, 6702);
  assert.equal(getCurrentOperationalStrength(restored, SAMPLE_DIVISION_ROOT_ID, { catalog }).personnel.total, 6682);
  checkConservation(restored, initial, log);

  const beforeAfterRestore = snapshot(restored);
  const afterRestore = applyLoss(restored, {
    id: "chain-after-restore",
    formationNodeId: platoonId,
    personnel: 1,
  }, { catalog });
  log.push("9 恢复后继续直属扣损");
  assert.equal(snapshot(restored), beforeAfterRestore);
  state = afterRestore.state;
  assert.equal(getDirectStrength(state, platoonId, { catalog }).personnel.total, platoonBefore.personnel.total - 3);
  checkConservation(state, initial, log);
});
