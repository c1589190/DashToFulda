import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { executeScenarioRound } from "../src/campaign/service.js";
import { freezeOrders } from "../src/orders/index.js";
import { buildTimeline } from "../src/review/timeline.js";
import {
  loadScenario,
  materializeScenarioOrders,
} from "../src/scenario/index.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import {
  initializeStore,
  loadPublishedCampaign,
} from "../src/storage/campaign-store.js";
import { makeTempDir } from "./helpers.js";

function runTwoRounds(
  saveDir: string,
  scenario = loadScenario(resolve(process.cwd(), "assets")),
) {
  initializeStore(saveDir, structuredClone(scenario.openingState));
  executeScenarioRound({ saveDir, round: scenario.rounds[0]! });
  executeScenarioRound({ saveDir, round: scenario.rounds[1]! });
  return scenario;
}

test("4.3 开局与已发布记录生成时间线和相邻节点变化摘要", () => {
  const saveDir = makeTempDir("timeline-demo");
  runTwoRounds(saveDir);
  const timeline = buildTimeline(saveDir);
  assert.equal(timeline.currentHour, 8);
  assert.equal(timeline.currentLabel, "H+8");
  assert.deepEqual(
    timeline.nodes.map((node) => node.hour),
    [0, 4, 8],
  );
  assert.deepEqual(
    timeline.nodes.map((node) => node.label),
    ["H+0", "H+4", "H+8"],
  );
  const [h0, h4, h8] = timeline.nodes;
  assert.equal(h0!.changesFromPrevious, null);
  assert.equal(h0!.state.units.find((u) => u.id === "blue-11acr")?.location.lon, 9.64);
  assert.equal(h0!.state.units.find((u) => u.id === "blue-11acr")?.personnel, 140);
  assert.equal(h0!.state.airbases.find((a) => a.id === "blue-fulda-ab")?.status, "normal");

  assert.equal(h4!.changesFromPrevious?.fromHour, 0);
  assert.equal(h4!.changesFromPrevious?.toHour, 4);
  const h4Moves = h4!.changesFromPrevious!.unitMoves;
  assert.equal(
    h4Moves.some(
      (move) =>
        move.unitId === "blue-11acr" &&
        move.to.lon === 9.71 &&
        move.to.lat === 50.61 &&
        move.distanceKm > 0,
    ),
    true,
  );
  assert.equal(h4Moves.some((move) => move.unitId === "red-2nd-mech"), true);
  const h4Loss = h4!.changesFromPrevious!.losses.find(
    (loss) => loss.unitId === "blue-11acr",
  );
  assert.ok(h4Loss);
  assert.equal(h4Loss.personnelDelta, 6);
  assert.equal(h4Loss.equipmentDelta.ifv, 1);
  assert.equal(h4Loss.totalPersonnelLosses, 6);
  const h4Facility = h4!.changesFromPrevious!.facilityChanges.find(
    (change) => change.airbaseId === "blue-fulda-ab",
  );
  assert.ok(h4Facility);
  assert.equal(h4Facility.fromStatus, "normal");
  assert.equal(h4Facility.toStatus, "damaged");
  assert.equal(h4Facility.repairHoursBefore, 0);
  assert.equal(h4Facility.repairHoursAfter, 12);

  assert.equal(h8!.changesFromPrevious?.fromHour, 4);
  assert.equal(h8!.changesFromPrevious?.toHour, 8);
  assert.equal(
    h8!.changesFromPrevious!.unitMoves.some(
      (move) => move.unitId === "blue-11acr" && move.from.lon === 9.71,
    ),
    true,
  );
  const h8Loss = h8!.changesFromPrevious!.losses.find(
    (loss) => loss.unitId === "blue-11acr",
  );
  assert.ok(h8Loss);
  assert.equal(h8Loss.personnelDelta, 8);
  assert.equal(h8Loss.equipmentDelta.tank, 1);
  assert.equal(h8Loss.totalPersonnelLosses, 14);
  const facilities = h8!.changesFromPrevious!.facilityChanges;
  assert.equal(
    facilities.some(
      (change) =>
        change.airbaseId === "blue-fulda-ab" &&
        change.fromStatus === "damaged" &&
        change.toStatus === "damaged" &&
        change.repairHoursBefore === 12 &&
        change.repairHoursAfter === 8,
    ),
    true,
  );
  assert.equal(
    facilities.some(
      (change) =>
        change.airbaseId === "red-werra-ab" &&
        change.fromStatus === "normal" &&
        change.toStatus === "damaged",
    ),
    true,
  );
  assert.equal(
    h8!.state.airbases.filter((airbase) => airbase.status === "damaged").length,
    3,
  );
  assert.equal(
    h8!.state.units.find((unit) => unit.id === "blue-11acr")?.personnel,
    126,
  );
  const serialized = JSON.stringify(timeline);
  assert.equal(serialized.includes("PRIVATE_ORDER"), false);
  assert.equal(serialized.includes("PRIVATE_GUIDANCE"), false);
  assert.equal(serialized.includes("frozenOrders"), false);
});

test("4.3 修改合成输入重新推演后时间线变化摘要跟随结果变化", () => {
  const baselineDir = makeTempDir("timeline-baseline");
  runTwoRounds(baselineDir);
  const baseline = buildTimeline(baselineDir);

  const modifiedScenario = loadScenario(resolve(process.cwd(), "assets"));
  modifiedScenario.rounds[0]!.referee.ground.movements[0]!.to = {
    lon: 9.73,
    lat: 50.64,
  };
  const engagement = modifiedScenario.rounds[0]!.referee.ground.engagements[0]!;
  engagement.defenderLoss = { personnel: 11, equipment: { ifv: 1 } };
  modifiedScenario.rounds[0]!.referee.strikes[0]!.damage = {
    status: "damaged",
    repairHours: 20,
  };
  const modifiedDir = makeTempDir("timeline-modified");
  runTwoRounds(modifiedDir, modifiedScenario);
  const modified = buildTimeline(modifiedDir);
  const baseH4 = baseline.nodes.find((node) => node.hour === 4)!;
  const modH4 = modified.nodes.find((node) => node.hour === 4)!;
  const move = modH4.changesFromPrevious!.unitMoves.find(
    (item) => item.unitId === "blue-11acr",
  );
  assert.ok(move);
  assert.equal(move.to.lon, 9.73);
  assert.equal(move.to.lat, 50.64);
  assert.notEqual(
    move.distanceKm,
    baseH4.changesFromPrevious!.unitMoves.find(
      (item) => item.unitId === "blue-11acr",
    )!.distanceKm,
  );
  assert.equal(
    modH4.changesFromPrevious!.losses.find(
      (item) => item.unitId === "blue-11acr",
    )?.personnelDelta,
    11,
  );
  assert.equal(
    modH4.changesFromPrevious!.facilityChanges.find(
      (item) => item.airbaseId === "blue-fulda-ab",
    )?.repairHoursAfter,
    20,
  );
  const modH8 = modified.nodes.find((node) => node.hour === 8)!;
  assert.equal(
    modH8.changesFromPrevious!.facilityChanges.find(
      (item) => item.airbaseId === "blue-fulda-ab",
    )?.repairHoursAfter,
    16,
  );
  assert.equal(
    modH8.state.units.find((unit) => unit.id === "blue-11acr")?.personnel,
    140 - 11 - 8,
  );
});

test("4.3 失败或未签署试算不产生历史节点，页面链保持已有正式节点", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir("timeline-unpublished");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  executeScenarioRound({ saveDir, round: scenario.rounds[0]! });
  const before = buildTimeline(saveDir);
  assert.deepEqual(
    before.nodes.map((node) => node.hour),
    [0, 4],
  );
  assert.equal(before.currentHour, 4);

  const state = loadPublishedCampaign(saveDir, { log: false }).state;
  const round = structuredClone(scenario.rounds[1]!);
  const materialized = materializeScenarioOrders(round);
  const frozen = freezeOrders({
    campaignId: state.campaignId,
    turn: 4,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
  // 失败试算：3C 再次使用 3B 已核销份额。
  const failedReferee = structuredClone(round.referee);
  failedReferee.strikes.push({
    id: "strike-duplicate-failed",
    theater: "northag",
    side: "blue",
    shareIds: ["r1-blue-cas"],
    targetAirbaseId: "blue-northag-ab",
    startHour: 7,
    endHour: 8,
    damage: { status: "damaged", repairHours: 4 },
  });
  assert.throws(
    () =>
      runTrial(state, frozen, failedReferee, {
        trialId: "trial-failed-unpublished",
      }),
    (error: unknown) => error instanceof TrialError,
  );
  // 未签署试算：成功返回候选但从未提交，不进入正式链。
  const candidate = runTrial(state, frozen, structuredClone(round.referee), {
    trialId: "trial-unsigned-unpublished",
  });
  assert.equal(candidate.closingHour, 8);
  const after = buildTimeline(saveDir);
  assert.deepEqual(
    after.nodes.map((node) => node.hour),
    [0, 4],
  );
  assert.equal(after.currentHour, 4);
  assert.equal(after.currentLabel, "H+4");
  assert.equal(JSON.stringify(after).includes("trial-unsigned-unpublished"), false);
});
