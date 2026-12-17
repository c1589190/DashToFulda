import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { executeScenarioRound } from "../src/campaign/service.js";
import { Logger } from "../src/logging/index.js";
import { freezeOrders } from "../src/orders/index.js";
import {
  loadScenario,
  materializeScenarioOrders,
} from "../src/scenario/index.js";
import { signTrial } from "../src/simulation/signing.js";
import { runTrial } from "../src/simulation/trial.js";
import { CommitError } from "../src/storage/errors.js";
import { commitTrial } from "../src/storage/commit.js";
import { digestOf } from "../src/storage/digest.js";
import {
  initializeStore,
  loadPublishedCampaign,
  loadPublishedChain,
  readCurrentPointer,
} from "../src/storage/campaign-store.js";
import {
  MemorySink,
  listFilesRecursive,
  makeTempDir,
} from "./helpers.js";
import { buildSignedRound } from "./round-fixture.js";

test("3.3 幂等提交不重复扣损/推进，且提交后日志写入故障单独报告", () => {
  const built = buildSignedRound(0);
  const scenario = built.scenario;
  const saveDir = makeTempDir("commit-idempotent");
  const sink = new MemorySink();
  sink.failEvents.add("commit.committed");
  const logger = new Logger({ sink, level: "info" });
  initializeStore(saveDir, structuredClone(scenario.openingState), logger);
  const first = commitTrial({
    saveDir,
    result: built.result,
    signature: built.signature,
    frozenOrders: built.frozenOrders,
    refereeInput: built.refereeInput,
    logger,
  });
  assert.equal(first.status, "committed");
  assert.equal(first.clockAdvanced, true);
  assert.equal(first.diagnostics.some((item) => item.errorCode === "LOG_WRITE_FAILED"), true);
  assert.equal(first.pointer.hour, 4);
  assert.equal(first.pointer.historyPaths.length, 1);
  assert.equal(
    sink.records.some((record) => record.event === "commit.committed"),
    false,
  );
  const stateAfterFirst = digestOf(loadPublishedCampaign(saveDir, { log: false }).state);

  sink.failEvents.delete("commit.committed");
  const duplicate = commitTrial({
    saveDir,
    result: built.result,
    signature: built.signature,
    frozenOrders: built.frozenOrders,
    refereeInput: built.refereeInput,
    logger,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(duplicate.pointer.hour, 4);
  assert.equal(duplicate.pointer.historyPaths.length, 1);
  assert.equal(digestOf(loadPublishedCampaign(saveDir, { log: false }).state), stateAfterFirst);
  assert.equal(
    sink.records.some((record) => record.event === "commit.duplicate"),
    true,
  );
  assert.deepEqual(duplicate.diagnostics, []);

  // 已提交后同一轮次的新结果不能用旧签署或另一份签署再次推进时钟。
  const modifiedRound = structuredClone(scenario.rounds[0]!);
  modifiedRound.referee.ground.movements[0]!.to = { lon: 9.72, lat: 50.62 };
  const modifiedFrozen = freezeOrders({
    campaignId: scenario.openingState.campaignId,
    turn: 0,
    ...materializeScenarioOrders(modifiedRound),
    tree: scenario.openingState.formations,
    assignments: scenario.openingState.commandAssignments,
  });
  const modifiedResult = runTrial(
    scenario.openingState,
    modifiedFrozen,
    modifiedRound.referee,
    { trialId: "trial-r0-modified" },
  );
  const modifiedSignature = signTrial(modifiedResult, { id: "gm-test", role: "gm" });
  assert.throws(
    () =>
      commitTrial({
        saveDir,
        result: modifiedResult,
        signature: modifiedSignature,
        frozenOrders: modifiedFrozen,
        refereeInput: modifiedRound.referee,
      }),
    (error: unknown) =>
      error instanceof CommitError && error.code === "ROUND_ALREADY_COMMITTED",
  );
  assert.equal(readCurrentPointer(saveDir).hour, 4);
  assert.equal(readCurrentPointer(saveDir).historyPaths.length, 1);
});

test("3.4 按轮独立历史与状态快照，快照不复制历史或地图资源", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir("history-layout");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  executeScenarioRound({ saveDir, round: scenario.rounds[0]! });
  executeScenarioRound({ saveDir, round: scenario.rounds[1]! });
  const pointer = readCurrentPointer(saveDir);
  assert.equal(pointer.hour, 8);
  assert.equal(pointer.historyPaths.length, 2);
  assert.notEqual(pointer.historyPaths[0], pointer.historyPaths[1]);
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds.length, 2);
  assert.equal(chain.rounds[0]!.history.closingHour, 4);
  assert.equal(chain.rounds[1]!.history.closingHour, 8);
  assert.equal(chain.rounds[0]!.history.stateAfter.hour, 4);
  assert.equal(chain.rounds[1]!.history.stateAfter.hour, 8);
  assert.equal(chain.openingState.hour, 0);

  const stateFiles = listFilesRecursive(join(saveDir, "states"));
  assert.equal(stateFiles.length, 2);
  for (const relative of stateFiles) {
    const snapshot = JSON.parse(
      readFileSync(join(saveDir, "states", relative), "utf8"),
    ) as Record<string, unknown>;
    assert.deepEqual(
      Object.keys(snapshot).sort(),
      ["campaignId", "hour", "kind", "schemaVersion", "state"],
    );
    const text = JSON.stringify(snapshot);
    assert.equal(text.includes("history"), false);
    assert.equal(text.includes("PRIVATE_"), false);
    assert.equal(text.includes("terrain"), false);
    assert.equal(text.includes("metres.npy"), false);
    assert.equal(text.includes("frozenOrders"), false);
    assert.equal(text.includes("refereeInput"), false);
    assert.equal(text.length < 30000, true);
  }
  const historyFiles = listFilesRecursive(join(saveDir, "history"));
  assert.equal(historyFiles.length, 2);
  assert.equal(pointer.statePath.startsWith("states/"), true);
  assert.equal(pointer.historyPaths.every((path) => path.startsWith("history/")), true);
});

test("3.4 提交中断后恢复读到上一正式版本并记录恢复结果", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir("commit-interrupt");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  const built = buildSignedRound(0);
  const interruption = new Error("simulated crash");
  assert.throws(
    () =>
      commitTrial({
        saveDir,
        result: built.result,
        signature: built.signature,
        frozenOrders: built.frozenOrders,
        refereeInput: built.refereeInput,
        faultInjector: (stage) => {
          if (stage === "after-state") throw interruption;
        },
      }),
    (error: unknown) =>
      error instanceof CommitError && error.code === "COMMIT_INTERRUPTED",
  );
  assert.equal(readCurrentPointer(saveDir).hour, 0);
  assert.equal(readCurrentPointer(saveDir).historyPaths.length, 0);
  assert.equal(listFilesRecursive(join(saveDir, "states")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "history")).length, 1);

  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const recovered = loadPublishedCampaign(saveDir, { logger });
  assert.equal(recovered.state.hour, 0);
  assert.equal(recovered.pointer.hour, 0);
  assert.equal(recovered.recovery.orphanFiles.length >= 2, true);
  const recoveryLog = sink.records.find((record) => record.event === "store.recovered");
  assert.ok(recoveryLog);
  assert.equal(recoveryLog.result, "recovered");
  assert.equal(Number(recoveryLog.counts?.orphanFiles ?? 0) >= 2, true);
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds.length, 0);
  assert.equal(chain.openingState.hour, 0);

  // 恢复后重新提交同一结果可以正常推进一次。
  const retried = commitTrial({
    saveDir,
    result: built.result,
    signature: built.signature,
    frozenOrders: built.frozenOrders,
    refereeInput: built.refereeInput,
  });
  assert.equal(retried.status, "committed");
  assert.equal(retried.pointer.hour, 4);
  assert.equal(retried.pointer.historyPaths.length, 1);
});
