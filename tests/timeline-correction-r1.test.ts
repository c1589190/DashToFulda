import assert from "node:assert/strict";
import test from "node:test";
import { runR1GroundPhase } from "../src/simulation/ground-phase.js";
import { currentUnitCombatPower } from "../src/simulation/r1-units.js";
import { runTrial } from "../src/simulation/trial.js";
import { loadPublishedChain, parseRoundHistory } from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import { writeTimelineStateSnapshot } from "../src/timeline/state.js";
import { branchLineage, nodeStateForView, readTimelineView } from "../src/timeline/store.js";
import { setupTimelineRuntime, upgradeEnv } from "./timeline-helpers.js";
import { hashFiles } from "./helpers.js";

const attacker = "red-1st-armor";
const window = { startHour: 20, endHour: 24 };

function positionAtH20(rulePath: "R1" | "traditional" = "R1") {
  const env = setupTimelineRuntime("timeline-r1-power", { rulePath, r1H20Engagement: true });
  upgradeEnv(env);
  const source = readTimelineView(env.saveDir);
  const original = [...source.nodes.values()].find(node => node.hour === 20)!;
  const service = env.getService();
  const branch = service.forkTimelineBranch(env.host, {
    operationId: "fork-h20", sourceNodeId: original.nodeId,
  }).branch;
  const corrected = service.applyTimelineCorrection(env.host, {
    operationId: "correct-h20-morale",
    branchId: branch.branchId,
    effectiveHour: 20,
    changes: [{ target: { kind: "unit.morale", unitId: attacker }, expectedValue: "high", newValue: "low" }],
    reason: "合成首战战力测试",
  });
  const read = (nodeId: string) => {
    const view = readTimelineView(env.saveDir);
    return nodeStateForView(env.saveDir, view, view.nodes.get(nodeId)!);
  };
  return { env, branch, corrected, original, read, history: loadPublishedChain(env.saveDir).rounds[1]!.history };
}

test("R1 H+20 同刻更正：地面入口首战原线 100、更正线 85", () => {
  const { original, corrected, read, history } = positionAtH20();
  const power = (id: string) => runR1GroundPhase(
    read(id), history.refereeInput, window, new Map(), {}, {},
  ).engagements[0]?.attackerPower;
  assert.equal(power(original.nodeId), 100);
  const snapshot = read(corrected.node.nodeId);
  assert.equal(snapshot.units[attacker]?.currentCombatPower, undefined);
  assert.equal(snapshot.r1?.units?.[attacker]?.currentCombatPower, undefined);
  assert.equal(snapshot.r1?.units?.[attacker]?.baseCombatPower, 100);
  assert.equal(power(corrected.node.nodeId), 85);
});

test("R1 H+20 同刻更正：完整试算在首战使用 85，基础值仍为 100", () => {
  const { original, corrected, read, history } = positionAtH20();
  const trial = (id: string) => runTrial(read(id), history.frozenOrders, history.refereeInput);
  assert.equal(trial(original.nodeId).phases[1].outcome.engagements[0]?.attackerPower, 100);
  const result = trial(corrected.node.nodeId);
  assert.equal(result.phases[1].outcome.engagements[0]?.attackerPower, 85);
  assert.equal(result.candidateState.r1?.units?.[attacker]?.baseCombatPower, 100);
  assert.equal(trial(corrected.node.nodeId).phases[1].outcome.engagements[0]?.attackerPower, 85);
});

test("R1 旧更正快照与无档案初始化按当前规则及补给派生，不信任旧缓存", () => {
  const { env, corrected, read, history } = positionAtH20();
  const state = read(corrected.node.nodeId);
  const unit = state.units[attacker]!;
  const profile = state.r1!.units![attacker]!;
  unit.initialCombatPower = 120;
  unit.currentCombatPower = 100;
  profile.initialCombatPower = 120;
  profile.currentCombatPower = 100;
  profile.temporaryModifiers = { morale: 0, supply: -0.25 };
  const view = readTimelineView(env.saveDir);
  const legacyNode = {
    ...view.nodes.get(corrected.node.nodeId)!,
    ...writeTimelineStateSnapshot(env.saveDir, state),
  };
  const legacyState = () => nodeStateForView(env.saveDir, view, legacyNode);
  const referee = structuredClone(history.refereeInput);
  referee.rules!.morale!.modifiers!.low = -0.2;
  referee.rulesDigest = digestOf(referee.rules);
  function battle(opening: typeof state) {
    return runR1GroundPhase(opening, referee, window, new Map(), {}, {}).engagements[0]!;
  }
  assert.equal(battle(legacyState()).attackerPower, 60);
  const trial = runTrial(legacyState(), history.frozenOrders, referee);
  assert.equal(trial.phases[1].outcome.engagements[0]?.attackerPower, 60);
  assert.equal(legacyState().r1!.units![attacker]!.currentCombatPower, 100);
  const noProfile = legacyState();
  delete noProfile.r1!.units![attacker];
  assert.equal(currentUnitCombatPower(noProfile, attacker, referee.rules!).value, 80);
  assert.equal(noProfile.r1!.units![attacker]!.baseCombatPower, 100);
});

test("R1 有据覆盖保留来源但不改变派生缓存，无据差异转待裁", () => {
  const { env, corrected, read, history } = positionAtH20();
  const state = read(corrected.node.nodeId);
  const referee = structuredClone(history.refereeInput);
  const battle = () => runR1GroundPhase(structuredClone(state), referee, window, new Map(), {}, {}).engagements[0]!;
  const input = referee.ground.engagements[0]!;
  Object.assign(input, { attackerPower: 70 });
  assert.throws(battle, { code: "NEEDS_RULING" });
  Object.assign(input, { basis: "合成演习的单场裁定" });
  assert.equal(battle().attackerPower, 70);
  assert.deepEqual(battle().power?.attacker, {
    base: 70, effective: 70, multipliers: [], overrideSource: `engagements.${input.id}.attackerPower`,
  });
  delete input.attackerPower;
  Object.assign(referee.r1!, { units: { [attacker]: { currentCombatPower: 72, currentCombatPowerBasis: "合成裁定" } } });
  const result = runTrial(state, history.frozenOrders, referee, { logger: env.logger });
  assert.doesNotMatch(JSON.stringify(env.sink.records), /PRIVATE_TIMELINE_ORDER|合成裁定/);
  assert.equal(result.phases[1].outcome.engagements[0]?.attackerPower, 72);
  assert.equal(result.candidateState.r1!.units![attacker]!.currentCombatPower, 85);
  assert.equal(result.candidateState.r1!.units![attacker]!.baseCombatPower, 100);
});

test("R1 更正线重启重推，沿用原令和骰点，重复签署不重复提交", () => {
  const { env, branch, history } = positionAtH20();
  const service = env.restart();
  const target = service.listTimelineNodes(env.host, {}).nodes.find(node => node.hour === 24)!;
  const formal = service.listTimelineNodes(env.host, {}).formal;
  const replay = service.startTimelineReplay(env.host, {
    operationId: "replay-power", branchId: branch.branchId, targetNodeId: target.nodeId,
  });
  const pending = replay.pendingItems[0]!;
  assert.equal(pending.kind, "signature_required");
  const sign = {
    operationId: "sign-power", replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: "sign" as const, trialId: pending.trialId!, resultDigest: pending.resultDigest! },
  };
  const committed = env.restart().resumeTimelineReplay(env.host, sign);
  assert.equal(committed.progress.committed, 1);
  const beforeRetry = hashFiles(env.saveDir);
  assert.deepEqual(env.restart().resumeTimelineReplay(env.host, sign), committed);
  assert.deepEqual(hashFiles(env.saveDir), beforeRetry);
  const view = readTimelineView(env.saveDir);
  const head = branchLineage(view, view.branches.get(branch.branchId)!).at(-1)!;
  const correctedHistory = parseRoundHistory(env.saveDir, head.historyRef!);
  const original = history.phases[1].outcome;
  const corrected = correctedHistory.phases[1].outcome;
  assert.ok("engagements" in original && "engagements" in corrected);
  const first = original.engagements[0]!;
  const second = corrected.engagements[0]!;
  assert.equal(first.attackerPower, 100);
  assert.equal(second.attackerPower, 85);
  assert.deepEqual(second.dice?.dice, first.dice?.dice);
  assert.equal(correctedHistory.ordersDigest, history.ordersDigest);
  assert.notEqual(correctedHistory.signature.digest, history.signature.digest);
  assert.equal(loadPublishedChain(env.saveDir).rounds[1]!.history.digest, history.digest);
  assert.deepEqual(service.listTimelineNodes(env.host, {}).formal, formal);
});

test("传统路径不读取 R1 士气派生值", () => {
  const { corrected, original, read, history } = positionAtH20("traditional");
  const referee = structuredClone(history.refereeInput);
  referee.ground.engagements.push({
    id: "traditional-h20", attackerUnit: attacker, defenderUnit: "blue-11acr", theater: "fulda",
    startHour: 21, endHour: 22, shareIds: [], defenderLoss: { personnel: 1, equipment: {} },
  });
  const trial = (id: string) => runTrial(read(id), history.frozenOrders, referee);
  const before = trial(original.nodeId);
  const after = trial(corrected.node.nodeId);
  assert.equal(after.rulesVersion, undefined);
  assert.equal(after.r1, undefined);
  assert.deepEqual(after.phases[1].outcome, before.phases[1].outcome);
  assert.equal(after.candidateState.units["blue-11acr"]?.personnel, 26);
});
