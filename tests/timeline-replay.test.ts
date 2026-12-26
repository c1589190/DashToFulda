import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  correctBranch,
  forkFromOpening,
  setupTimelineRuntime,
  signReplaySteps,
  upgradeEnv,
} from "./timeline-helpers.js";
import { hashFiles } from "./helpers.js";
import { loadPublishedCampaign, loadPublishedChain, parseRoundHistory } from "../src/storage/campaign-store.js";
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { digestOf } from "../src/storage/digest.js";
import { verifySignature } from "../src/simulation/signing.js";
import {
  branchLineage,
  readReplayRecord,
  readTimelineView,
} from "../src/timeline/store.js";
import { branchWorkspaceAbs } from "../src/timeline/paths.js";
import type { RoundHistoryFile } from "../src/storage/types.js";
import type { TrialResult } from "../src/simulation/types.js";
import type { RefereeInput } from "../src/simulation/types.js";
import { WorkStore } from "../src/runtime/store.js";

function branchHistories(
  saveDir: string,
  branchId: string,
): Array<{ nodeId: string; hour: number; history: RoundHistoryFile }> {
  const view = readTimelineView(saveDir);
  const branch = view.branches.get(branchId)!;
  return branchLineage(view, branch)
    .filter((node) => node.kind === "round" && node.historyRef)
    .map((node) => ({
      nodeId: node.nodeId,
      hour: node.hour,
      history: parseRoundHistory(saveDir, node.historyRef!),
    }));
}

function verifiableHistory(history: RoundHistoryFile): TrialResult {
  return {
    trialId: history.trialId,
    campaignId: history.campaignId,
    openingHour: history.openingHour,
    closingHour: history.closingHour,
    window: { startHour: history.openingHour, endHour: history.closingHour },
    openingDigest: history.openingDigest,
    ordersDigest: history.ordersDigest,
    refereeDigest: history.refereeDigest,
    ...(history.reconDigest ? { reconDigest: history.reconDigest } : {}),
    phases: history.phases,
    candidateState: history.stateAfter,
    events: history.events,
    ...(history.rulesVersion ? { rulesVersion: history.rulesVersion } : {}),
    ...(history.rulesDigest ? { rulesDigest: history.rulesDigest } : {}),
    ...(history.r1 ? { r1: history.r1 } : {}),
  } as unknown as TrialResult;
}

test("时间线 3.2/3.3：H+16 修正后沿用两轮原令重推至 H+24，原线不变且独立审签", () => {
  const env = setupTimelineRuntime("timeline-replay-traditional");
  const service = env.getService();
  upgradeEnv(env, "upgrade-replay");
  const branch = forkFromOpening(env, "fork-replay", "修正分支");
  const corrected = correctBranch(
    env,
    branch.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "校正 H+16 士气",
    "correction-replay",
  );
  assert.equal(corrected.preview.valid, true);
  assert.ok(corrected.applied);
  const sourceChainBefore = loadPublishedChain(env.saveDir);
  const sourceHistories = sourceChainBefore.rounds.map((item) => item.history);
  const formalBefore = service.listTimelineNodes(env.host, {}).formal;
  const target = service
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;

  let replay = service.startTimelineReplay(env.host, {
    operationId: "replay-traditional",
    branchId: branch.branchId,
    targetNodeId: target.nodeId,
  });
  const startedReplay = replay;
  assert.equal(replay.status, "paused");
  assert.equal(replay.pendingItems[0]?.kind, "signature_required");
  assert.equal(replay.steps.length, 2);
  assert.equal(replay.steps[0]?.openingHour, 16);
  assert.equal(replay.steps[0]?.closingHour, 20);
  assert.equal(replay.steps[1]?.openingHour, 20);
  assert.equal(replay.steps[1]?.closingHour, 24);
  assert.equal(replay.steps[0]?.rulePath, "traditional");
  assert.equal(replay.steps[0]?.sourceOrdersDigest, sourceHistories[0]!.ordersDigest);
  assert.equal(replay.steps[1]?.sourceOrdersDigest, sourceHistories[1]!.ordersDigest);
  assert.equal(replay.steps[0]?.orderItems.length, 8);
  assert.equal(
    replay.steps[0]?.orderItems.find((item) => item.seat === "blue:fulda")?.candidateId,
    sourceHistories[0]!.frozenOrders.decisions["blue:fulda" as const]!.candidateId,
  );
  assert.equal(
    replay.steps[0]?.orderItems.find((item) => item.seat === "blue:fulda")?.orderDigest,
    sourceHistories[0]!.frozenOrders.decisions["blue:fulda" as const]!.orderDigest,
  );
  assert.equal(
    replay.steps[0]?.orderItems.every((item) => item.textPresent),
    true,
  );
  // 未审签前分支头不前进。
  assert.equal(
    service.listTimelineNodes(env.host, { branchId: branch.branchId }).branches.find(
      (item) => item.branchId === branch.branchId,
    )!.headNodeId,
    corrected.applied!.node.nodeId,
  );

  const signed0 = service.resumeTimelineReplay(env.host, {
    operationId: "sign-step-0",
    replayId: replay.replayId,
    expectedVersion: replay.version,
    resolution: {
      action: "sign",
      trialId: replay.pendingItems[0]!.trialId,
      resultDigest: replay.pendingItems[0]!.resultDigest,
    },
  });
  assert.equal(signed0.status, "paused");
  assert.equal(signed0.steps[0]?.status, "committed");
  assert.equal(signed0.pendingItems[0]?.stepIndex, 1);
  assert.equal(signed0.branch.headHour, 20);
  assert.equal(
    signed0.steps[0]?.boundOrdersDigest,
    sourceHistories[0]!.ordersDigest,
  );
  replay = service.resumeTimelineReplay(env.host, {
    operationId: "sign-step-1",
    replayId: signed0.replayId,
    expectedVersion: signed0.version,
    resolution: {
      action: "sign",
      trialId: signed0.pendingItems[0]!.trialId,
      resultDigest: signed0.pendingItems[0]!.resultDigest,
    },
  });
  assert.equal(replay.status, "completed");
  assert.equal(replay.progress.committed, 2);
  assert.equal(replay.branch.headHour, 24);

  const histories = branchHistories(env.saveDir, branch.branchId);
  assert.equal(histories.length, 2);
  for (const [index, entry] of histories.entries()) {
    const source = sourceHistories[index]!;
    assert.deepEqual(
      entry.history.frozenOrders.decisions,
      source.frozenOrders.decisions,
      `第 ${index + 1} 轮原令逐项一致`,
    );
    assert.equal(entry.history.ordersDigest, source.ordersDigest);
    assert.equal(entry.history.signature.signerId, "host-1");
    assert.notEqual(entry.history.signature.digest, source.signature.digest);
    assert.notEqual(entry.history.signature.signedAt, source.signature.signedAt);
    assert.doesNotThrow(() => verifySignature(verifiableHistory(entry.history), entry.history.signature));
    assert.throws(
      () => verifySignature(verifiableHistory(entry.history), source.signature),
      (error: unknown) => (error as { code?: string }).code === "SIGNATURE_DIGEST_MISMATCH",
    );
    assert.equal(entry.history.frozenOrders.turn, source.frozenOrders.turn);
    assert.equal(entry.history.refereeInput.turn, source.refereeInput.turn);
  }
  // 第二轮从新 H+20 状态起算，并带入修正后的士气与两轮战损余额。
  const h20 = histories[0]!.history;
  const h24 = histories[1]!.history;
  assert.equal(h20.stateAfter.units["red-1st-armor"]?.morale, "low");
  assert.equal(h20.stateAfter.units["blue-11acr"]?.personnel, 27);
  assert.equal(h24.stateAfter.units["red-1st-armor"]?.morale, "low");
  assert.equal(h24.stateAfter.units["blue-11acr"]?.personnel, 27);
  assert.equal(h24.openingDigest, digestOf(h20.stateAfter));
  assert.notEqual(h20.openingDigest, sourceHistories[0]!.openingDigest);
  assert.equal(h20.openingDigest, corrected.applied!.node.stateDigest);

  // 分支工作区独立记录审签、试算与战报缓存；不自动登记送达或真实外发。
  const branchRoot = branchWorkspaceAbs(
    env.saveDir,
    readTimelineView(env.saveDir).branches.get(branch.branchId)!,
  );
  const branchStore = new WorkStore(env.saveDir, { workspaceRoot: branchRoot });
  for (const hour of [16, 20]) {
    const round = branchStore.readRound(hour)!;
    assert.equal(round.phase, "published");
    assert.equal(round.signed?.signerParticipantId, "host-1");
    assert.equal(round.published?.status, "committed");
    assert.equal(round.reportDeliveries.length, 0);
    assert.equal(round.trials[0]?.status, "completed");
  }
  assert.equal(branchStore.readTrial(16, replay.steps[0]!.trialId!)?.result.trialId, replay.steps[0]!.trialId);

  // 原线与正式入口保持不变。
  const sourceChainAfter = loadPublishedChain(env.saveDir);
  assert.deepEqual(
    sourceChainAfter.rounds.map((item) => item.history.digest),
    sourceHistories.map((item) => item.digest),
  );
  assert.deepEqual(service.listTimelineNodes(env.host, {}).formal, formalBefore);
  assert.equal(sourceChainAfter.pointer.hour, 24);
  assert.deepEqual(loadPublishedCampaign(env.saveDir, { log: false }).recovery, {
    orphanFiles: [],
    tempFiles: [],
  });
  // 重复开启请求返回原收据，不重复生成节点或扣减。
  const retryStart = service.startTimelineReplay(env.host, {
    operationId: "replay-traditional",
    branchId: branch.branchId,
    targetNodeId: target.nodeId,
  });
  assert.deepEqual(retryStart, startedReplay);
});

test("时间线 3.3：R1 与前置侦察走分支发布、绑定新侦察摘要并保留原命令", () => {
  const env = setupTimelineRuntime("timeline-replay-r1-recon", {
    rulePath: "R1",
    recon: true,
  });
  const service = env.getService();
  upgradeEnv(env, "upgrade-r1-recon");
  const branch = forkFromOpening(env, "fork-r1-recon");
  const corrected = correctBranch(
    env,
    branch.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "blue-11acr" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "R1 修正蓝方士气",
    "correction-r1-recon",
  );
  assert.equal(corrected.preview.valid, true);
  const sourceChain = loadPublishedChain(env.saveDir);
  const sourceHistories = sourceChain.rounds.map((item) => item.history);
  const formalReconBefore = readFileSync(join(env.saveDir, "recon", "H016.json"), "utf8");
  const target = service
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay = service.startTimelineReplay(env.host, {
    operationId: "replay-r1-recon",
    branchId: branch.branchId,
    targetNodeId: target.nodeId,
  });
  assert.equal(replay.status, "paused");
  assert.equal(replay.pendingItems[0]?.kind, "signature_required");
  assert.equal(replay.steps[0]?.rulePath, "R1");
  assert.equal(replay.steps[0]?.recon.required, true);
  assert.equal(replay.steps[0]?.recon.hasFrozenReconInput, true);
  assert.equal(replay.steps[0]?.recon.hasReconRefereeInput, true);
  replay = signReplaySteps(env, replay, "r1-recon-sign");
  assert.equal(replay.status, "completed");

  const histories = branchHistories(env.saveDir, branch.branchId);
  const view = readTimelineView(env.saveDir);
  const branchRecord = view.branches.get(branch.branchId)!;
  const branchRoot = branchWorkspaceAbs(env.saveDir, branchRecord);
  for (const [index, entry] of histories.entries()) {
    const source = sourceHistories[index]!;
    assert.equal(entry.history.rulesVersion, "R1");
    assert.equal(entry.history.rulesDigest, source.rulesDigest);
    assert.deepEqual(entry.history.frozenOrders.decisions, source.frozenOrders.decisions);
    assert.notEqual(entry.history.frozenOrders.digest, source.frozenOrders.digest);
    assert.equal(entry.history.frozenOrders.reconDigest, entry.history.reconDigest);
    assert.notEqual(entry.history.reconDigest, source.reconDigest);
    assert.equal(entry.history.reconRefereeInput?.turn, entry.history.openingHour);
    const branchRecon = loadPublishedRecon(env.saveDir, entry.history.openingHour, {
      workspaceRoot: branchRoot,
    });
    assert.equal(branchRecon?.publication.signature.digest, entry.history.reconDigest);
    assert.equal(branchRecon?.publication.requestDigest !== source.reconPublication?.requestDigest, true);
    assert.deepEqual(
      entry.history.frozenOrders.decisions,
      source.frozenOrders.decisions,
    );
  }
  assert.equal(readFileSync(join(env.saveDir, "recon", "H016.json"), "utf8"), formalReconBefore);
  const branchHistoriesResult = histories.map((entry) => entry.history);
  assert.equal(branchHistoriesResult[0]!.stateAfter.units["blue-11acr"]?.morale, "low");
  assert.equal(branchHistoriesResult[0]!.stateAfter.units["blue-11acr"]?.personnel, 30);
  assert.equal(branchHistoriesResult[1]!.openingDigest, digestOf(branchHistoriesResult[0]!.stateAfter));
  assert.equal(branchHistoriesResult.every((entry) => entry.r1?.rulesVersion === "R1"), true);
  const branchStore = new WorkStore(env.saveDir, { workspaceRoot: branchRoot });
  assert.equal(branchStore.readRound(16)!.reconPublication?.digest, branchHistoriesResult[0]!.reconDigest);
  assert.equal(branchStore.readRound(16)!.reportDeliveries.length, 0);
  assert.deepEqual(service.listTimelineNodes(env.host, {}).formal, {
    branchId: "main",
    headNodeId: sourceChain.pointer.formalNodeId,
    hour: 24,
    revision: 1,
  });
});

test("时间线 3.4：缺少裁定与条件变化暂停，人工处理后继续；取消保留已完成沙盒", () => {
  const env = setupTimelineRuntime("timeline-replay-needs-ruling", {
    rulePath: "R1",
    r1RequiresIntensityRuling: true,
  });
  const service = env.getService();
  upgradeEnv(env, "upgrade-needs-ruling");
  const branch = forkFromOpening(env, "fork-needs-ruling");
  const corrected = correctBranch(
    env,
    branch.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "战前士气修正",
    "correction-needs-ruling",
  );
  const target = service
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay = service.startTimelineReplay(env.host, {
    operationId: "replay-needs-ruling",
    branchId: branch.branchId,
    targetNodeId: target.nodeId,
  });
  assert.equal(replay.status, "paused");
  const pending = replay.pendingItems[0]!;
  assert.equal(pending.kind, "needs_ruling");
  assert.equal(pending.code, "NEEDS_RULING");
  assert.equal(pending.missing?.includes("engagements.timeline-r1-eng.intensity"), true);
  assert.deepEqual(pending.allowedActions, ["provide_ruling", "provide_referee_input", "cancelReplay"]);

  // 主持人补充人工烈度裁定后继续，原令决定保持原样。
  const sourceHistory = parseRoundHistory(
    env.saveDir,
    sourceHistoryRelativePath(env.saveDir, 20),
  );
  const resolvedInput = structuredClone(sourceHistory.refereeInput) as RefereeInput;
  resolvedInput.ground.engagements[0] = {
    ...resolvedInput.ground.engagements[0]!,
    intensity: { level: "normal", reason: "主持人裁定为一般交战" },
  };
  for (const [name, gap] of [["unknown-action", 0], ["sub-second", 0.1], ["one-second", 1]] as const) {
    const split = structuredClone(resolvedInput);
    const first = split.ground.engagements[0]!;
    const second = structuredClone(first);
    first.endHour = first.startHour + 0.5;
    second.id = `split-${name}`;
    second.startHour = first.endHour + gap / 3600;
    if (!gap) second.actionId = "not-a-frozen-action";
    second.dice = [6, 6];
    for (const exposure of [second.attackerExposure!, second.defenderExposure!]) {
      exposure.personnel = 27;
      exposure.equipment = { tank: 9 };
    }
    split.ground.engagements.push(second);
    split.replayDice = { newEvents: [{ eventId: second.id, purpose: "engagement-loss", basis: "拆段" }] };
    replay = service.resumeTimelineReplay(env.host, {
      operationId: `reject-${name}`, replayId: replay.replayId, expectedVersion: replay.version,
      resolution: { action: "provide_referee_input", refereeInput: split, note: "同场分段" },
    });
    assert.equal(replay.pendingItems[0]?.kind, "needs_ruling", name);
  }
  for (const diceTarget of ["LOSS", "both"]) {
    const renamed = structuredClone(resolvedInput);
    const event = renamed.ground.engagements[0]!;
    event.id = `renamed-${diceTarget}`;
    event.diceTarget = diceTarget;
    event.dice = [6, 6];
    renamed.replayDice = { newEvents: [{ eventId: event.id, purpose: "engagement-loss", basis: "合成改名" }] };
    replay = service.resumeTimelineReplay(env.host, {
      operationId: `reject-renamed-${diceTarget}`, replayId: replay.replayId, expectedVersion: replay.version,
      resolution: { action: "provide_referee_input", refereeInput: renamed, note: "核对同场用途" },
    });
    assert.equal(replay.pendingItems[0]?.kind, "needs_ruling");
  }
  replay = service.resumeTimelineReplay(env.host, {
    operationId: "provide-intensity",
    replayId: replay.replayId,
    expectedVersion: replay.version,
    resolution: {
      action: "provide_referee_input",
      refereeInput: resolvedInput,
      note: "人工裁定烈度 normal",
    },
  });
  assert.equal(replay.status, "paused");
  assert.equal(replay.pendingItems[0]?.kind, "signature_required");
  assert.equal(replay.manualResolutions.at(-1)?.code, "NEEDS_RULING");
  assert.equal(replay.manualResolutions.at(-1)?.note, "人工裁定烈度 normal");
  env.restart();
  replay = signReplaySteps(env, replay, "needs-ruling-sign");
  assert.equal(replay.status, "completed");
  const histories = branchHistories(env.saveDir, branch.branchId);
  assert.equal(histories[0]!.history.stateAfter.units["red-1st-armor"]?.morale, "low");
  assert.notEqual(histories[0]!.history.signature.digest, sourceHistory.signature.digest);
  assert.equal(histories[0]!.history.refereeInput.ground.engagements[0]?.intensity?.level, "normal");
  const inherited = histories[0]!.history.r1!.dice.find(row => row.purpose === "engagement-loss")!;
  assert.deepEqual(inherited.dice, [3, 4]);
  assert.equal(inherited.replaySource?.diceKey, sourceHistory.r1!.dice.find(row => row.purpose === inherited.purpose)!.key);
  for (const id of ["red-1st-armor", "blue-11acr"]) assert.equal(histories[0]!.history.stateAfter.units[id]!.personnel, 27);
  assert.equal(parseRoundHistory(env.saveDir, sourceHistoryRelativePath(env.saveDir, 20)).digest, sourceHistory.digest);
  assert.deepEqual(
    histories[0]!.history.frozenOrders.decisions,
    sourceHistory.frozenOrders.decisions,
  );

  // 取消未完成重推：保留分支已提交节点，正式线不变。
  const env2 = setupTimelineRuntime("timeline-replay-cancel");
  const service2 = env2.getService();
  upgradeEnv(env2, "upgrade-cancel");
  const branch2 = forkFromOpening(env2, "fork-cancel");
  const corrected2 = correctBranch(
    env2,
    branch2.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "取消失例修正",
    "correction-cancel",
  );
  assert.equal(corrected2.preview.valid, true);
  const target2 = service2
    .listTimelineNodes(env2.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay2 = service2.startTimelineReplay(env2.host, {
    operationId: "replay-cancel",
    branchId: branch2.branchId,
    targetNodeId: target2.nodeId,
  });
  assert.equal(replay2.pendingItems[0]?.kind, "signature_required");
  const cancelled = service2.cancelTimelineReplay(env2.host, {
    operationId: "cancel-1",
    replayId: replay2.replayId,
    expectedVersion: replay2.version,
    reason: "主持人取消试验",
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.branch.headHour, 16);
  assert.equal(
    service2.listTimelineNodes(env2.host, { branchId: branch2.branchId }).branches.find(
      (item) => item.branchId === branch2.branchId,
    )!.headNodeId,
    corrected2.applied!.node.nodeId,
  );
  assert.throws(
    () =>
      service2.resumeTimelineReplay(env2.host, {
        operationId: "resume-cancelled",
        replayId: cancelled.replayId,
        expectedVersion: cancelled.version,
        resolution: { action: "sign" },
      }),
    { code: "REPLAY_CANCELLED" },
  );
  assert.throws(
    () =>
      service2.cancelTimelineReplay(env2.host, {
        operationId: "cancel-again",
        replayId: cancelled.replayId,
        expectedVersion: cancelled.version,
      }),
    { code: "REPLAY_CANCELLED" },
  );
});

test("时间线 3.4：原令失效、情报变化、资料缺口与提交后中断恢复", () => {
  // 原令摘要失效：源线历史保留可读，但篡改后的冻结原令摘要校验失败，仅允许取消。
  const envOrders = setupTimelineRuntime("timeline-replay-source-orders");
  const serviceOrders = envOrders.getService();
  upgradeEnv(envOrders, "upgrade-source-orders");
  const branchOrders = forkFromOpening(envOrders, "fork-source-orders");
  const sourcePath = join(envOrders.saveDir, sourceHistoryRelativePath(envOrders.saveDir, 20));
  const rawHistory = JSON.parse(readFileSync(sourcePath, "utf8")) as RoundHistoryFile;
  rawHistory.frozenOrders.decisions["red:fulda" as const]!.units = ["blue-11acr"];
  writeFileSync(sourcePath, JSON.stringify(rawHistory, null, 2));
  const targetOrders = serviceOrders
    .listTimelineNodes(envOrders.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replayOrders = serviceOrders.startTimelineReplay(envOrders.host, {
    operationId: "replay-source-orders",
    branchId: branchOrders.branchId,
    targetNodeId: targetOrders.nodeId,
  });
  assert.equal(replayOrders.status, "paused");
  assert.equal(replayOrders.pendingItems[0]?.kind, "source_orders_invalid");
  assert.deepEqual(replayOrders.pendingItems[0]?.allowedActions, ["cancelReplay"]);
  assert.throws(
    () =>
      serviceOrders.resumeTimelineReplay(envOrders.host, {
        operationId: "resume-source-orders",
        replayId: replayOrders.replayId,
        expectedVersion: replayOrders.version,
        resolution: { action: "retry" },
      }),
    { code: "REPLAY_BLOCKED" },
  );
  replayOrders = serviceOrders.cancelTimelineReplay(envOrders.host, {
    operationId: "cancel-source-orders",
    replayId: replayOrders.replayId,
    expectedVersion: replayOrders.version,
  });
  assert.equal(replayOrders.status, "cancelled");

  // 情报变化：支线撤回源令引用的报告，重推停在条件变化，缺少证据不能自动继续。
  const envIntel = setupTimelineRuntime("timeline-replay-intel", {
    rulePath: "R1",
    intelReport: true,
  });
  const serviceIntel = envIntel.getService();
  upgradeEnv(envIntel, "upgrade-intel");
  const branchIntel = forkFromOpening(envIntel, "fork-intel");
  const intelCorrection = correctBranch(
    envIntel,
    branchIntel.branchId,
    [
      {
        target: { kind: "intel.report.status", reportId: "O1", side: "blue" },
        expectedValue: "active",
        newValue: "withdrawn",
      },
    ],
    "撤回误报",
    "correction-intel",
  );
  assert.equal(intelCorrection.preview.valid, true, JSON.stringify(intelCorrection.preview.issues));
  const targetIntel = serviceIntel
    .listTimelineNodes(envIntel.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replayIntel = serviceIntel.startTimelineReplay(envIntel.host, {
    operationId: "replay-intel",
    branchId: branchIntel.branchId,
    targetNodeId: targetIntel.nodeId,
  });
  assert.equal(replayIntel.status, "paused");
  assert.equal(replayIntel.pendingItems[0]?.kind, "condition_changed");
  assert.equal(
    ["INTEL_REPORT_FALSE", "INTEL_REPORT_SUPERSEDED"].includes(
      replayIntel.pendingItems[0]?.code ?? "",
    ),
    true,
  );
  assert.equal(
    replayIntel.pendingItems[0]?.allowedActions.includes("provide_referee_input"),
    true,
  );
  assert.throws(
    () =>
      serviceIntel.resumeTimelineReplay(envIntel.host, {
        operationId: "resume-intel-no-input",
        replayId: replayIntel.replayId,
        expectedVersion: replayIntel.version,
      }),
    { code: "REPLAY_PENDING" },
  );
  replayIntel = serviceIntel.cancelTimelineReplay(envIntel.host, {
    operationId: "cancel-intel",
    replayId: replayIntel.replayId,
    expectedVersion: replayIntel.version,
  });
  assert.equal(replayIntel.status, "cancelled");

  // 资料缺口：旧档未保存侦察输入时列出待裁项，补齐可核验依据后恢复。
  const envMissing = setupTimelineRuntime("timeline-replay-recon-missing", { recon: true });
  const serviceMissing = envMissing.getService();
  upgradeEnv(envMissing, "upgrade-recon-missing");
  const branchMissing = forkFromOpening(envMissing, "fork-recon-missing");
  const sourcePath16 = join(envMissing.saveDir, sourceHistoryRelativePath(envMissing.saveDir, 20));
  const raw16 = JSON.parse(readFileSync(sourcePath16, "utf8")) as RoundHistoryFile;
  assert.ok(raw16.frozenRecon);
  assert.ok(raw16.reconRefereeInput);
  const savedFrozenRecon = raw16.frozenRecon;
  const savedReconReferee = raw16.reconRefereeInput;
  delete raw16.frozenRecon;
  delete raw16.reconRefereeInput;
  writeFileSync(sourcePath16, JSON.stringify(raw16, null, 2));
  const targetMissing = serviceMissing
    .listTimelineNodes(envMissing.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replayMissing = serviceMissing.startTimelineReplay(envMissing.host, {
    operationId: "replay-recon-missing",
    branchId: branchMissing.branchId,
    targetNodeId: targetMissing.nodeId,
  });
  assert.equal(replayMissing.status, "paused");
  assert.equal(replayMissing.pendingItems[0]?.kind, "recon_input_missing");
  assert.equal(replayMissing.pendingItems[0]?.allowedActions.includes("provide_recon"), true);
  replayMissing = serviceMissing.resumeTimelineReplay(envMissing.host, {
    operationId: "provide-recon",
    replayId: replayMissing.replayId,
    expectedVersion: replayMissing.version,
    resolution: {
      action: "provide_recon",
      frozenRecon: savedFrozenRecon,
      reconRefereeInput: savedReconReferee,
      note: "按原档补齐侦察依据",
    },
  });
  assert.equal(replayMissing.status, "paused");
  assert.equal(replayMissing.pendingItems[0]?.kind, "signature_required");
  assert.equal(replayMissing.manualResolutions[0]?.code, "RECON_INPUT_MISSING");
  replayMissing = signReplaySteps(envMissing, replayMissing, "recon-missing-sign");
  assert.equal(replayMissing.status, "completed");

  // 提交后进度未写入：依据分支节点对账恢复，重复请求不再次扣减资源。
  const envCrash = setupTimelineRuntime("timeline-replay-crash");
  const serviceCrash = envCrash.getService();
  upgradeEnv(envCrash, "upgrade-crash");
  const branchCrash = forkFromOpening(envCrash, "fork-crash");
  correctBranch(
    envCrash,
    branchCrash.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "中断恢复修正",
    "correction-crash",
  );
  const targetCrash = serviceCrash
    .listTimelineNodes(envCrash.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  const started = serviceCrash.startTimelineReplay(envCrash.host, {
    operationId: "replay-crash",
    branchId: branchCrash.branchId,
    targetNodeId: targetCrash.nodeId,
  });
  assert.equal(started.pendingItems[0]?.kind, "signature_required");
  const pendingSign = started.pendingItems[0]!;
  let crashOnce = true;
  const crashing = envCrash.restart({
    timelineFaultInjector: (stage: string) => {
      if (crashOnce && stage === "replay-after-branch-head") {
        crashOnce = false;
        throw new Error("simulated crash after branch head");
      }
    },
  });
  assert.throws(
    () =>
      crashing.resumeTimelineReplay(envCrash.host, {
        operationId: "sign-crash",
        replayId: started.replayId,
        expectedVersion: started.version,
        resolution: {
          action: "sign",
          trialId: pendingSign.trialId,
          resultDigest: pendingSign.resultDigest,
        },
      }),
  );
  const diskAfterCrash = readReplayRecord(envCrash.saveDir, started.replayId);
  assert.equal(diskAfterCrash.steps[0]?.status, "awaiting_signature");
  const branchAfterCrash = readTimelineView(envCrash.saveDir).branches.get(branchCrash.branchId)!;
  assert.equal(branchLineage(readTimelineView(envCrash.saveDir), branchAfterCrash).length, 3);
  // 重启后 getReplay 依据节点元数据对账。
  const restarted = envCrash.restart();
  const host = restarted.authenticate(envCrash.tokens.host!);
  const reconciled = restarted.getTimelineReplay(host, { replayId: started.replayId });
  assert.equal(reconciled.steps[0]?.status, "committed");
  assert.equal(reconciled.progress.committed, 1);
  assert.equal(reconciled.pendingItems.length, 0);
  assert.equal(reconciled.status, "paused");
  // 重试原请求继续下一步，不重复提交已完成轮次。
  const continued = restarted.resumeTimelineReplay(host, {
    operationId: "sign-crash",
    replayId: started.replayId,
    expectedVersion: started.version,
    resolution: {
      action: "sign",
      trialId: pendingSign.trialId,
      resultDigest: pendingSign.resultDigest,
    },
  });
  assert.equal(continued.status, "paused");
  assert.equal(continued.steps[0]?.status, "committed");
  assert.equal(continued.steps[1]?.status, "awaiting_signature");
  const completed = signReplaySteps(envCrash, continued, "crash-continue");
  assert.equal(completed.status, "completed");
  const crashHistories = branchHistories(envCrash.saveDir, branchCrash.branchId);
  assert.equal(crashHistories.length, 2);
  assert.equal(crashHistories[0]!.history.stateAfter.units["blue-11acr"]?.personnel, 27);
  assert.equal(crashHistories[1]!.history.stateAfter.units["blue-11acr"]?.personnel, 27);
  assert.equal(crashHistories[1]!.history.stateAfter.lossLedger?.records.length, 1);
  const crashView = readTimelineView(envCrash.saveDir);
  const crashLineage = branchLineage(
    crashView,
    crashView.branches.get(branchCrash.branchId)!,
  );
  assert.equal(crashLineage.length, 4);
  assert.equal(
    crashLineage.filter(
      (node) => node.replayId === started.replayId && node.replayStepIndex === 0,
    ).length,
    1,
  );
  assert.equal(
    crashLineage.filter(
      (node) => node.replayId === started.replayId && node.replayStepIndex === 1,
    ).length,
    1,
  );
  assert.equal(loadPublishedChain(envCrash.saveDir).pointer.hour, 24);
  assert.equal(hashFiles(envCrash.saveDir)["current.json"] !== undefined, true);
});

function sourceHistoryRelativePath(saveDir: string, closingHourThreshold: number): string {
  const chain = loadPublishedChain(saveDir);
  const round = chain.rounds.find(
    (item) => item.history.closingHour >= closingHourThreshold,
  )!;
  return round.historyPath;
}
