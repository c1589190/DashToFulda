import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { statSync } from "node:fs";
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
  twoUnitState,
} from "./mobilization-helpers.js";

test("5.2 己方兵牌/预警/战报显示实有、预计完成与中止原因，敌方与新闻不泄露", () => {
  const state = twoUnitState();
  const referee = mobilizationReferee(state, {
    events: [{ eventId: "harass", startHour: 0, endHour: 4 }],
    rulings: [
      {
        rulingId: "r-bravo",
        nodeIds: ["bravo"],
        eventIds: ["harass"],
        severity: "general",
        basis: "PRIVATE_RULING_BASIS_5_2",
      },
    ],
    engagements: [
      {
        id: "E-alpha",
        theater: "fulda",
        attackerUnit: "unit-enemy",
        defenderUnit: "unit-alpha",
        startHour: 2,
        endHour: 2.5,
        noLoss: true,
      },
    ],
  });
  const run = runMobilizationTrial(state, referee, { trialId: "vis-r0" });
  const projections = run.result.r1!.seatProjections as Record<string, Record<string, unknown>>;
  const blue = projections["blue:fulda"] as {
    ownUnits: Array<Record<string, unknown>>;
    reports: Array<{ facts: Array<Record<string, unknown>> }>;
    news: string[];
  };
  const red = projections["red:fulda"] as {
    ownUnits: Array<Record<string, unknown>>;
    news: string[];
  };
  const alpha = blue.ownUnits.find((unit) => unit.id === "unit-alpha")!;
  const bravo = blue.ownUnits.find((unit) => unit.id === "unit-bravo")!;
  assert.equal(alpha.personnel, 125);
  assert.equal((alpha.mobilization as Record<string, unknown>).status, "terminated");
  assert.equal((alpha.mobilization as Record<string, unknown>).stopReason, "direct-combat");
  assert.equal((alpha.mobilization as Record<string, unknown>).progressPercent, 25);
  assert.equal(bravo.personnel, 133);
  const bravoMob = bravo.mobilization as Record<string, unknown>;
  assert.equal(bravoMob.status, "active");
  assert.equal(bravoMob.reductionThisRound, 0.33);
  assert.equal(Math.round(bravoMob.progressPercent as number), 33);
  assert.equal((bravoMob.expectedCompletionHour as number) > 8, true);
  assert.equal((bravoMob.warnings as string[]).some((item) => item.includes("提前投入一线")), true);
  assert.equal((bravoMob.warnings as string[]).some((item) => item.includes("袭扰")), true);
  const ownReport = blue.reports.find((report) =>
    report.facts.some((fact) => fact.kind === "own-mobilization" && fact.unitId === "unit-alpha"),
  );
  assert.ok(ownReport);
  const factAlpha = ownReport!.facts.find(
    (fact) => fact.kind === "own-mobilization" && fact.unitId === "unit-alpha",
  )!;
  assert.equal(factAlpha.stopReason, "direct-combat");
  assert.equal(factAlpha.personnel, 125);
  const factBravo = ownReport!.facts.find(
    (fact) => fact.kind === "own-mobilization" && fact.unitId === "unit-bravo",
  )!;
  assert.equal(factBravo.reductionThisRound, 0.33);
  assert.equal(typeof factBravo.expectedCompletionHour, "number");
  const blueText = JSON.stringify(blue);
  const redText = JSON.stringify(red);
  const newsText = JSON.stringify(run.result.r1?.news ?? []);
  for (const text of [blueText, redText, newsText]) {
    assert.equal(text.includes("PRIVATE_RULING_BASIS_5_2"), false);
  }
  for (const text of [redText, newsText]) {
    assert.equal(text.includes("two-v1"), false);
  }
  assert.equal(redText.includes("unit-alpha"), false);
  assert.equal(redText.includes("unit-bravo"), false);
  assert.equal(red.ownUnits.some((unit) => unit.id === "unit-alpha"), false);
  assert.equal(newsText.includes("direct-combat"), false);

  const commandable = commandableUnitsForSeat(run.result.candidateState, "blue:fulda");
  assert.equal(
    commandable.some((unit) => unit.id === "unit-bravo" && unit.mobilization !== undefined),
    true,
  );
  assert.ok(unitMobilizationView(run.result.candidateState, "alpha"));
  const directProjection = projectR1ForSeat(run.result.candidateState, "red:fulda", 4);
  assert.equal(JSON.stringify(directProjection).includes("unit-alpha"), false);
});

test("5.3 统一日志记录阶段/错误码/正式状态标记、过滤敏感字段并轮转", () => {
  const state = twoUnitState();
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info", now: () => "2026-01-01T00:00:00.000Z" });
  const referee = mobilizationReferee(state, {
    events: [{ eventId: "harass", startHour: 0, endHour: 4 }],
    rulings: [
      {
        rulingId: "r-log",
        nodeIds: ["alpha"],
        eventIds: ["harass"],
        severity: "general",
        basis: "PRIVATE_RULING_BASIS_5_3",
      },
    ],
  });
  runMobilizationTrial(state, referee, { trialId: "log-ok", logger });
  const events = sink.records.map((record) => record.event);
  for (const name of [
    "mobilization.loaded",
    "mobilization.prepared",
    "mobilization.progress.settled",
    "mobilization.settled",
  ]) {
    assert.equal(events.includes(name), true, `缺少事件 ${name}`);
  }
  assert.equal(
    sink.records
      .filter((record) => record.event.startsWith("mobilization."))
      .every((record) => record.operation === "mobilization"),
    true,
  );
  assert.equal(sink.records.every((record) => typeof record.gameHour === "number"), true);
  assert.equal(JSON.stringify(sink.records).includes("PRIVATE_RULING_BASIS_5_3"), false);

  const failSink = new MemorySink();
  const failLogger = new Logger({ sink: failSink, level: "info" });
  const badReferee = mobilizationReferee(state, {
    events: [{ eventId: "harass", startHour: 0, endHour: 4 }],
    rulings: [
      {
        rulingId: "bad",
        nodeIds: ["alpha"],
        eventIds: ["harass"],
        reduction: 1.5,
        basis: "PRIVATE_BASIS_FAIL",
      },
    ],
  });
  assert.throws(
    () => runMobilizationTrial(structuredClone(state), badReferee, { trialId: "log-fail", logger: failLogger }),
  );
  const failed = failSink.records.find((record) => record.event === "mobilization.failed");
  assert.ok(failed);
  assert.equal(failed.errorCode, "INVALID_RULING");
  assert.equal(failed.counts?.officialStateChanged, false);
  assert.equal(JSON.stringify(failSink.records).includes("PRIVATE_BASIS_FAIL"), false);

  const dir = makeTempDir("mob-log-rotate");
  const logDir = join(dir, "logs");
  const rotating = new RotatingFileSink({
    dir: logDir,
    baseName: "mobilization",
    maxRecordBytes: 512,
    maxFileBytes: 700,
    maxFiles: 3,
  });
  const rotatingLogger = new Logger({ sink: rotating, level: "info" });
  for (let i = 0; i < 20; i += 1) {
    rotatingLogger.info("mobilization.progress.settled", {
      operation: "mobilization",
      result: "ok",
      campaignId: "campaign-rotate",
      gameHour: i,
      trialId: `trial-${i}`,
      phase: "3B",
      counts: { nodes: 12, progressed: i, issuedPersonnel: i * 10 },
    });
  }
  const files = rotating.listFiles();
  assert.equal(files.length <= 3, true);
  assert.equal(files.length >= 1, true);
  for (const file of files) {
    assert.equal(statSync(file).size <= 700, true);
    const lines = readLogLines(file);
    assert.equal(lines.every((record) => record.operation === "mobilization"), true);
  }
});
