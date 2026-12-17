import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { addReport, type EngagementIntelInput } from "../src/intelligence/index.js";
import { loadScenario, materializeScenarioOrders } from "../src/scenario/index.js";
import { freezeOrders } from "../src/orders/index.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import { Logger } from "../src/logging/index.js";
import { digestOf } from "../src/storage/digest.js";
import { MemorySink } from "./helpers.js";
import { addValidReport } from "./combat-helpers.js";

test("试算 3B 接入交战情报优势并保持日志白名单，失败不改期初", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const opening = structuredClone(scenario.openingState);
  let state = opening;
  state = addValidReport(state, "red", "trial-red").state;
  state = addValidReport(state, "blue", "trial-blue").state;
  const materialized = materializeScenarioOrders(scenario.rounds[0]!);
  const frozen = freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
  const referee = structuredClone(scenario.rounds[0]!.referee);
  referee.ground.engagements[0]!.intelligence = {
    red: {
      level: "I3",
      reportIds: ["trial-red@v1"],
      basis: "PRIVATE_RED_COMBAT_BASIS",
    },
    blue: {
      level: "I1",
      reportIds: ["trial-blue@v1"],
      basis: "PRIVATE_BLUE_COMBAT_BASIS",
    },
    effects: [{ side: "red", type: "first-contact-prep", resource: "prep-once" }],
    note: "PRIVATE_COMBAT_NOTE",
  };
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const result = runTrial(state, frozen, referee, { trialId: "trial-intel", logger });
  const ground = result.phases[1].outcome;
  const engagement = ground.engagements[0]!;
  assert.equal(engagement.id, "eng-r0-a");
  assert.equal(engagement.intelligence?.sides.red.level, "I3");
  assert.equal(engagement.intelligence?.sides.blue.level, "I1");
  assert.equal(engagement.intelligence?.advantage.side, "red");
  assert.equal(engagement.intelligence?.advantage.rating, "clear");
  assert.equal(engagement.intelligence?.effects[0]?.type, "first-contact-prep");
  assert.equal(engagement.combatants?.[0]?.loss.personnel, 9);
  assert.equal(engagement.combatants?.[1]?.loss.personnel, 6);
  assert.equal(ground.engagements[1]?.intelligence, undefined);
  const logText = JSON.stringify(sink.records);
  assert.equal(logText.includes("PRIVATE_RED_COMBAT_BASIS"), false);
  assert.equal(logText.includes("PRIVATE_BLUE_COMBAT_BASIS"), false);
  assert.equal(logText.includes("PRIVATE_COMBAT_NOTE"), false);
  assert.equal(logText.includes("trial-red"), false);
  assert.equal(logText.includes("trial-blue"), false);
  assert.equal(sink.records.some((record) => record.event === "combat.intel_assessed"), true);
  const assessed = sink.records.find((record) => record.event === "combat.intel_assessed");
  assert.equal(assessed?.phase, "3B");
  assert.equal(assessed?.result, "ok");
  assert.equal(assessed?.counts?.engagements, 1);
  assert.equal(assessed?.counts?.effects, 1);

  const beforeDigest = digestOf(state);
  const brokenReferee = structuredClone(referee);
  (brokenReferee.ground.engagements[0]!.intelligence as EngagementIntelInput).red = {
    level: "I2",
    reportIds: ["late-not-delivered@v1"],
  };
  assert.throws(
    () =>
      runTrial(state, frozen, brokenReferee, {
        trialId: "trial-intel-failed",
        logger,
      }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "UNKNOWN_REPORT" &&
      error.phase === "3B",
  );
  assert.equal(digestOf(state), beforeDigest);
});
