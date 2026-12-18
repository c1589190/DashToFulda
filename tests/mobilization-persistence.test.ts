import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { statSync } from "node:fs";
import { commitTrial } from "../src/storage/commit.js";
import {
  initializeStore,
  loadPublishedCampaign,
  loadPublishedChain,
  readCurrentPointer,
} from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import { computeResultDigest, signTrial, verifySignature } from "../src/simulation/signing.js";
import { Logger, RotatingFileSink } from "../src/logging/index.js";
import { projectR1ForSeat, unitMobilizationView } from "../src/review/r1-projection.js";
import { commandableUnitsForSeat } from "../src/runtime/briefing.js";
import {
  MemorySink,
  makeTempDir,
  readLogLines,
} from "./helpers.js";
import {
  buildMobilizationState,
  mobilizationReferee,
  runMobilizationTrial,
} from "./mobilization-helpers.js";
import { twoUnitPlan, twoUnitState } from "./mobilization-helpers.js";

test("5.1 计划版本/裁定/增量进入签署与逐轮历史，重算旧签署失效，重复确认只入账一次", () => {
  const opening = twoUnitState();
  const saveDir = makeTempDir("mob-persist");
  initializeStore(saveDir, structuredClone(opening));
  const referee = mobilizationReferee(opening, {
    events: [{ eventId: "harass", startHour: 0, endHour: 4 }],
    rulings: [
      {
        rulingId: "r-1",
        nodeIds: ["alpha"],
        eventIds: ["harass"],
        severity: "general",
        basis: "RULING_SECRET_BASIS_5_1",
      },
    ],
  });
  const first = runMobilizationTrial(opening, referee, { trialId: "mob-r0" });
  const signature = signTrial(first.result, { id: "gm-mob", role: "gm" });
  assert.equal(
    first.result.r1?.mobilization?.planVersion,
    "two-v1",
  );
  assert.equal(first.result.r1?.mobilization?.rulings[0]?.basis, "RULING_SECRET_BASIS_5_1");
  const committed = commitTrial({
    saveDir,
    result: first.result,
    signature,
    frozenOrders: first.frozenOrders,
    refereeInput: referee,
  });
  assert.equal(committed.status, "committed");
  const state4 = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(state4.units["unit-alpha"]!.personnel, 133);
  assert.equal(state4.mobilization?.nodes.alpha?.planVersion, "two-v1");
  assert.equal(state4.mobilization?.nodes.alpha?.lastReduction, 0.33);
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds[0]!.history.r1?.mobilization?.planVersion, "two-v1");
  assert.equal(chain.rounds[0]!.history.r1?.mobilization?.nodes.find((n) => n.nodeId === "alpha")?.issuedThisRound.personnel, 33);
  const snapshotText = JSON.stringify(chain.rounds[0]!.history.stateAfter);
  assert.equal(snapshotText.includes("RULING_SECRET_BASIS_5_1"), false);
  assert.equal(snapshotText.includes("frozenOrders"), false);

  // 重复提交同一签署只返回 duplicate，不再入账。
  const duplicate = commitTrial({
    saveDir,
    result: first.result,
    signature,
    frozenOrders: first.frozenOrders,
    refereeInput: referee,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.units["unit-alpha"]!.personnel, 133);
  assert.equal(readCurrentPointer(saveDir).historyPaths.length, 1);

  // 修改降幅重算后旧签署失效，新签署只能按新版本入账。
  const changedReferee = structuredClone(referee);
  const r1 = changedReferee.r1 as { mobilizationRulings: Array<Record<string, unknown>> };
  r1.mobilizationRulings[0]!.reduction = 0.66;
  delete r1.mobilizationRulings[0]!.severity;
  const changed = runMobilizationTrial(opening, changedReferee, { trialId: "mob-r0-recalc" });
  assert.notEqual(computeResultDigest(changed.result), signature.digest);
  assert.throws(
    () => verifySignature(changed.result, signature),
    (error: unknown) => (error as { code?: string }).code === "SIGNATURE_DIGEST_MISMATCH",
  );
  const newSignature = signTrial(changed.result, { id: "gm-mob", role: "gm" });
  const secondDir = makeTempDir("mob-persist-new");
  initializeStore(secondDir, structuredClone(opening));
  const newCommit = commitTrial({
    saveDir: secondDir,
    result: changed.result,
    signature: newSignature,
    frozenOrders: changed.frozenOrders,
    refereeInput: changedReferee,
  });
  assert.equal(newCommit.status, "committed");
  assert.equal(loadPublishedCampaign(secondDir, { log: false }).state.units["unit-alpha"]!.personnel, 117);

  // 旧存档无 mobilization 字段保持可读。
  const legacyOpening = structuredClone(opening);
  delete (legacyOpening as { mobilization?: unknown }).mobilization;
  const legacyDir = makeTempDir("mob-legacy");
  initializeStore(legacyDir, legacyOpening);
  const legacyReferee = mobilizationReferee(legacyOpening);
  const legacyRun = runMobilizationTrial(legacyOpening, legacyReferee, { trialId: "legacy-r0" });
  const legacySig = signTrial(legacyRun.result, { id: "gm-legacy", role: "gm" });
  commitTrial({
    saveDir: legacyDir,
    result: legacyRun.result,
    signature: legacySig,
    frozenOrders: legacyRun.frozenOrders,
    refereeInput: legacyReferee,
  });
  const legacyLoaded = loadPublishedCampaign(legacyDir, { log: false }).state;
  assert.equal(legacyLoaded.mobilization, undefined);
  assert.equal(loadPublishedChain(legacyDir).rounds.length, 1);
});

test("5.1 日志写入失败不改变提交状态，重试仍为 duplicate 且库存不重复", () => {
  const opening = twoUnitState();
  const saveDir = makeTempDir("mob-log-fail-commit");
  initializeStore(saveDir, structuredClone(opening));
  const sink = new MemorySink();
  sink.failEvents.add("commit.committed");
  const logger = new Logger({ sink, level: "info" });
  const referee = mobilizationReferee(opening);
  const run = runMobilizationTrial(opening, referee, { trialId: "log-fail" });
  const signature = signTrial(run.result, { id: "gm-mob", role: "gm" });
  const first = commitTrial({
    saveDir,
    result: run.result,
    signature,
    frozenOrders: run.frozenOrders,
    refereeInput: referee,
    logger,
  });
  assert.equal(first.status, "committed");
  assert.equal(first.diagnostics.some((item) => item.errorCode === "LOG_WRITE_FAILED"), true);
  const stockAfter = loadPublishedCampaign(saveDir, { log: false }).state.units["unit-alpha"]!.personnel;
  const pointerAfter = readCurrentPointer(saveDir);
  sink.failEvents.delete("commit.committed");
  const retry = commitTrial({
    saveDir,
    result: run.result,
    signature,
    frozenOrders: run.frozenOrders,
    refereeInput: referee,
    logger,
  });
  assert.equal(retry.status, "duplicate");
  assert.equal(retry.clockAdvanced, false);
  assert.equal(readCurrentPointer(saveDir).historyPaths.length, pointerAfter.historyPaths.length);
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.units["unit-alpha"]!.personnel, stockAfter);
  assert.equal(digestOf(loadPublishedCampaign(saveDir, { log: false }).state), digestOf(loadPublishedCampaign(saveDir, { log: false }).state));
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.hour, 4);
  assert.equal(pointerAfter.hour, 4);
});

