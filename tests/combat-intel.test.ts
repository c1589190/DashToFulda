import test from "node:test";
import assert from "node:assert/strict";
import {
  addReport,
  assessEngagementIntelligence,
  IntelligenceError,
  projectEngagementIntelligenceForSide,
  type EngagementIntelInput,
} from "../src/intelligence/index.js";
import { ENGAGEMENT, baseState, addValidReport } from "./combat-helpers.js";

test("交战情报等级、相对优势与分方投影避免泄露对手信息", () => {
  let state = baseState();
  const redReport = addValidReport(state, "red", "red-rpt").state;
  const blueReport = addValidReport(redReport, "blue", "blue-rpt").state;
  state = blueReport;
  const redId = "red-rpt@v1";
  const blueId = "blue-rpt@v1";
  const input: EngagementIntelInput = {
    red: {
      level: "I4",
      reportIds: [redId],
      basis: "PRIVATE_RED_BASIS",
    },
    blue: {
      level: "I2",
      reportIds: [blueId],
      basis: "PRIVATE_BLUE_BASIS",
    },
    effects: [
      {
        side: "red",
        type: "initiative",
        description: "先手",
        resource: "coordination-once",
      },
    ],
    note: "PRIVATE_COMBAT_NOTE",
  };
  const outcome = assessEngagementIntelligence(state, {
    ...ENGAGEMENT,
    intelligence: input,
  });
  assert.equal(outcome.sides.red.level, "I4");
  assert.equal(outcome.sides.blue.level, "I2");
  assert.equal(outcome.sides.red.levelNumber, 4);
  assert.equal(outcome.sides.blue.levelNumber, 2);
  assert.deepEqual(outcome.sides.red.reportIds, [redId]);
  assert.equal(outcome.difference, 2);
  assert.equal(outcome.advantage.side, "red");
  assert.equal(outcome.advantage.rating, "clear");
  assert.equal(outcome.advantage.margin, 2);
  assert.equal(outcome.effects.length, 1);
  assert.equal(outcome.effects[0]?.type, "initiative");
  assert.equal(outcome.effects[0]?.resource, "coordination-once");
  assert.equal(outcome.note, "PRIVATE_COMBAT_NOTE");

  const redProjection = projectEngagementIntelligenceForSide(outcome, "red");
  const blueProjection = projectEngagementIntelligenceForSide(outcome, "blue");
  assert.equal(redProjection.own.level, "I4");
  assert.deepEqual(redProjection.own.reportIds, [redId]);
  assert.equal(redProjection.relative, "advantaged");
  assert.equal(redProjection.advantageEffectApplied, true);
  assert.equal(blueProjection.own.level, "I2");
  assert.deepEqual(blueProjection.own.reportIds, [blueId]);
  assert.equal(blueProjection.relative, "disadvantaged");
  assert.equal(blueProjection.own.effects.length, 0);
  assert.equal(blueProjection.advantageEffectApplied, false);
  const redJson = JSON.stringify(redProjection);
  const blueJson = JSON.stringify(blueProjection);
  assert.equal(redJson.includes(blueId), false);
  assert.equal(redJson.includes("PRIVATE_BLUE_BASIS"), false);
  assert.equal(redJson.includes("PRIVATE_COMBAT_NOTE"), false);
  assert.equal(blueJson.includes(redId), false);
  assert.equal(blueJson.includes("I4"), false);
  assert.equal(blueJson.includes("PRIVATE_RED_BASIS"), false);
  assert.equal(blueJson.includes("PRIVATE_COMBAT_NOTE"), false);
  assert.equal(blueJson.includes("clear"), false);
  assert.equal(blueJson.includes("difference"), false);
});

test("情报对等无优势，单方优势按差值分级并拒绝重复或非占优方效果", () => {
  let state = baseState();
  state = addValidReport(state, "red", "eq-red").state;
  state = addValidReport(state, "blue", "eq-blue").state;
  const equal = assessEngagementIntelligence(state, {
    ...ENGAGEMENT,
    intelligence: {
      red: { level: "I2", reportIds: ["eq-red@v1"] },
      blue: { level: "I2", reportIds: ["eq-blue@v1"] },
    },
  });
  assert.equal(equal.difference, 0);
  assert.equal(equal.advantage.side, null);
  assert.equal(equal.advantage.rating, "none");
  assert.equal(equal.effects.length, 0);
  assert.equal(projectEngagementIntelligenceForSide(equal, "red").relative, "none");
  assert.deepEqual(projectEngagementIntelligenceForSide(equal, "red").own.effects, []);

  const ratings = [
    [1, "slight"],
    [2, "clear"],
    [3, "significant"],
    [4, "overwhelming"],
  ] as const;
  for (const [margin, rating] of ratings) {
    const result = assessEngagementIntelligence(state, {
      ...ENGAGEMENT,
      intelligence: {
        red: { level: `I${margin}` as "I1" | "I2" | "I3" | "I4", reportIds: ["eq-red@v1"] },
        blue: { level: "I0", reportIds: [] },
      },
    });
    assert.equal(result.advantage.side, "red");
    assert.equal(result.advantage.rating, rating);
    assert.equal(result.advantage.margin, margin);
  }

  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: {
          red: { level: "I2", reportIds: ["eq-red@v1"] },
          blue: { level: "I2", reportIds: ["eq-blue@v1"] },
          effects: [{ side: "red", type: "initiative" }],
        },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_ADVANTAGE_REQUIRED",
  );
  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: {
          red: { level: "I3", reportIds: ["eq-red@v1"] },
          blue: { level: "I1", reportIds: ["eq-blue@v1"] },
          effects: [{ side: "blue", type: "initiative" }],
        },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "ADVANTAGE_EFFECT_MISMATCH",
  );
  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: {
          red: { level: "I3", reportIds: ["eq-red@v1"] },
          blue: { level: "I1", reportIds: ["eq-blue@v1"] },
          effects: [
            { side: "red", type: "initiative" },
            { side: "red", type: "initiative" },
          ],
        },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "DUPLICATE_ADVANTAGE_EFFECT",
  );
  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: {
          red: { level: "I2", reportIds: [] },
        },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "MISSING_INTEL_REPORTS",
  );
});

