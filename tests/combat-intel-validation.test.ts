import test from "node:test";
import assert from "node:assert/strict";
import {
  assessEngagementIntelligence,
  correctReport,
  IntelligenceError,
} from "../src/intelligence/index.js";
import { ENGAGEMENT, baseState, addValidReport } from "./combat-helpers.js";

test("交战拒绝迟到、过期、误报、无关和已被取代的报告", () => {
  const base = baseState();
  const lateState = addValidReport(base, "red", "late-rpt", {
    availableAtHour: 3,
    deliveredAtHour: 3,
  }).state;
  assert.throws(
    () =>
      assessEngagementIntelligence(lateState, {
        ...ENGAGEMENT,
        startHour: 2,
        intelligence: { red: { level: "I2", reportIds: ["late-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_UNAVAILABLE",
  );
  const undelivered = addValidReport(base, "red", "undelivered-rpt", {
    deliveredAtHour: null,
  }).state;
  assert.throws(
    () =>
      assessEngagementIntelligence(undelivered, {
        ...ENGAGEMENT,
        intelligence: { red: { level: "I2", reportIds: ["undelivered-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_UNAVAILABLE",
  );
  const expired = addValidReport(base, "red", "expired-rpt", {
    validUntilHour: 1,
  }).state;
  assert.throws(
    () =>
      assessEngagementIntelligence(expired, {
        ...ENGAGEMENT,
        startHour: 2,
        intelligence: { red: { level: "I2", reportIds: ["expired-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_EXPIRED",
  );
  const falseReport = addValidReport(base, "red", "false-rpt", {
    linkKind: "false-report",
    targetUnitIds: [],
  }).state;
  assert.throws(
    () =>
      assessEngagementIntelligence(falseReport, {
        ...ENGAGEMENT,
        intelligence: { red: { level: "I2", reportIds: ["false-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_FALSE",
  );
  const unrelated = addValidReport(base, "red", "unrelated-rpt", {
    targetUnitIds: ["blue-3ad"],
  }).state;
  assert.throws(
    () =>
      assessEngagementIntelligence(unrelated, {
        ...ENGAGEMENT,
        intelligence: { red: { level: "I2", reportIds: ["unrelated-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_UNRELATED",
  );

  const original = addValidReport(base, "red", "superseded-rpt").state;
  const corrected = correctReport(original, {
    operationId: "fix-superseded",
    reportId: "superseded-rpt",
    side: "red",
    correctedAtHour: 1,
    correctionKind: "update",
    description: "已核对更新",
  });
  assert.throws(
    () =>
      assessEngagementIntelligence(corrected.state, {
        ...ENGAGEMENT,
        startHour: 2,
        intelligence: { red: { level: "I2", reportIds: ["superseded-rpt@v1"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "INTEL_REPORT_SUPERSEDED",
  );
  const valid = assessEngagementIntelligence(corrected.state, {
    ...ENGAGEMENT,
    startHour: 2,
    intelligence: { red: { level: "I2", reportIds: ["superseded-rpt@v2"] } },
  });
  assert.equal(valid.sides.red.level, "I2");
  assert.equal(valid.sides.blue.level, "I0");
  assert.equal(valid.advantage.side, "red");

  assert.throws(
    () =>
      assessEngagementIntelligence(corrected.state, {
        ...ENGAGEMENT,
        startHour: 2,
        intelligence: { blue: { level: "I2", reportIds: ["superseded-rpt@v2"] } },
      }),
    (error: unknown) =>
      error instanceof IntelligenceError && error.code === "UNKNOWN_REPORT",
  );
});

