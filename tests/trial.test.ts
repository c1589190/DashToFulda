import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { executeScenarioRound } from "../src/campaign/service.js";
import { Logger, RotatingFileSink } from "../src/logging/index.js";
import { freezeOrders } from "../src/orders/index.js";
import {
  loadScenario,
  materializeScenarioOrders,
  type ScenarioRound,
} from "../src/scenario/index.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import { digestOf } from "../src/storage/digest.js";
import {
  initializeStore,
  loadPublishedCampaign,
  loadPublishedChain,
} from "../src/storage/campaign-store.js";
import { MemorySink, hashFiles, makeTempDir } from "./helpers.js";

function prepareRound(
  scenario: ReturnType<typeof loadScenario>,
  round: ScenarioRound,
  state = scenario.openingState,
) {
  const { candidates, confirmations } = materializeScenarioOrders(round);
  return freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates,
    confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
}

test("3.2 两轮试算：三阶段共用四小时窗，首轮机场损伤只影响下一轮系数", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir("trial-facilities");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  const first = executeScenarioRound({
    saveDir,
    round: scenario.rounds[0]!,
    trialId: "trial-r0",
  });
  assert.deepEqual(
    first.result.phases.map((phase) => phase.phase),
    ["3A", "3B", "3C"],
  );
  assert.deepEqual(first.result.window, { startHour: 0, endHour: 4 });
  for (const phase of first.result.phases) {
    assert.deepEqual(phase.window, { startHour: 0, endHour: 4 });
    assert.equal(typeof phase.durationMs, "number");
    assert.equal(phase.durationMs >= 0, true);
  }
  const air0 = first.result.phases[0].outcome;
  assert.equal(air0.openingCoefficients["blue-fulda-ab"], 1);
  assert.equal(
    air0.shares.find((share) => share.shareId === "r0-red-strike")?.effectiveSorties,
    5,
  );
  assert.deepEqual(first.result.candidateState.airbases["blue-fulda-ab"], {
    id: "blue-fulda-ab",
    name: "蓝方富尔达机场",
    side: "blue",
    location: { lon: 9.68, lat: 50.56 },
    status: "damaged",
    repairHoursRemaining: 12,
  });
  for (const event of first.result.events) {
    assert.equal(event.startHour >= 0 && event.endHour <= 4, true);
  }

  const second = executeScenarioRound({
    saveDir,
    round: scenario.rounds[1]!,
    trialId: "trial-r1",
  });
  const air1 = second.result.phases[0].outcome;
  assert.equal(air1.openingCoefficients["blue-fulda-ab"], 0.5);
  assert.equal(air1.openingCoefficients["red-werra-ab"], 1);
  assert.equal(
    air1.shares.find((share) => share.shareId === "r1-blue-cap")?.effectiveSorties,
    4,
  );
  assert.equal(
    air1.shares.find((share) => share.shareId === "r1-red-cap")?.effectiveSorties,
    6,
  );
  for (const phase of second.result.phases) {
    assert.deepEqual(phase.window, { startHour: 4, endHour: 8 });
  }
  const h8 = second.result.candidateState;
  assert.equal(h8.hour, 8);
  assert.equal(h8.airbases["blue-fulda-ab"]?.status, "damaged");
  assert.equal(h8.airbases["blue-fulda-ab"]?.repairHoursRemaining, 8);
  assert.equal(h8.airbases["red-werra-ab"]?.status, "damaged");
  assert.equal(h8.airbases["blue-northag-ab"]?.status, "damaged");
  // 首轮已提交结果中的期初系数不受后续新伤影响。
  assert.equal(
    first.result.phases[0].outcome.openingCoefficients["blue-fulda-ab"],
    1,
  );
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds.length, 2);
  assert.deepEqual(chain.rounds[0]!.history.phases[0].phase, "3A");
  assert.deepEqual(
    (chain.rounds[1]!.history.phases[0].outcome as typeof air1).openingCoefficients[
      "blue-fulda-ab"
    ],
    0.5,
  );
});

test("3.1 跨战区 3C 重复核销 3B 份额时拒绝试算、保留正式状态并可按编号定位日志", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir("trial-duplicate");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  const officialBefore = loadPublishedCampaign(saveDir, { log: false });
  const pointerBefore = JSON.stringify(officialBefore.pointer);
  const historyBefore = hashFiles(saveDir);
  const frozen = prepareRound(scenario, scenario.rounds[0]!);
  const frozenBefore = digestOf(frozen);
  const referee = structuredClone(scenario.rounds[0]!.referee);
  // r0-blue-cas 已在 3B fulda 交战消耗；3C 在 northag 再次引用同一份额。
  referee.strikes.push({
    id: "strike-cross-theater-duplicate",
    theater: "northag",
    side: "blue",
    shareIds: ["r0-blue-cas"],
    targetAirbaseId: "blue-northag-ab",
    startHour: 3,
    endHour: 4,
    damage: { status: "damaged", repairHours: 4 },
  });
  const logDir = makeTempDir("trial-logs");
  const sink = new RotatingFileSink({ dir: logDir, baseName: "trial" });
  const logger = new Logger({ sink, level: "info", debug: true });
  let caught: unknown;
  try {
    runTrial(officialBefore.state, frozen, referee, {
      trialId: "trial-dup-cross-theater",
      logger,
    });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof TrialError);
  assert.equal(caught.code, "DUPLICATE_ALLOCATION");
  assert.equal(caught.phase, "3C");
  assert.equal(caught.conflictPhase, "3B");
  assert.equal(digestOf(frozen), frozenBefore);
  assert.equal(JSON.stringify(loadPublishedCampaign(saveDir, { log: false }).pointer), pointerBefore);
  assert.deepEqual(hashFiles(saveDir), historyBefore);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
  // 按试算编号从日志定位原因、阶段、错误码与正式状态未改变。
  const logText = sink
    .listFiles()
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  const records = logText
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const failed = records.filter(
    (record) => record.trialId === "trial-dup-cross-theater" && record.phase === "3C",
  );
  assert.equal(failed.length >= 1, true);
  const failedEvent = records.find(
    (record) =>
      record.trialId === "trial-dup-cross-theater" &&
      record.event === "trial.failed",
  );
  assert.ok(failedEvent);
  assert.equal(failedEvent.errorCode, "DUPLICATE_ALLOCATION");
  assert.equal(failedEvent.phase, "3C");
  assert.equal(failedEvent.conflictPhase, "3B");
  assert.deepEqual(failedEvent.counts, { officialStateChanged: false });
  assert.equal(logText.includes("PRIVATE_ORDER"), false);
  assert.equal(logText.includes("PRIVATE_GUIDANCE"), false);
  assert.equal(logText.includes("token="), false);
  // 阶段耗时日志存在。
  assert.equal(
    records.some(
      (record) =>
        record.trialId === "trial-dup-cross-theater" &&
        record.event === "trial.phase.complete",
    ),
    true,
  );
});

test("3.1 缺少显式空中裁定与越界时间窗不静默猜测", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const frozen = prepareRound(scenario, scenario.rounds[0]!);
  const noAir = structuredClone(scenario.rounds[0]!.referee) as unknown as Record<
    string,
    unknown
  >;
  delete (noAir as { air?: unknown }).air;
  assert.throws(
    () =>
      runTrial(scenario.openingState, frozen, noAir as never, {
        trialId: "trial-no-air",
      }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "MISSING_AIR_ADJUDICATION" &&
      error.phase === "3A",
  );
  const outside = structuredClone(scenario.rounds[0]!.referee);
  const movement = outside.ground.movements[0]!;
  movement.endHour = 4.5;
  assert.throws(
    () =>
      runTrial(scenario.openingState, frozen, outside, {
        trialId: "trial-outside-window",
      }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "OUTSIDE_TIME_WINDOW" &&
      error.phase === "3B",
  );
  const duplicateShare = structuredClone(scenario.rounds[0]!.referee);
  duplicateShare.air.shares.push(structuredClone(duplicateShare.air.shares[0]!));
  assert.throws(
    () => runTrial(scenario.openingState, frozen, duplicateShare),
    (error: unknown) =>
      error instanceof TrialError && error.code === "DUPLICATE_SHARE_ID",
  );
});

test("3.1 失败试算不修改传入期初副本且日志可按编号定位", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const state = structuredClone(scenario.openingState);
  const before = digestOf(state);
  const frozen = prepareRound(scenario, scenario.rounds[0]!, state);
  const bad = structuredClone(scenario.rounds[0]!.referee);
  bad.strikes[0]!.shareIds = ["r0-blue-cap"];
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info", debug: true });
  assert.throws(
    () =>
      runTrial(state, frozen, bad, {
        trialId: "trial-bad-mission",
        logger,
      }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "SHARE_MISSION_MISMATCH" &&
      error.phase === "3C",
  );
  assert.equal(digestOf(state), before);
  const record = sink.records.find((item) => item.event === "trial.failed");
  assert.ok(record);
  assert.equal(record.trialId, "trial-bad-mission");
  assert.equal(record.errorCode, "SHARE_MISSION_MISMATCH");
  assert.equal(record.phase, "3C");
  assert.equal(record.counts?.officialStateChanged, false);
});
