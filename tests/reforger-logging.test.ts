import test from "node:test";
import assert from "node:assert/strict";
import { Logger } from "../src/logging/index.js";
import { MemorySink, makeTempDir, readLogLines } from "./helpers.js";
import { mobilizationReferee } from "./mobilization-helpers.js";
import { makePlan, makeState, ordersWithActions, runRound, assertConservation } from "./reforger-helpers.js";
import { commitTrial } from "../src/storage/commit.js";
import { initializeStore, loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { signTrial } from "../src/simulation/signing.js";
import { RotatingFileSink } from "../src/logging/file-sink.js";
import { join } from "node:path";
import { TrialError } from "../src/simulation/errors.js";

test("5.2 返德者日志白名单、失败阶段标志、敏感字段不泄露与轮转", () => {
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const state = makeState(
    makePlan({
      recipients: makePlan().recipients.map((recipient) => ({
        ...recipient,
        arrivalHour: 0,
        refitEndHour: 8,
        assemblyHour: 10,
        availableHour: 10,
        airliftDeliveryHour: 10,
      })),
    }),
  );
  const referee = mobilizationReferee(state, {
    events: [
      {
        eventId: "dmg-log",
        type: "depotDamage",
        side: "red",
        depotId: "s1",
        effectiveHour: 1,
        sourceRef: "ruling-log",
        rulingRef: "ruling-log",
        rulingVersion: 1,
        damageRateBps: 417,
        basis: "PRIVATE_RULING_BASIS_NEVER_LOG",
      },
    ],
    worksheet: {
      rulings: [
        {
          rulingId: "ruling-log",
          basis: "PRIVATE_RULING_BASIS_NEVER_LOG",
          phase: "3C",
          ruleClause: "test",
          adoptedValue: { note: "PRIVATE_PAYLOAD" },
        },
      ],
    },
  });
  const orders = ordersWithActions(state);
  const { result } = runRound(state, referee, { trialId: "log-r0", orders, logger });
  const records = sink.records.filter((record) => record.operation === "reforger");
  const events = new Set(records.map((record) => record.event));
  assert.equal(events.has("reforger.prepared"), true);
  assert.equal(events.has("reforger.depot_damaged"), true);
  assert.equal(events.has("reforger.settled"), true);
  assert.equal(events.has("reforger.issued"), true);
  for (const record of records) {
    assert.equal(record.operation, "reforger");
    assert.equal(typeof record.ts, "string");
    assert.equal(typeof record.level, "string");
    assert.equal(typeof record.result, "string");
    const text = JSON.stringify(record);
    assert.equal(text.includes("PRIVATE_RULING_BASIS_NEVER_LOG"), false);
    assert.equal(text.includes("PRIVATE_PAYLOAD"), false);
    assert.equal("basis" in record, false);
  }

  // Failure path logs stage/reason and officialStateChanged=false.
  const failSink = new MemorySink();
  const failLogger = new Logger({ sink: failSink, level: "info" });
  const badReferee = mobilizationReferee(state, {
    events: [
      {
        eventId: "missing-ruling",
        type: "depotDamage",
        side: "red",
        depotId: "s1",
        effectiveHour: 1,
        sourceRef: "missing",
        rulingRef: "unknown-ruling",
        rulingVersion: 1,
        damageRateBps: 417,
        basis: "PRIVATE_BASIS",
      },
    ],
  });
  const ordersFail = ordersWithActions(state);
  assert.throws(
    () =>
      runRound(state, badReferee, {
        trialId: "log-fail",
        orders: ordersFail,
        logger: failLogger,
      }),
    (error: unknown) => error instanceof TrialError && error.code === "NEEDS_RULING",
  );
  const failed = failSink.records.find((record) => record.event === "reforger.failed");
  assert.ok(failed);
  assert.equal(failed?.errorCode, "NEEDS_RULING");
  assert.equal(failed?.counts?.officialStateChanged, false);
  assert.equal(JSON.stringify(failed).includes("PRIVATE_BASIS"), false);

  // Log write failure during commit does not break commit or cause double issuance.
  const dir = makeTempDir("reforger-log-commit");
  initializeStore(dir, structuredClone(state));
  const commitSink = new MemorySink();
  commitSink.failEvents.add("commit.committed");
  const commitLogger = new Logger({ sink: commitSink, level: "info" });
  const sig = signTrial(result, { id: "gm-log", role: "gm" });
  const first = commitTrial({
    saveDir: dir,
    result,
    signature: sig,
    frozenOrders: orders,
    refereeInput: referee,
    logger: commitLogger,
  });
  assert.equal(first.status, "committed");
  assert.equal(first.diagnostics.some((item) => item.errorCode === "LOG_WRITE_FAILED"), true);
  const after = loadPublishedCampaign(dir, { log: false }).state;
  assertConservation(after);
  const retry = commitTrial({
    saveDir: dir,
    result,
    signature: sig,
    frozenOrders: orders,
    refereeInput: referee,
    logger: commitLogger,
  });
  assert.equal(retry.status, "duplicate");
  assert.deepEqual(loadPublishedCampaign(dir, { log: false }).state.reforger, after.reforger);

  // Rotating file sink keeps reforger records bounded.
  const logDir = makeTempDir("reforger-rotate");
  const fileLogger = new Logger({
    sink: new RotatingFileSink({
      dir: logDir,
      baseName: "reforger",
      maxFileBytes: 600,
      maxFiles: 2,
      maxRecordBytes: 500,
    }),
    level: "info",
  });
  for (let i = 0; i < 20; i += 1) {
    fileLogger.info("reforger.issued", {
      operation: "reforger",
      result: "ok",
      campaignId: "c",
      gameHour: i,
      counts: { issued: i, models: 1 },
    });
  }
  const files = ["reforger.log", "reforger.1.log", "reforger.2.log"].filter((name) => {
    try {
      readLogLines(join(logDir, name));
      return true;
    } catch {
      return false;
    }
  });
  assert.ok(files.length >= 1 && files.length <= 2);
});
