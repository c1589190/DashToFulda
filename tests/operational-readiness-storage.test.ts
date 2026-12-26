import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { openGame, readStartup } from "../src/config/startup.js";
import { deployFormationNode, moveDeployment, moveDeployments, reattachFormation } from "../src/deployment/state-ops.js";
import { currentCombatPowerRuling } from "../src/deployment/combat-power-ruling.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import { combatSelectionSchema } from "../src/model/combat-rules.js";
import type { CampaignState } from "../src/model/campaign.js";
import { correctReadiness, effectiveReadinessAccess, setReadinessRoute } from "../src/readiness/access.js";
import { advanceReadiness } from "../src/readiness/advance.js";
import { deploymentReadinessForNode, initializeDeploymentReadiness } from "../src/readiness/formation.js";
import { projectReadinessForSeat } from "../src/readiness/projection.js";
import { parseReadinessRules, readReadinessRules } from "../src/readiness/rules.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain, readCurrentPointer } from "../src/storage/campaign-store.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { digestOf } from "../src/storage/digest.js";
import { readTimelineStateRef, writeTimelineStateSnapshot } from "../src/timeline/state.js";
import { nodeStateForView, readTimelineView } from "../src/timeline/store.js";
import type { CorrectionChange } from "../src/timeline/types.js";
import { hashFiles, makeTempDir } from "./helpers.js";
import { buildTimelineRounds, createTimelineSave, forkFromOpening, openTimelineRuntime, upgradeEnv } from "./timeline-helpers.js";
import { components } from "./r2-isolated-helpers.js";

const selection = combatSelectionSchema.parse(JSON.parse(readFileSync("tests/fixtures/readiness-r2.json", "utf8")));
const rules = parseReadinessRules(selection.rules.readiness);
const hour = 3600;
const blue = "blue-11acr";
const red = "red-1st-armor";

function ready(state: CampaignState, id: string) {
  const entity = state.deployments?.entities.find(row => row.id === id);
  assert.ok(entity?.readiness);
  return entity.readiness;
}

function syntheticOpening() {
  const parent = makeTempDir("operational-readiness");
  const saveDir = join(parent, "test-game");
  const config = { ...readStartup(), assetsDir: "tests/fixtures", combatRules: selection };
  openGame(config, saveDir);
  return { parent, saveDir, state: loadPublishedCampaign(saveDir, { log: false }).state };
}

test("R2 合成开局部署持有唯一战备；H+4 重载结算续入下一轮并拒绝旧时段", () => {
  const { saveDir, state } = syntheticOpening();
  const loadedRules = readReadinessRules(saveDir, state.combatRules!);
  assert.equal(ready(state, blue).organization, 80);
  assert.equal(state.r1, undefined);
  const pointer = readCurrentPointer(saveDir);
  const copy = structuredClone(state);
  const arrival = (id: string, normal: boolean) => setReadinessRoute(ready(copy, id), {
    supply: normal ? "normal" : "cutoff", withdrawal: "open", throughput: normal ? 3 : 0,
    evaluatedSecond: ready(copy, id).settledSecond, source: { kind: "graph", revision: "synthetic-h0" },
  }).state;
  const battle = { id: "h2-battle", fromSecond: 2 * hour, toSecond: 4 * hour, activity: "engage", intensity: "normal" } as const;
  for (const entity of copy.deployments!.entities) {
    const opening = arrival(entity.id, entity.id !== blue);
    if (entity.id === blue) {
      const mid = advanceReadiness(opening, loadedRules, { id: "h0-move", fromSecond: 0, toSecond: 2 * hour, activity: "move" }).state;
      entity.readiness = advanceReadiness(mid, loadedRules, battle).state;
    } else entity.readiness = advanceReadiness(opening, loadedRules, { id: "wait", fromSecond: 0, toSecond: 4 * hour, activity: "hold" }).state;
  }
  copy.hour = 4;
  const snapshot = writeTimelineStateSnapshot(saveDir, copy, { workspaceDir: "branches/readiness-sample" });
  const restored = readTimelineStateRef(saveDir, snapshot.stateRef);
  assert.equal(digestOf(restored), snapshot.stateDigest);
  assert.equal(advanceReadiness(ready(restored, blue), loadedRules, battle).status, "duplicate");
  const restoreRoute = setReadinessRoute(ready(restored, blue), { supply: "normal", withdrawal: "open", throughput: 3,
    evaluatedSecond: 4 * hour, source: { kind: "graph", revision: "synthetic-h4" } }).state;
  const newer = advanceReadiness(restoreRoute, loadedRules, { ...battle, id: "h4-battle", fromSecond: 4 * hour, toSecond: 5 * hour });
  assert.deepEqual(newer.state.supply, { mode: "simplified", reserve: { capacity: 72, balance: 67 } });
  assert.throws(() => advanceReadiness(newer.state, loadedRules, battle), { code: "READINESS_CONFLICT" });
  assert.deepEqual(readCurrentPointer(saveDir), pointer);
});

test("分遣容量按实际账划拨、下属引用母部署，归建按人数加权且库存守恒", () => {
  const { openingState } = buildTimelineRounds();
  const parent = openingState.formations.nodes.find(node => node.id === red)!;
  const junior = "test-detachment";
  parent.direct.personnel.value = 20;
  openingState.formations.nodes.push({ id: junior, parent_id: red, side: "red", direct: { personnel: { status: "known", value: 10 } } });
  const opening = syncUnitProjection(initializeDeploymentReadiness(openingState, rules));
  const main = opening.deployments!.entities.find(row => row.id === red)!;
  const initial = ready(opening, red);
  main.readiness = { ...initial, supply: { mode: "detailed", materials: {
    fuel: { balance: 45, capacity: 60 }, ammunition: { balance: 20, capacity: 30 }, general: { balance: 60, capacity: 60 },
  } } };
  const before = digestOf(opening);
  assert.equal(deploymentReadinessForNode(opening, junior)?.inherited, true);
  const input = { id: junior, nodeId: junior, location: { lon: 0, lat: 0 } };
  assert.throws(() => deployFormationNode(opening, input), { code: "NEEDS_RULING" });
  const split = deployFormationNode(opening, { ...input, carryingCapacity: { mode: "detailed", materials: { fuel: 20, ammunition: 9, general: 12 } } });
  const original = ready(split, red);
  const detached = ready(split, junior);
  assert.deepEqual(original.supply, { mode: "detailed", materials: {
    fuel: { balance: 30, capacity: 40 }, ammunition: { balance: 14, capacity: 21 }, general: { balance: 48, capacity: 48 },
  } });
  assert.deepEqual(detached.supply, { mode: "detailed", materials: {
    fuel: { balance: 15, capacity: 20 }, ammunition: { balance: 6, capacity: 9 }, general: { balance: 12, capacity: 12 },
  } });
  split.deployments!.entities.find(row => row.id === junior)!.readiness = correctReadiness(detached, { organization: 50 }, "合成分遣训练状态");
  const merged = reattachFormation(split, junior);
  assert.equal(ready(merged, red).organization, 70);
  assert.deepEqual(ready(merged, red).supply, ready(opening, red).supply);
  assert.equal(deploymentReadinessForNode(merged, junior)?.deploymentId, red);
  assert.equal(digestOf(opening), before);
});

test("主持同刻更正与限期特批仅写分支，旧士气入口不允许反推 R2 组织度", () => {
  const { saveDir, state } = syntheticOpening();
  const env = openTimelineRuntime({ saveDir, openingState: state, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  const service = env.getService();
  const pointer = readCurrentPointer(saveDir);
  const invalid = service.previewTimelineCorrection(env.host, { branchId: branch.branchId, reason: "合成校验", changes: [
    { target: { kind: "unit.morale", unitId: blue }, expectedValue: "high", newValue: "low" },
  ] });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.issues[0]?.code, "INVALID_READINESS");
  const before = hashFiles(saveDir);
  const changes: CorrectionChange[] = [
    { target: { kind: "deployment.organization", deploymentId: blue }, expectedValue: 80, newValue: 34 },
    { target: { kind: "deployment.accessOverride", deploymentId: blue }, expectedValue: null, newValue: { status: "isolated", allow: ["withdraw"], untilHour: 1 } },
  ];
  const input = { branchId: branch.branchId, reason: "PRIVATE_READINESS_BASIS", effectiveHour: 0, changes };
  assert.throws(() => service.previewTimelineCorrection(env.principals["blue:fulda"]!, input), { code: "PERMISSION_DENIED" });
  const preview = service.previewTimelineCorrection(env.host, input);
  assert.equal(preview.valid, true);
  assert.deepEqual(preview.diff.items.map(item => item.field).sort(), ["readiness.lastOverrideChange", "readiness.organization", "readiness.override"]);
  assert.deepEqual(hashFiles(saveDir), before);
  const applied = service.applyTimelineCorrection(env.host, { ...input, operationId: "same-hour", previewDigest: preview.previewDigest });
  const view = readTimelineView(saveDir);
  const working = nodeStateForView(saveDir, view, view.nodes.get(applied.node.nodeId)!);
  assert.equal(ready(working, blue).organization, 34);
  assert.equal(ready(working, blue).lastOrganizationChange?.basis, input.reason);
  assert.equal(effectiveReadinessAccess(ready(working, blue), rules).status, "isolated");
  assert.doesNotMatch(JSON.stringify(env.sink.records), /PRIVATE_READINESS_BASIS/);
  assert.equal(ready(loadPublishedCampaign(saveDir).state, blue).organization, 80);
  assert.deepEqual(readCurrentPointer(saveDir), pointer);
  const restarted = env.restart();
  const release = restarted.applyTimelineCorrection(env.host, { branchId: branch.branchId, reason: "查明真实通路，解除覆盖",
    operationId: "same-hour-release", changes: [{ target: { kind: "deployment.accessOverride", deploymentId: blue },
      expectedValue: { status: "isolated", allow: ["withdraw"], untilHour: 1 }, newValue: null }] });
  const now = readTimelineView(saveDir);
  const released = readTimelineStateRef(saveDir, now.nodes.get(release.node.nodeId)!.stateRef);
  assert.equal(ready(released, blue).override, undefined);
});

test("主持战力裁定锁定预览，跨重启保存在修正节点，席位不能预览或写入", () => {
  const saveDir = makeTempDir("r2-power-timeline");
  const source = buildTimelineRounds().openingState;
  source.combatRules = writeCombatManifest(saveDir, { ...selection, components: components(source) });
  const state = syncUnitProjection(initializeDeploymentReadiness(source, rules));
  initializeStore(saveDir, state);
  const env = openTimelineRuntime({ saveDir, openingState: state, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  const host = env.getService();
  const change: CorrectionChange = { target: { kind: "deployment.combatPower", deploymentId: blue },
    expectedValue: null, newValue: { dimensions: { infantry: { mode: "set", value: 110 } }, untilHour: state.hour + 8 } };
  const input = { branchId: branch.branchId, reason: "合成临时裁定", changes: [change] };
  const player = env.principals["blue:fulda"]!;
  assert.throws(() => host.previewTimelineCorrection(player, input), { code: "PERMISSION_DENIED" });
  assert.throws(() => host.applyTimelineCorrection(player, { ...input, operationId: "unauthorized" }), { code: "PERMISSION_DENIED" });
  const preview = host.previewTimelineCorrection(env.host, input);
  assert.equal(preview.valid, true);
  assert.ok(preview.diff.items.some(item => item.field === "combatPower.selection"));
  const applied = host.applyTimelineCorrection(env.host, { ...input, operationId: "rule-power", previewDigest: preview.previewDigest });
  const persisted = readTimelineStateRef(saveDir, readTimelineView(saveDir).nodes.get(applied.node.nodeId)!.stateRef);
  assert.equal(persisted.combatPowerRulings?.[0]?.untilHour, state.hour + 8);
  assert.equal(digestOf(persisted.lossLedger ?? null), digestOf(state.lossLedger ?? null));
  assert.equal(digestOf(persisted.formations), digestOf(state.formations));
  const released = env.restart().applyTimelineCorrection(env.host, { ...input, operationId: "release-power",
    changes: [{ ...change, expectedValue: change.newValue, newValue: null }] });
  const releasedState = readTimelineStateRef(saveDir, readTimelineView(saveDir).nodes.get(released.node.nodeId)!.stateRef);
  assert.equal(releasedState.combatPowerRulings, undefined);
  const scheduled = { fromHour: state.hour + 4, untilHour: state.hour + 8, dimensions: { infantry: { mode: "set", value: 110 } } };
  const later = { ...input, changes: [{ ...change, newValue: scheduled }] };
  const invalid = { ...input, changes: [{ ...change, newValue: { ...scheduled, untilHour: scheduled.fromHour } }] };
  assert.equal(host.previewTimelineCorrection(env.host, invalid).valid, false);
  const upcoming = env.restart().applyTimelineCorrection(env.host, { ...later, operationId: "scheduled" });
  const loaded = readTimelineStateRef(saveDir, readTimelineView(saveDir).nodes.get(upcoming.node.nodeId)!.stateRef);
  assert.equal(currentCombatPowerRuling(loaded, blue), undefined);
  assert.equal(currentCombatPowerRuling(loaded, blue, scheduled.fromHour)?.dimensions.infantry?.value, 110);
  assert.equal(currentCombatPowerRuling(loaded, blue, scheduled.untilHour), undefined);
  const cancel = { ...input, changes: [{ ...change, expectedValue: scheduled, newValue: null }] };
  assert.equal(env.restart().previewTimelineCorrection(env.host, cancel).valid, true);
  assert.equal(loadPublishedCampaign(saveDir).state.combatPowerRulings, undefined);
  assert.ok(readTimelineStateRef(saveDir, readTimelineView(saveDir).nodes.get(applied.node.nodeId)!.stateRef).combatPowerRulings?.length);
});

test("同批实到位置与逐支过账一致，异时、重复部署或末项无效不改变输入", () => {
  const { state } = syntheticOpening();
  const moves = [blue, red].map((id, i) => ({ id, location: { lon: i, lat: 0 }, readinessAtSecond: i }));
  ready(state, red).settledSecond = 1;
  const before = structuredClone(state);
  const reference = moves.reduce((s, row) => moveDeployment(s, row.id, row.location, { readinessAtSecond: row.readinessAtSecond }), state);
  assert.deepEqual(moveDeployments(state, moves), reference);
  assert.deepEqual(moveDeployments(state, [...moves].reverse()), reference);
  assert.throws(() => moveDeployments(state, [...moves, moves[0]!]), { code: 'DUPLICATE_DEPLOYMENT' });
  assert.throws(() => moveDeployments(state, [moves[0]!, { ...moves[1]!, readinessAtSecond: 0 }]), { code: 'READINESS_CONFLICT' });
  assert.throws(() => moveDeployments(state, [moves[0]!, { ...moves[1]!, location: { lon: 181, lat: 0 } }]), { code: 'INVALID_LOCATION' });
  assert.deepEqual(state, before);
});

test("席位只读战备不暴露对手或主持依据，移动后须重新核对通路；R1 读档保持旧路径", () => {
  const { state } = syntheticOpening();
  const entity = state.deployments!.entities.find(row => row.id === blue)!;
  entity.readiness = correctReadiness(ready(state, blue), { override: { status: "limited", allow: [], untilSecond: hour } }, "PRIVATE_ROUTE_RULING");
  const visible = projectReadinessForSeat(state, "blue:fulda", 0.5, rules);
  const own = visible.find(row => row.deploymentId === blue)!;
  assert.equal(own.organization, 80);
  assert.equal(own.stale, true);
  assert.equal(own.supplyStatus, "limited");
  assert.doesNotMatch(JSON.stringify(visible), /red-1st-armor|PRIVATE_ROUTE_RULING|untilSecond/);
  const other = projectReadinessForSeat(state, "red:fulda", 0, rules);
  assert.doesNotMatch(JSON.stringify(other), /blue-11acr|PRIVATE_ROUTE_RULING/);
  entity.readiness = setReadinessRoute(correctReadiness(ready(state, blue), { override: null }, "合成解除"), {
    supply: "normal", withdrawal: "open", evaluatedSecond: 0, throughput: 3, source: { kind: "graph", revision: "abstract-map" },
  }).state;
  const moved = moveDeployment(state, blue, { lon: 0, lat: 0 });
  assert.equal(ready(moved, blue).route, undefined);
  assert.throws(() => effectiveReadinessAccess(ready(moved, blue), rules), { code: "NEEDS_RULING" });
  const legacy = createTimelineSave("readiness-legacy-r1", { rulePath: "R1", r1H20Engagement: true });
  const history = loadPublishedChain(legacy.saveDir).rounds[1]!.history;
  assert.equal(history.rulesVersion, "R1");
  assert.equal(history.phases[1].outcome && "engagements" in history.phases[1].outcome && history.phases[1].outcome.engagements[0]?.attackerPower, 100);
  assert.deepEqual(projectReadinessForSeat(history.stateAfter, "red:fulda", 24, rules), []);
});
