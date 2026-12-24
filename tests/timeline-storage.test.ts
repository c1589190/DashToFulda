import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { setupTimelineRuntime, createTimelineSave } from "./timeline-helpers.js";
import { hashFiles, listFilesRecursive, makeTempDir } from "./helpers.js";
import {
  loadPublishedCampaign,
  loadPublishedChain,
  readCurrentPointer,
} from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import { buildTimeline } from "../src/review/timeline.js";
import { readTimelineView } from "../src/timeline/store.js";
import { listNodes } from "../src/timeline/service.js";
import { restoreLegacyBackup } from "../src/timeline/upgrade.js";
import { branchWorkspaceAbs } from "../src/timeline/paths.js";
import { WorkStore } from "../src/runtime/store.js";
import { R1DraftStore, resolveR1Dice } from "../src/simulation/r1-draft-store.js";
import { loadPublishedRecon, publishReconResult } from "../src/storage/recon-store.js";
import type { RoundWorkFile, TrialResultFile } from "../src/runtime/work-types.js";

function openNodeId(env: ReturnType<typeof setupTimelineRuntime>) {
  const listing = env.getService().listTimelineNodes(env.host, { kind: "opening" });
  return listing.nodes[0]!.nodeId;
}

function branchWorkspace(saveDir: string, branchId: string): string {
  const view = readTimelineView(saveDir);
  const branch = view.branches.get(branchId);
  assert.ok(branch);
  return branchWorkspaceAbs(saveDir, branch);
}

function minimalRound(campaignId: string, hour: number, marker: string): RoundWorkFile {
  return {
    schemaVersion: 1,
    campaignId,
    openingHour: hour,
    targetHour: hour + 4,
    phase: "orders_frozen",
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
    receipts: {
      [`op-${marker}`]: {
        operationId: `op-${marker}`,
        method: "probe",
        actorParticipantId: marker,
        campaignId,
        openingHour: hour,
        requestDigest: digestOf(marker),
        createdAt: "2026-12-24T00:00:00.000Z",
        result: { marker },
      },
    },
  };
}

test("时间线 2.2：旧档只读映射稳定、显式升级失败回退、旧程序拒读与缺失快照定位", () => {
  const env = setupTimelineRuntime("timeline-legacy-map");
  const service = env.getService();
  const host = env.host;
  const beforeHash = hashFiles(env.saveDir);
  const first = service.listTimelineNodes(host, {});
  const second = service.listTimelineNodes(host, {});
  assert.equal(first.storageFormat, "legacy-v1");
  assert.equal(first.upgradeRequired, true);
  assert.deepEqual(
    first.nodes.map((node) => [node.nodeId, node.hour, node.kind]),
    second.nodes.map((node) => [node.nodeId, node.hour, node.kind]),
  );
  assert.deepEqual(hashFiles(env.saveDir), beforeHash, "只读映射不改写旧档");

  // 缺失正式状态快照可定位到节点、时刻与路径。
  const missingCopy = makeTempDir("timeline-missing-snapshot");
  cpSync(env.saveDir, missingCopy, { recursive: true });
  const missingPointer = readCurrentPointer(missingCopy);
  rmSync(join(missingCopy, missingPointer.statePath));
  assert.throws(
    () => listNodes({ saveDir: missingCopy, now: env.now }, {}),
    (error: unknown) => {
      const runtime = error as { code?: string; details?: Record<string, unknown> };
      assert.equal(runtime.code, "TIMELINE_SNAPSHOT_MISSING");
      assert.equal(runtime.details?.path, missingPointer.statePath);
      assert.equal(typeof runtime.details?.nodeId, "string");
      assert.equal(runtime.details?.hour, 24);
      return true;
    },
  );
  const openingCopy = makeTempDir("timeline-missing-opening");
  cpSync(env.saveDir, openingCopy, { recursive: true });
  rmSync(join(openingCopy, "opening.json"));
  assert.throws(
    () => listNodes({ saveDir: openingCopy, now: env.now }, {}),
    (error: unknown) => {
      const runtime = error as { code?: string; details?: Record<string, unknown> };
      assert.equal(runtime.code, "TIMELINE_SNAPSHOT_MISSING");
      assert.equal(runtime.details?.path, "opening.json");
      return true;
    },
  );

  // 升级中途失败：原指针与旧链保持可读；重试节点身份稳定。
  const flaky = setupTimelineRuntime("timeline-upgrade-fail");
  let failOnce = true;
  const flakyService = new DecisionRuntimeService({
    saveDir: flaky.saveDir,
    logger: flaky.logger,
    now: flaky.now,
    timelineFaultInjector: (stage) => {
      if (failOnce && stage === "upgrade-after-index") {
        failOnce = false;
        throw new Error("simulated upgrade crash");
      }
    },
  });
  const flakyHost = flakyService.authenticate(flaky.tokens.host!);
  const legacyNodes = flakyService.listTimelineNodes(flakyHost, {}).nodes.map((node) => node.nodeId);
  assert.throws(() => flakyService.upgradeTimeline(flakyHost, { operationId: "upgrade-retry" }));
  assert.equal(JSON.parse(readFileSync(join(flaky.saveDir, "current.json"), "utf8")).schemaVersion, 1);
  assert.equal(loadPublishedChain(flaky.saveDir).rounds.length, 2);
  assert.equal(flakyService.listTimelineNodes(flakyHost, {}).storageFormat, "legacy-v1");
  assert.equal(existsSync(join(flaky.saveDir, "timeline")), false);
  const upgraded = flakyService.upgradeTimeline(flakyHost, { operationId: "upgrade-retry" });
  assert.equal(upgraded.status, "upgraded");
  const retriedNodes = flakyService
    .listTimelineNodes(flakyHost, {})
    .nodes.map((node) => node.nodeId);
  assert.deepEqual(retriedNodes, legacyNodes, "重试升级保持节点身份稳定");
  assert.equal(existsSync(join(flaky.saveDir, upgraded.backupPath!, "current.json")), true);
  assert.equal(
    JSON.parse(readFileSync(join(flaky.saveDir, upgraded.backupPath!, "current.json"), "utf8")).schemaVersion,
    1,
  );
  const again = flakyService.upgradeTimeline(flakyHost, { operationId: "upgrade-retry" });
  assert.equal(again.formalNodeId, upgraded.formalNodeId);
  const duplicate = flakyService.upgradeTimeline(flakyHost, { operationId: "upgrade-second" });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(flakyService.listTimelineNodes(flakyHost, {}).nodes.length, 3);

  // 旧程序只识别 schemaVersion 1 指针，显式拒绝新格式。
  const raw = JSON.parse(readFileSync(join(flaky.saveDir, "current.json"), "utf8")) as {
    schemaVersion: number;
  };
  assert.equal(raw.schemaVersion, 2);
  const oldProgramReadPointer = () => {
    if (raw.schemaVersion !== 1) throw new Error("INVALID_POINTER");
    return raw;
  };
  assert.throws(oldProgramReadPointer, /INVALID_POINTER/);

  // 回退备份恢复旧档入口，新分支资料保留供复核。
  const branch = flakyService.forkTimelineBranch(flakyHost, {
    operationId: "fork-before-rollback",
    sourceNodeId: openNodeId(flaky),
  });
  restoreLegacyBackup(flaky.saveDir, upgraded.backupPath!);
  assert.equal(JSON.parse(readFileSync(join(flaky.saveDir, "current.json"), "utf8")).schemaVersion, 1);
  assert.equal(readCurrentPointer(flaky.saveDir).schemaVersion, 1);
  assert.equal(loadPublishedChain(flaky.saveDir).rounds.length, 2);
  assert.equal(existsSync(join(flaky.saveDir, "timeline", "branches", `${branch.branch.branchId}.json`)), true);
  assert.equal(flakyService.listTimelineNodes(flakyHost, {}).storageFormat, "legacy-v1");
});

test("时间线 2.1：升级后正式链、只读复盘与同局分支查询适配", () => {
  const env = setupTimelineRuntime("timeline-chain-adapt");
  const { service, host, saveDir } = env;
  const before = loadPublishedChain(saveDir);
  const upgrade = service.upgradeTimeline(host, { operationId: "upgrade-chain" });
  assert.equal(upgrade.status, "upgraded");
  const chain = loadPublishedChain(saveDir);
  assert.deepEqual(
    chain.rounds.map((round) => round.history.digest),
    before.rounds.map((round) => round.history.digest),
  );
  assert.equal(chain.openingState.hour, 16);
  assert.equal(chain.openingState.units["blue-11acr"]!.personnel, 30);
  assert.equal(chain.rounds[1]!.history.stateAfter.units["blue-11acr"]!.personnel, 27);
  const timeline = buildTimeline(saveDir);
  assert.deepEqual(timeline.nodes.map((node) => node.hour), [16, 20, 24]);
  assert.equal(timeline.currentHour, 24);
  assert.deepEqual(timeline.nodes.map((node) => node.kind), ["opening", "commit", "commit"]);

  const opening = service.listTimelineNodes(host, { kind: "opening" }).nodes[0]!;
  const branchA = service.forkTimelineBranch(host, {
    operationId: "fork-a",
    sourceNodeId: opening.nodeId,
    name: "H+16 修正 A",
  });
  const branchB = service.forkTimelineBranch(host, {
    operationId: "fork-b",
    sourceNodeId: opening.nodeId,
    name: "H+16 修正 B",
  });
  assert.notEqual(branchA.branch.branchId, branchB.branch.branchId);
  const listA = service.listTimelineNodes(host, { branchId: branchA.branch.branchId });
  const listB = service.listTimelineNodes(host, { branchId: branchB.branch.branchId });
  assert.equal(listA.nodes.length, 1);
  assert.equal(listB.nodes.length, 1);
  assert.equal(listA.nodes[0]!.isFormalHead, false);
  assert.equal(listA.branches.length, 3);
  const node = service.getTimelineNode(host, {
    nodeId: listA.nodes[0]!.nodeId,
    includeState: true,
  });
  assert.equal(node.node.isFormalHead, false);
  assert.equal(node.branches.length, 3);
  assert.equal(node.state?.hour, 16);
  assert.equal(node.node.availableActions.includes("fork"), true);
  // 只读接口默认只呈现正式线，分支节点不出现在正式复盘中。
  const formalTimeline = buildTimeline(saveDir);
  assert.deepEqual(formalTimeline.nodes.map((item) => item.hour), [16, 20, 24]);
  assert.equal(Object.keys(loadPublishedChain(saveDir).rounds).length, 2);
});

test("时间线 2.3：两个 H+16 分支隔离工作稿、试算、侦察、草稿与回执，原线不变", () => {
  const env = setupTimelineRuntime("timeline-isolation", { recon: true });
  const { service, host, saveDir } = env;
  service.upgradeTimeline(host, { operationId: "upgrade-iso" });
  const opening = service.listTimelineNodes(host, { kind: "opening" }).nodes[0]!;
  const branchA = service.forkTimelineBranch(host, {
    operationId: "fork-iso-a",
    sourceNodeId: opening.nodeId,
  }).branch;
  const branchB = service.forkTimelineBranch(host, {
    operationId: "fork-iso-b",
    sourceNodeId: opening.nodeId,
  }).branch;
  const workspaceA = branchWorkspace(saveDir, branchA.branchId);
  const workspaceB = branchWorkspace(saveDir, branchB.branchId);
  const chainBefore = loadPublishedChain(saveDir);
  const formalBefore = digestOf(chainBefore.openingState);
  const historyDigestsBefore = chainBefore.rounds.map((item) => item.history.digest);
  const formalFilesBefore = {
    current: readFileSync(join(saveDir, "current.json"), "utf8"),
    history: listFilesRecursive(join(saveDir, "history")),
    states: listFilesRecursive(join(saveDir, "states")),
  };
  const formalProjectionBefore = digestOf(buildTimeline(saveDir));

  const campaignId = chainBefore.pointer.campaignId;
  const stores = [workspaceA, workspaceB].map(
    (root) => new WorkStore(saveDir, { workspaceRoot: root }),
  );
  for (const [index, store] of stores.entries()) {
    const marker = `branch-${index === 0 ? "a" : "b"}`;
    const trialId = "trial-shared-id";
    const round = minimalRound(campaignId, 16, marker);
    round.trials.push({
      trialId,
      status: "completed",
      createdBy: { participantId: marker, role: "host" },
      createdAt: "2026-12-24T00:00:00.000Z",
    } as never);
    store.writeRound(round);
    const trial: TrialResultFile = {
      schemaVersion: 1,
      campaignId,
      openingHour: 16,
      trialId,
      frozenOrdersDigest: digestOf(marker),
      refereeInput: { marker } as never,
      result: { marker, trialId, candidateState: env.openingState } as never,
    };
    store.writeTrial(trial);
  }
  assert.equal(
    (stores[0]!.readTrial(16, "trial-shared-id")!.result as unknown as { marker: string }).marker,
    "branch-a",
  );
  assert.equal(
    (stores[1]!.readTrial(16, "trial-shared-id")!.result as unknown as { marker: string }).marker,
    "branch-b",
  );
  assert.equal(
    (stores[0]!.readRound(16)!.receipts["op-branch-a"]?.result as unknown as { marker: string }).marker,
    "branch-a",
  );
  assert.equal(
    (stores[1]!.readRound(16)!.receipts["op-branch-b"]?.result as unknown as { marker: string }).marker,
    "branch-b",
  );
  assert.equal(new WorkStore(saveDir).readRound(16), null, "正式工作区未被分支写入污染");

  const draftsA = new R1DraftStore(workspaceA);
  const draftsB = new R1DraftStore(workspaceB);
  resolveR1Dice(draftsA, {
    campaignId,
    openingHour: 16,
    openingDigest: "open-a",
    rulesDigest: "rules-a",
    rulesContentDigest: "content-a",
    eventId: "E1",
    purpose: "test",
    dice: [2, 3],
  });
  resolveR1Dice(draftsB, {
    campaignId,
    openingHour: 16,
    openingDigest: "open-b",
    rulesDigest: "rules-b",
    rulesContentDigest: "content-b",
    eventId: "E1",
    purpose: "test",
    dice: [5, 6],
  });
  const valuesA = draftsA.read(campaignId, 16)!.dice;
  const valuesB = draftsB.read(campaignId, 16)!.dice;
  assert.deepEqual(Object.values(valuesA)[0]!.dice, [2, 3]);
  assert.deepEqual(Object.values(valuesB)[0]!.dice, [5, 6]);

  // 分支侦察发布节点写入各自工作区，不覆盖正式侦察或对方分支。
  const formalReconBefore = readFileSync(join(saveDir, "recon", "H016.json"), "utf8");
  const reconSource = createTimelineSave("timeline-recon-source", { recon: true });
  const publication = loadPublishedRecon(reconSource.saveDir, 16)!.publication;
  for (const root of [workspaceA, workspaceB]) {
    publishReconResult({ saveDir, publication, workspaceRoot: root });
    assert.equal(
      loadPublishedRecon(saveDir, 16, { workspaceRoot: root })?.publication.signature.digest,
      publication.signature.digest,
    );
  }
  assert.equal(readFileSync(join(saveDir, "recon", "H016.json"), "utf8"), formalReconBefore);
  assert.equal(
    existsSync(join(workspaceA, "recon", "H016.json")),
    true,
  );
  assert.equal(
    existsSync(join(workspaceB, "recon", "H016.json")),
    true,
  );

  const chainAfter = loadPublishedChain(saveDir);
  assert.equal(digestOf(chainAfter.openingState), formalBefore);
  assert.deepEqual(
    chainAfter.rounds.map((item) => item.history.digest),
    historyDigestsBefore,
  );
  assert.equal(readFileSync(join(saveDir, "current.json"), "utf8"), formalFilesBefore.current);
  assert.deepEqual(listFilesRecursive(join(saveDir, "history")), formalFilesBefore.history);
  assert.deepEqual(listFilesRecursive(join(saveDir, "states")), formalFilesBefore.states);
  assert.equal(digestOf(buildTimeline(saveDir)), formalProjectionBefore);

  // 恢复扫描遍历保留分支：有效试算不误报，孤立试算与临时文件可定位。
  const orphanTrial = join(workspaceA, "work/rounds/H016/trials/orphan.json");
  writeFileSync(orphanTrial, "{}\n");
  const tempFile = join(workspaceB, "work/.left.tmp");
  writeFileSync(tempFile, "x");
  const recovered = loadPublishedCampaign(saveDir, { log: false });
  assert.equal(
    recovered.recovery.orphanFiles.some((file) => file.endsWith("/trials/orphan.json")),
    true,
  );
  assert.equal(
    recovered.recovery.tempFiles.some((file) => file.endsWith("/work/.left.tmp")),
    true,
  );
  assert.equal(
    recovered.recovery.orphanFiles.some((file) => file.includes("trial-shared-id")),
    false,
  );
  assert.equal(
    recovered.recovery.orphanFiles.some(
      (file) => file.startsWith("history/") || file.startsWith("states/"),
    ),
    false,
  );
});
