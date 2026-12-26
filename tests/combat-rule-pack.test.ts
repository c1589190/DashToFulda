import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { openGame, readStartup } from "../src/config/startup.js";
import { executeScenarioRound } from "../src/campaign/service.js";
import type { CombatRuleVersion, CombatSelection } from "../src/model/combat-rules.js";
import { isSeatId } from "../src/model/types.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain, parseRoundHistory, readCurrentPointer } from "../src/storage/campaign-store.js";
import { loadCombatManifest, writeCombatManifest } from "../src/storage/combat-resources.js";
import { commitTrial } from "../src/storage/commit.js";
import { digestOf } from "../src/storage/digest.js";
import { Logger } from "../src/logging/logger.js";
import { computeResultDigest, signTrial, verifySignature } from "../src/simulation/signing.js";
import { runTrial } from "../src/simulation/trial.js";
import { branchLineage, readTimelineView } from "../src/timeline/store.js";
import { makeTempDir, MemorySink, hashFiles } from "./helpers.js";
import { buildTimelineRounds, createTimelineSave, openTimelineRuntime, setupTimelineRuntime, signReplaySteps, TIMELINE_R1_RULES, upgradeEnv } from "./timeline-helpers.js";

import { allNoneReconReferee, RECON_RULES } from "./runtime-helpers.js";

function selection(version: CombatRuleVersion): CombatSelection {
  return {
    schemaVersion: 1, version, synthetic: true,
    rules: version === "R1" ? { ...JSON.parse(JSON.stringify(TIMELINE_R1_RULES)) } : { version },
    components: [{ kind: "tactic", version: "sample.1", visibility: "host", value: { name: "PRIVATE_SYNTHETIC_CARD" } }],
  };
}

const signer = { id: "gm-1", role: "gm" };

test("无清单的传统/R1 合成历史仍使用原路径和校验摘要", () => {
  for (const rulePath of ["traditional", "R1"] as const) {
    const fixture = createTimelineSave("rules-legacy", { rulePath, r1H20Engagement: true });
    const chain = loadPublishedChain(fixture.saveDir);
    assert.equal(chain.openingState.combatRules, undefined);
    const first = chain.rounds[0]!.history;
    const second = chain.rounds[1]!.history;
    assert.equal(second.combatAdjudication, undefined);
    assert.equal(second.rulesVersion, rulePath === "R1" ? "R1" : undefined);
    const result = runTrial(first.stateAfter, second.frozenOrders, second.refereeInput);
    assert.equal(computeResultDigest(result), second.digest);
    assert.deepEqual(result.phases[1].outcome.engagements[0]?.dice?.dice, rulePath === "R1" ? [3, 4] : undefined);
  }
});

test("新局必须选规则；旧档读档不补写清单，新局不接受配置漂移", () => {
  const root = makeTempDir("rules-startup");
  const { combatRules: _default, ...config } = { ...readStartup(), assetsDir: "tests/fixtures" };
  const missing = join(root, "missing");
  assert.throws(() => openGame(config, missing), /RULES_REQUIRED/);
  assert.equal(existsSync(missing), false);
  const legacy = join(root, "legacy");
  const { openingState } = buildTimelineRounds();
  // 使用配置实际加载的剧本身份构造旧档。
  const example = join(root, "new");
  const start = { ...config, combatRules: selection("traditional") };
  openGame(start, example);
  const state = loadPublishedCampaign(example).state;
  initializeStore(legacy, { ...state, combatRules: undefined });
  assert.equal(openingState.campaignId, state.campaignId);
  const before = hashFiles(legacy);
  assert.equal(openGame(config, legacy).hour, state.hour);
  assert.throws(() => openGame({ ...config, combatRules: selection("R2") }, legacy), /RULES_DIGEST_MISMATCH/);
  assert.deepEqual(hashFiles(legacy), before);
  assert.equal(openGame(start, example).hour, state.hour);
  assert.throws(() => openGame({ ...config, combatRules: selection("R1") }, example), /RULES_DIGEST_MISMATCH/);
  assert.throws(() => openGame({ ...config, combatRules: { ...selection("R2"), synthetic: false } }, join(root, "formal")), /RULES_NOT_READY/);
  assert.equal(existsSync(join(root, "formal")), false);
});

test("R1 的版本、内容和裁判来源随签署锁定，日志不带私令或卡库", () => {
  const fixture = createTimelineSave("rules-r1-bound", { rulePath: "R1", r1H20Engagement: true, combatRules: selection("R1") });
  const { saveDir } = fixture;
  const [first, second] = loadPublishedChain(saveDir).rounds.map(round => round.history);
  assert.ok(first && second);
  assert.deepEqual(second.combatAdjudication, {
    version: "R1", manifestDigest: fixture.openingState.combatRules!.digest, source: "rules", synthetic: true,
  });
  const input = structuredClone(second.refereeInput);
  input.adjudicationSource = "imported";
  const sink = new MemorySink();
  const trial = () => runTrial(first.stateAfter, second.frozenOrders, input, { resourceRoot: saveDir, logger: new Logger({ sink }) });
  const result = trial();
  assert.equal(result.combatAdjudication?.source, "imported");
  assert.deepEqual(result.phases[1].outcome.engagements[0]?.dice?.dice, [3, 4]);
  const signature = signTrial(result, signer);
  const changed = structuredClone(result);
  changed.combatAdjudication!.source = "manual";
  assert.throws(() => verifySignature(changed, signature), { code: "SIGNATURE_DIGEST_MISMATCH" });
  input.rulesVersion = "unknown";
  assert.throws(trial, { code: "UNSUPPORTED_RULES_VERSION" });
  delete input.rulesVersion;
  assert.throws(trial, { code: "RULES_DIGEST_MISMATCH" });
  input.rulesVersion = "R1";
  input.rules!.roundMinutes = 600;
  assert.throws(trial, { code: "RULES_DIGEST_MISMATCH" });
  assert.ok(sink.records.some(row => row.phase === "3B" && row.counts?.rulesVersion === "R1"));
  assert.doesNotMatch(JSON.stringify(sink.records), /PRIVATE_SYNTHETIC_CARD|PRIVATE_TIMELINE_ORDER|roundMinutes/);
});

test("显式 R2 试验局拒绝降级、空跑候选、伪造审签与正式提交", () => {
  const root = makeTempDir("rules-r2-gate");
  const saveDir = join(root, "synthetic");
  const requested = selection("R2");
  const config = { ...readStartup(), assetsDir: "tests/fixtures", combatRules: requested };
  openGame(config, saveDir);
  const state = loadPublishedCampaign(saveDir).state;
  const legacy = createTimelineSave("rules-r2-order-fixture");
  const source = loadPublishedChain(legacy.saveDir).rounds[0]!.history;
  const input = { ...source.refereeInput, rulesVersion: "R2", rules: requested.rules, rulesDigest: digestOf(requested.rules) };
  const before = hashFiles(saveDir);
  assert.throws(() => runTrial(state, source.frozenOrders, input, { saveDir }), { code: "RULES_NOT_READY" });
  assert.throws(() => runTrial(state, source.frozenOrders, source.refereeInput, { saveDir }), { code: "RULES_DIGEST_MISMATCH" });
  assert.throws(() => runTrial(legacy.openingState, source.frozenOrders, input), { code: "RULES_REQUIRED" });
  const result = runTrial(legacy.openingState, source.frozenOrders, source.refereeInput);
  const originalSignature = signTrial(result, signer);
  result.candidateState.combatRules = state.combatRules;
  result.rulesVersion = "R2";
  assert.throws(() => signTrial(result, signer), { code: "RULES_NOT_READY" });
  const forgedSignature = { ...originalSignature, digest: computeResultDigest(result) };
  assert.throws(() => commitTrial({ saveDir, result, signature: forgedSignature, frozenOrders: source.frozenOrders, refereeInput: input }),
    { code: "RULES_NOT_READY" });
  assert.deepEqual(hashFiles(saveDir), before);
});

test("真实战役服务收单冻结后，未就绪 R2 不产候选、不审签或发布，重启不换路径", () => {
  const saveDir = join(makeTempDir("r2-runtime-gate"), "game");
  const requested = selection("R2");
  openGame({ ...readStartup(), assetsDir: "tests/fixtures", combatRules: requested }, saveDir);
  const state = loadPublishedCampaign(saveDir).state;
  const env = openTimelineRuntime({ saveDir, openingState: state, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  const { service, host } = env;
  service.openRound(host, { operationId: "open-r2-gate", reconRules: RECON_RULES });
  const seats = Object.keys(env.principals).filter(isSeatId);
  for (const seat of seats) {
    const principal = env.principals[seat]!;
    const record = service.actionRecord(principal, { operationId: `recon-${seat}`, stage: "recon", seat, candidate: { kind: "none" } });
    service.actionConfirm(principal, { operationId: `confirm-recon-${seat}`, intakeId: record.intakeId, expectedVersion: 1 });
  }
  service.freezeRecon(host, { operationId: "freeze-r2-recon" });
  service.publishRecon(host, { operationId: "publish-r2-recon", referee: allNoneReconReferee(state.hour) });
  for (const seat of seats) {
    const principal = env.principals[seat]!;
    const record = service.actionRecord(principal, { operationId: `orders-${seat}`, stage: "orders", seat, candidate: { kind: "hold", units: [] } });
    service.actionConfirm(principal, { operationId: `confirm-orders-${seat}`, intakeId: record.intakeId, expectedVersion: 1 });
  }
  service.freezeOrders(host, { operationId: "freeze-r2-orders" });
  const pointer = readCurrentPointer(saveDir);
  const attempt = { operationId: "run-r2-gate", refereeInput: { turn: state.hour, targetTurn: state.hour + 4, rulesVersion: "R2" as const,
    rules: requested.rules, rulesDigest: digestOf(requested.rules), synthetic: true, air: { shares: [] }, ground: { movements: [], engagements: [] }, strikes: [] } };
  const result = service.runTrial(host, attempt);
  assert.equal(result.status, "failed");
  assert.equal("errorCode" in result && result.errorCode, "RULES_NOT_READY");
  assert.equal(service.store.readTrial(state.hour, result.trialId), null);
  const restarted = env.restart();
  assert.deepEqual(restarted.runTrial(host, attempt), JSON.parse(JSON.stringify(result)));
  assert.throws(() => restarted.signTrial(host, { operationId: "sign-r2" }), { code: "TRIAL_NOT_COMPLETED" });
  assert.throws(() => restarted.publishRound(host, { operationId: "publish-r2" }), { code: "ROUND_NOT_SIGNED" });
  assert.deepEqual(readCurrentPointer(saveDir), pointer);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
});

test("清单与组件内容寻址去重，缺件或损坏只阻断重算，已签历史仍可查", () => {
  const requested = selection("R1");
  const env = createTimelineSave("rules-resources", { rulePath: "R1", combatRules: requested });
  const { saveDir, openingState } = env;
  const binding = openingState.combatRules!;
  const component = requested.components[0]!;
  assert.deepEqual(writeCombatManifest(saveDir, { ...requested, components: [component, component] }), binding);
  assert.equal(readdirSync(join(saveDir, "resources/combat-components")).length, 1);
  const updated = writeCombatManifest(saveDir, { ...requested, components: [{ ...component, version: "sample.2" }] });
  assert.notEqual(updated.digest, binding.digest);
  assert.equal(loadCombatManifest(saveDir, binding).components[0]?.version, "sample.1");
  assert.equal(loadCombatManifest(saveDir, updated).components[0]?.version, "sample.2");
  const file = join(saveDir, loadCombatManifest(saveDir, binding).components[0]!.path);
  const expected = readFileSync(file, "utf8");
  const entry = loadPublishedChain(saveDir).rounds[0]!.history;
  const retry = () => runTrial(openingState, entry.frozenOrders, entry.refereeInput, { saveDir });
  unlinkSync(file);
  assert.throws(retry, { code: "RULE_RESOURCE_MISSING" });
  assert.equal(loadPublishedChain(saveDir).rounds[0]!.history.digest, entry.digest);
  writeFileSync(file, expected.replace("PRIVATE_SYNTHETIC_CARD", "modified"));
  assert.throws(retry, { code: "RULES_DIGEST_MISMATCH" });
  assert.throws(() => writeCombatManifest(saveDir, requested), { code: "RULES_DIGEST_MISMATCH" });
  writeFileSync(file, expected);
  assert.equal(computeResultDigest(retry()), entry.digest);
});

test("分支重推共用规则清单，重启签署及下一轮续推保持绑定", () => {
  const env = setupTimelineRuntime("rules-branch", { rulePath: "R1", combatRules: selection("R1") });
  upgradeEnv(env);
  const service = env.getService();
  const nodes = service.listTimelineNodes(env.host, {}).nodes;
  const branch = service.forkTimelineBranch(env.host, { operationId: "rules-fork", sourceNodeId: nodes.find(n => n.hour === 20)!.nodeId }).branch;
  const replay = service.startTimelineReplay(env.host, { operationId: "rules-replay", branchId: branch.branchId,
    targetNodeId: nodes.find(n => n.hour === 24)!.nodeId });
  assert.equal(replay.pendingItems[0]?.kind, "signature_required");
  const ref = env.openingState.combatRules!;
  const component = join(env.saveDir, loadCombatManifest(env.saveDir, ref).components[0]!.path);
  const saved = readFileSync(component);
  unlinkSync(component);
  env.restart();
  const before = hashFiles(env.saveDir);
  assert.throws(() => signReplaySteps(env, replay, "missing-rules-sign"), { code: "RULE_RESOURCE_MISSING" });
  assert.deepEqual(hashFiles(env.saveDir), before);
  writeFileSync(component, saved);
  assert.equal(signReplaySteps(env, replay, "rules-sign").status, "completed");
  const view = readTimelineView(env.saveDir);
  const node = branchLineage(view, view.branches.get(branch.branchId)!).at(-1)!;
  const history = parseRoundHistory(env.saveDir, node.historyRef!);
  assert.equal(history.combatAdjudication?.manifestDigest, env.openingState.combatRules?.digest);
  assert.equal(history.ordersDigest, env.frozenOrdersDigests[1]);
  const round = structuredClone(env.rounds[1]!);
  round.turn = 24;
  round.referee.turn = 24;
  round.referee.targetTurn = 28;
  for (const order of round.orderSubmissions) {
    order.id += "-next";
    if (order.decisionHour !== undefined) order.decisionHour += 4;
    if (order.confirmationHour !== undefined) order.confirmationHour += 4;
    if (order.earliestEffectiveHour !== undefined) order.earliestEffectiveHour += 4;
  }
  assert.equal(executeScenarioRound({ saveDir: env.saveDir, round, gmSigner: signer }).commit.state.combatRules?.digest,
    env.openingState.combatRules?.digest);
});
