import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  advanceFormalRound,
  correctBranch,
  forkFromOpening,
  setupTimelineRuntime,
  signReplaySteps,
  upgradeEnv,
} from "./timeline-helpers.js";
import {
  loadPublishedCampaign,
  loadPublishedChain,
  readCurrentPointer,
} from "../src/storage/campaign-store.js";
import { buildTimeline } from "../src/review/timeline.js";
import {
  readTimelineView,
} from "../src/timeline/store.js";
import { branchWorkspaceAbs } from "../src/timeline/paths.js";
import { WorkStore } from "../src/runtime/store.js";
import {
  groupPreviewCacheFor,
  previewCacheFor,
} from "../src/runtime/command-preview-cache.js";
import type { RoundWorkFile } from "../src/runtime/work-types.js";

function activeRoundWork(campaignId: string, hour: number): RoundWorkFile {
  return {
    schemaVersion: 1,
    campaignId,
    openingHour: hour,
    targetHour: hour + 4,
    phase: "recon_intake",
    version: 1,
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
    reconConfig: {},
    intake: {},
    commandInterpretations: {},
    commandAssessments: {},
    inquiries: [],
    responses: [],
    escalations: [],
    disclosures: [],
    tasks: [],
    drafts: [],
    trials: [],
    reportDeliveries: [],
    deliberations: [],
    deliberationControl: {},
    letters: [],
    nextSequence: 0,
    receipts: {},
  };
}

function preparedBranch(prefix: string) {
  const env = setupTimelineRuntime(prefix);
  upgradeEnv(env, `${prefix}-upgrade`);
  const branch = forkFromOpening(env, `${prefix}-fork`, "修正分支");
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
    `${prefix}-correction`,
  );
  assert.equal(corrected.preview.valid, true);
  const service = env.getService();
  const oldHead = service.listTimelineNodes(env.host, {}).formal.headNodeId;
  const targetSource = service
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay = service.startTimelineReplay(env.host, {
    operationId: `${prefix}-replay`,
    branchId: branch.branchId,
    targetNodeId: targetSource.nodeId,
  });
  replay = signReplaySteps(env, replay, `${prefix}-sign`);
  assert.equal(replay.status, "completed");
  const targetHead = replay.branch.headNodeId;
  const comparison = service.compareTimelineNodes(env.host, {
    fromNodeId: oldHead,
    toNodeId: targetHead,
  });
  return { env, branch, corrected: corrected.applied!, oldHead, targetHead, replay, comparison };
}

test("时间线 4.1：分页比较与对象定位，覆盖单位、账目、事件、战报和缺失依据", () => {
  const env = setupTimelineRuntime("timeline-compare", {
    rulePath: "R1",
    r1RequiresIntensityRuling: true,
  });
  const service = env.getService();
  upgradeEnv(env, "upgrade-compare");
  const nodes = service.listTimelineNodes(env.host, {}).nodes;
  const opening = nodes.find((node) => node.hour === 16)!;
  const h24 = nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  const first = service.compareTimelineNodes(env.host, {
    fromNodeId: opening.nodeId,
    toNodeId: h24.nodeId,
    limit: 5,
  });
  assert.equal(first.summary.unitsChanged > 0, true);
  assert.equal(first.summary.ledgersChanged > 0, true);
  assert.equal(first.summary.eventsChanged > 0, true);
  assert.equal(first.summary.reportsAffected > 0, true);
  assert.equal(first.items.length, 5);
  assert.equal(first.page.hasMore, true);
  assert.equal(first.page.total, first.summary.totalItems);
  assert.equal(typeof first.comparisonDigest, "string");
  assert.equal(
    first.items.every(
      (item) =>
        item.sources.length > 0 &&
        item.sources.some((source) => source.kind === "round" && typeof source.historyDigest === "string") &&
        item.missingBasis === false &&
        item.locator.category === item.category &&
        item.locator.objectId === item.objectId,
    ),
    true,
  );
  const second = service.compareTimelineNodes(env.host, {
    fromNodeId: opening.nodeId,
    toNodeId: h24.nodeId,
    limit: 10,
    cursor: first.page.nextCursor,
  });
  assert.equal(second.comparisonDigest, first.comparisonDigest);
  assert.equal(
    first.items.some((left) => second.items.some((right) => right.id === left.id)),
    false,
  );
  const reportPage = service.compareTimelineNodes(env.host, {
    fromNodeId: opening.nodeId,
    toNodeId: h24.nodeId,
    category: "report",
    limit: 2,
  });
  assert.equal(reportPage.items.length, 2);
  assert.equal(reportPage.items.every((item) => item.category === "report"), true);
  assert.equal(reportPage.summary.reportsAffected > 0, true);
  const located = service.compareTimelineNodes(env.host, {
    fromNodeId: opening.nodeId,
    toNodeId: h24.nodeId,
    objectType: "unit",
    objectId: "blue-11acr",
    limit: 20,
  });
  assert.equal(located.items.length > 0, true);
  assert.equal(
    located.items.every(
      (item) => item.objectType === "unit" && item.objectId === "blue-11acr",
    ),
    true,
  );
  const byField = service.compareTimelineNodes(env.host, {
    fromNodeId: opening.nodeId,
    toNodeId: h24.nodeId,
    objectType: "unit",
    objectId: "blue-11acr",
    field: "losses.personnel",
    limit: 5,
  });
  assert.equal(byField.items.length, 1);
  assert.equal(byField.items[0]?.field, "losses.personnel");
  assert.equal(byField.items[0]?.locator.field, "losses.personnel");
  assert.throws(
    () =>
      service.compareTimelineNodes(env.host, {
        fromNodeId: "node-missing",
        toNodeId: h24.nodeId,
      }),
    { code: "UNKNOWN_NODE" },
  );
  assert.throws(
    () =>
      service.compareTimelineNodes(env.host, {
        fromNodeId: opening.nodeId,
        toNodeId: h24.nodeId,
        limit: 999,
      }),
    { code: "INVALID_RUNTIME_INPUT" },
  );
  assert.throws(
    () =>
      service.compareTimelineNodes(env.host, {
        fromNodeId: opening.nodeId,
        toNodeId: h24.nodeId,
        cursor: "missing-cursor",
      }),
    { code: "INVALID_RUNTIME_INPUT" },
  );

  // 缺失依据：分支轮次节点缺少历史引用时，差异仍可查看但标记缺失依据。
  const envMissing = setupTimelineRuntime("timeline-compare-missing-basis");
  upgradeEnv(envMissing, "upgrade-missing-basis");
  const branch = forkFromOpening(envMissing, "fork-missing-basis");
  correctBranch(
    envMissing,
    branch.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "缺失依据用例",
    "correction-missing-basis",
  );
  const serviceMissing = envMissing.getService();
  const sourceTarget = serviceMissing
    .listTimelineNodes(envMissing.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay = serviceMissing.startTimelineReplay(envMissing.host, {
    operationId: "replay-missing-basis",
    branchId: branch.branchId,
    targetNodeId: sourceTarget.nodeId,
  });
  replay = signReplaySteps(envMissing, replay, "missing-basis-sign");
  const branchView = readTimelineView(envMissing.saveDir);
  const branchHead = branchView.nodes.get(replay.branch.headNodeId)!;
  const nodeFile = join(envMissing.saveDir, "timeline", "nodes", `${branchHead.nodeId}.json`);
  const rawNode = JSON.parse(readFileSync(nodeFile, "utf8")) as Record<string, unknown>;
  delete rawNode.historyRef;
  writeFileSync(nodeFile, JSON.stringify(rawNode, null, 2));
  const diff = serviceMissing.compareTimelineNodes(envMissing.host, {
    fromNodeId: serviceMissing.listTimelineNodes(envMissing.host, {}).formal.headNodeId,
    toNodeId: branchHead.nodeId,
  });
  const changed = diff.items.find((item) => item.field === "morale");
  assert.ok(changed);
  assert.equal(changed!.missingBasis, true);
  assert.equal(changed!.missingBasisReasons.includes("HISTORY_MISSING"), true);
  assert.equal(diff.summary.missingBasis >= 1, true);
});

test("时间线 4.2：校验权限版本、活动候选、过期确认与目标链签署后原子切换", () => {
  const prepared = preparedBranch("timeline-activate");
  const { env, branch, oldHead, targetHead, replay, comparison } = prepared;
  const service = env.getService();
  const approval = {
    reason: "核对差异后采用修正线",
    comparisonDigest: comparison.comparisonDigest,
  };
  const baseInput = {
    operationId: "activate-1",
    branchId: branch.branchId,
    nodeId: targetHead,
    expectedFormalHeadNodeId: oldHead,
    expectedTargetRevision: replay.branch.revision,
    approval,
  };

  // 缓存预热，切换成功后应失效。
  const cache = previewCacheFor(service.deps);
  const groupCache = groupPreviewCacheFor(service.deps);
  cache.set("stale-key", { baselineDigest: "old" } as never);
  groupCache.set("stale-key", { baselineDigest: "old" } as never);

  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        approval: { ...approval, comparisonDigest: "stale-comparison" },
      }),
    { code: "STALE_APPROVAL" },
  );
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-wrong-head",
        expectedFormalHeadNodeId: "node-wrong",
      }),
    { code: "VERSION_CONFLICT" },
  );
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-wrong-target-version",
        expectedTargetRevision: replay.branch.revision + 5,
      }),
    { code: "VERSION_CONFLICT" },
  );
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-not-head",
        nodeId: prepared.corrected.node.nodeId,
      }),
    { code: "VERSION_CONFLICT" },
  );
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-no-reason",
        approval: { ...approval, reason: "  " },
      }),
    { code: "INVALID_RUNTIME_INPUT" },
  );
  // 目标分支仅有更正、尚未完成可审签重推时拒绝。
  const incomplete = forkFromOpening(env, "fork-incomplete");
  const serviceForIncomplete = env.getService();
  const opening = serviceForIncomplete
    .listTimelineNodes(env.host, { kind: "opening" })
    .nodes[0]!;
  const incompleteCompare = serviceForIncomplete.compareTimelineNodes(env.host, {
    fromNodeId: oldHead,
    toNodeId: opening.nodeId,
  });
  assert.throws(
    () =>
      serviceForIncomplete.activateTimelineBranch(env.host, {
        operationId: "activate-incomplete",
        branchId: incomplete.branchId,
        nodeId: incomplete.headNodeId,
        approval: {
          reason: "不完整分支",
          comparisonDigest: incompleteCompare.comparisonDigest,
        },
      }),
    { code: "TARGET_INCOMPLETE" },
  );
  // 目标分支存在未完成重推任务时拒绝。
  const branchActive = forkFromOpening(env, "fork-active-replay");
  const targetSource = serviceForIncomplete
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  const activeReplay = serviceForIncomplete.startTimelineReplay(env.host, {
    operationId: "replay-active",
    branchId: branchActive.branchId,
    targetNodeId: targetSource.nodeId,
  });
  assert.equal(activeReplay.status, "paused");
  const activeHead = serviceForIncomplete
    .listTimelineNodes(env.host, { branchId: branchActive.branchId })
    .branches.find((item) => item.branchId === branchActive.branchId)!.headNodeId;
  const activeCompare = serviceForIncomplete.compareTimelineNodes(env.host, {
    fromNodeId: oldHead,
    toNodeId: activeHead,
  });
  assert.throws(
    () =>
      serviceForIncomplete.activateTimelineBranch(env.host, {
        operationId: "activate-active-replay",
        branchId: branchActive.branchId,
        nodeId: activeHead,
        approval: {
          reason: "活动重推",
          comparisonDigest: activeCompare.comparisonDigest,
        },
      }),
    { code: "ACTIVE_CANDIDATES" },
  );
  // 正式线存在未发布活动回合时拒绝。
  const formalStore = new WorkStore(env.saveDir);
  formalStore.writeRound(activeRoundWork("fulda-synthetic-1980", 24));
  assert.throws(
    () => service.activateTimelineBranch(env.host, baseInput),
    { code: "ACTIVE_CANDIDATES" },
  );
  rmSync(join(env.saveDir, "work", "rounds", "H024.json"));

  const activated = service.activateTimelineBranch(env.host, baseInput);
  assert.equal(activated.status, "activated");
  assert.equal(activated.formalBranchId, branch.branchId);
  assert.equal(activated.formalNodeId, targetHead);
  assert.equal(activated.previousFormalBranchId, "main");
  assert.equal(activated.previousFormalNodeId, oldHead);
  assert.equal(activated.hour, 24);
  assert.equal(activated.staleProjections.oldBranchId, "main");
  assert.equal(activated.staleProjections.oldHeadNodeId, oldHead);
  assert.equal(activated.staleProjections.invalidated, true);
  assert.equal(cache.size, 0);
  assert.equal(groupCache.size, 0);

  const pointer = readCurrentPointer(env.saveDir);
  assert.equal(pointer.schemaVersion, 2);
  assert.equal(pointer.hour, 24);
  assert.equal(pointer.formalBranchId, branch.branchId);
  assert.equal(pointer.formalNodeId, targetHead);
  assert.equal(
    pointer.activeWorkspace,
    readTimelineView(env.saveDir).branches.get(branch.branchId)!.workspaceDir,
  );
  const formalState = loadPublishedCampaign(env.saveDir, { log: false }).state;
  assert.equal(formalState.units["red-1st-armor"]?.morale, "low");
  const chain = loadPublishedChain(env.saveDir);
  assert.equal(chain.rounds.length, 2);
  assert.deepEqual(chain.rounds.map((item) => item.history.closingHour), [20, 24]);
  const timeline = buildTimeline(env.saveDir);
  assert.deepEqual(timeline.nodes.map((item) => item.hour), [16, 16, 20, 24]);
  assert.deepEqual(timeline.nodes.map((item) => item.kind), [
    "opening",
    "correction",
    "commit",
    "commit",
  ]);
  const after = service.listTimelineNodes(env.host, {});
  assert.equal(after.formal.headNodeId, targetHead);
  assert.equal(after.formal.hour, 24);
  const oldBranch = after.branches.find((item) => item.branchId === "main")!;
  assert.equal(oldBranch.isFormal, false);
  assert.equal(oldBranch.supersededByNodeId, targetHead);
  assert.equal(typeof oldBranch.supersededAt, "string");
  const oldNode = service.getTimelineNode(env.host, {
    nodeId: oldHead,
    includeState: true,
  });
  assert.equal(oldNode.state?.units["red-1st-armor"]?.morale, "high");
  assert.equal(
    service.getTimelineNode(env.host, { nodeId: targetHead, includeState: true }).state?.units[
      "red-1st-armor"
    ]?.morale,
    "low",
  );

  // 旧回执重复提交返回同一结果，不重复切换；新操作切换到当前正式线被拒。
  const retried = service.activateTimelineBranch(env.host, baseInput);
  assert.deepEqual(retried, activated);
  assert.equal(readCurrentPointer(env.saveDir).formalNodeId, targetHead);
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-2",
        expectedFormalHeadNodeId: targetHead,
        expectedTargetRevision: activated.branchRevision,
      }),
    { code: "ALREADY_FORMAL_LINE" },
  );
  // 重启后工作区同步到新线，可从新 H+24 开启下一轮。
  const restarted = env.restart();
  const host = restarted.authenticate(env.tokens.host!);
  const context = restarted.getWorkContext(host);
  assert.equal(context.officialHour, 24);
  const opened = restarted.openRound(host, { operationId: "open-h24-after-activate" });
  assert.equal(opened.openingHour, 24);
  assert.equal(opened.targetHour, 28);
  assert.equal(opened.phase, "recon_intake");
  const branchRoot = branchWorkspaceAbs(
    env.saveDir,
    readTimelineView(env.saveDir).branches.get(branch.branchId)!,
  );
  assert.equal(existsSync(join(branchRoot, "work", "rounds", "H024.json")), true);
  assert.equal(existsSync(join(env.saveDir, "work", "rounds", "H024.json")), false);
});

test("时间线 4.3：并发推进与过期确认被拒，切换中断重试不重复切换，可从新 H+24 续推 H+28", () => {
  const prepared = preparedBranch("timeline-activate-crash");
  const { env, branch, oldHead, targetHead, replay, comparison } = prepared;
  const service = env.getService();
  const baseInput = {
    branchId: branch.branchId,
    nodeId: targetHead,
    expectedTargetRevision: replay.branch.revision,
    approval: {
      reason: "核对后采用修正线",
      comparisonDigest: comparison.comparisonDigest,
    },
  };
  // 并发推进：正式线先推进到 H+28，旧审核摘要与旧正式头均被拒绝。
  const advanced = advanceFormalRound(env, { turn: 24 });
  assert.equal(advanced.outcome.commit.pointer.hour, 28);
  const newFormal = service.listTimelineNodes(env.host, {}).formal;
  assert.equal(newFormal.hour, 28);
  assert.notEqual(newFormal.headNodeId, oldHead);
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-stale-head",
        expectedFormalHeadNodeId: oldHead,
      }),
    { code: "VERSION_CONFLICT" },
  );
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        ...baseInput,
        operationId: "activate-stale-approval",
        expectedFormalHeadNodeId: newFormal.headNodeId,
        expectedFormalRevision: newFormal.revision,
      }),
    { code: "STALE_APPROVAL" },
  );
  // 用新正式头重新比较后仍可切换；暂停一次模拟切换中断。
  const freshCompare = service.compareTimelineNodes(env.host, {
    fromNodeId: newFormal.headNodeId,
    toNodeId: targetHead,
  });
  const freshInput = {
    operationId: "activate-after-advance",
    branchId: branch.branchId,
    nodeId: targetHead,
    expectedFormalHeadNodeId: newFormal.headNodeId,
    expectedFormalRevision: newFormal.revision,
    expectedTargetRevision: replay.branch.revision,
    approval: {
      reason: "重新比较后切换",
      comparisonDigest: freshCompare.comparisonDigest,
    },
  };
  let crashOnce = true;
  const crashing = env.restart({
    timelineFaultInjector: (stage: string) => {
      if (crashOnce && stage === "activate-after-pointer-swap") {
        crashOnce = false;
        throw new Error("simulated crash after pointer swap");
      }
    },
  });
  assert.throws(() => crashing.activateTimelineBranch(env.host, freshInput));
  // 重启后只看到完整新线，且指针已记录原操作收据。
  const pointerAfterCrash = readCurrentPointer(env.saveDir);
  assert.equal(pointerAfterCrash.formalNodeId, targetHead);
  assert.equal(pointerAfterCrash.hour, 24);
  const chainAfterCrash = loadPublishedChain(env.saveDir);
  assert.equal(chainAfterCrash.pointer.hour, 24);
  assert.equal(chainAfterCrash.rounds.length, 2);
  assert.equal(
    loadPublishedCampaign(env.saveDir, { log: false }).state.units["red-1st-armor"]?.morale,
    "low",
  );
  const restarted = env.restart();
  const host = restarted.authenticate(env.tokens.host!);
  const retried = restarted.activateTimelineBranch(host, freshInput);
  assert.equal(retried.formalNodeId, targetHead);
  assert.equal(retried.hour, 24);
  assert.equal(readCurrentPointer(env.saveDir).formalNodeId, targetHead);
  assert.equal(
    restarted.listTimelineNodes(host, {}).branches.filter(
      (item) => item.branchId === branch.branchId,
    ).length,
    1,
  );
  assert.throws(
    () =>
      restarted.activateTimelineBranch(host, {
        ...freshInput,
        operationId: "activate-after-crash-new-op",
      }),
    { code: "ALREADY_FORMAL_LINE" },
  );
  // 旧线仍可访问，重启后可从新 H+24 续推 H+28。
  const oldHeadNode = restarted.getTimelineNode(host, {
    nodeId: oldHead,
    includeState: true,
  });
  assert.equal(oldHeadNode.state?.units["red-1st-armor"]?.morale, "high");
  const oldBranchNodes = restarted.listTimelineNodes(host, { branchId: "main" });
  assert.equal(oldBranchNodes.nodes.some((node) => node.nodeId === oldHead), true);
  const continued = advanceFormalRound(env, { turn: 24 });
  assert.equal(continued.outcome.commit.status, "committed");
  assert.equal(continued.outcome.commit.pointer.hour, 28);
  assert.equal(continued.outcome.commit.pointer.formalNodeId, continued.outcome.commit.pointer.formalNodeId);
  const afterContinue = loadPublishedChain(env.saveDir);
  assert.equal(afterContinue.rounds.length, 3);
  assert.deepEqual(afterContinue.rounds.map((item) => item.history.closingHour), [20, 24, 28]);
  const finalView = readTimelineView(env.saveDir);
  const finalHead = finalView.nodes.get(finalView.formalNodeId)!;
  assert.equal(finalHead.hour, 28);
  assert.equal(finalHead.parentId, targetHead);
  assert.equal(finalHead.sourceRoundId, undefined);
  const finalTimeline = buildTimeline(env.saveDir);
  assert.equal(finalTimeline.currentHour, 28);
  assert.deepEqual(finalTimeline.nodes.map((node) => node.hour), [16, 16, 20, 24, 28]);
  assert.deepEqual(loadPublishedCampaign(env.saveDir, { log: false }).recovery, {
    orphanFiles: [],
    tempFiles: [],
  });
});

test("时间线 4.2：目标链签署或历史损坏时拒绝切换", () => {
  const env = setupTimelineRuntime("timeline-activate-invalid-chain");
  upgradeEnv(env, "upgrade-invalid-chain");
  const branch = forkFromOpening(env, "fork-invalid-chain");
  correctBranch(
    env,
    branch.branchId,
    [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    "链损坏用例",
    "correction-invalid-chain",
  );
  const service = env.getService();
  const targetSource = service
    .listTimelineNodes(env.host, {})
    .nodes.find((node) => node.hour === 24 && node.kind === "round")!;
  let replay = service.startTimelineReplay(env.host, {
    operationId: "replay-invalid-chain",
    branchId: branch.branchId,
    targetNodeId: targetSource.nodeId,
  });
  replay = signReplaySteps(env, replay, "invalid-chain-sign");
  const view = readTimelineView(env.saveDir);
  const headNode = view.nodes.get(replay.branch.headNodeId)!;
  // 破坏目标链最后一轮历史的签署摘要。
  const historyFile = join(env.saveDir, headNode.historyRef!);
  const rawHistory = JSON.parse(readFileSync(historyFile, "utf8")) as Record<string, unknown>;
  rawHistory.digest = "tampered-history-digest";
  writeFileSync(historyFile, JSON.stringify(rawHistory, null, 2));
  const oldHead = service.listTimelineNodes(env.host, {}).formal.headNodeId;
  assert.throws(
    () =>
      service.activateTimelineBranch(env.host, {
        operationId: "activate-invalid-chain",
        branchId: branch.branchId,
        nodeId: replay.branch.headNodeId,
        expectedFormalHeadNodeId: oldHead,
        approval: { reason: "尝试切换", comparisonDigest: "any" },
      }),
    { code: "TARGET_INCOMPLETE" },
  );
  assert.equal(readCurrentPointer(env.saveDir).hour, 24);
  assert.equal(
    service.listTimelineNodes(env.host, {}).formal.headNodeId,
    oldHead,
  );
  assert.equal(loadPublishedChain(env.saveDir).rounds.length, 2);
});
