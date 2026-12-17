import test from "node:test";
import assert from "node:assert/strict";
import {
  addReport,
  correctReport,
  intelligenceQuery,
  setIntelUnitLinks,
  updatePossibleActivityArea,
} from "../src/intelligence/index.js";
import { digestOf } from "../src/storage/digest.js";
import { scenarioState, snapshot } from "./intelligence-helpers.js";

test("情报单位与真实编制/库存隔离，私有链接不进入分方投影", () => {
  const base = scenarioState();
  const beforeUnits = digestOf({
    units: base.units,
    formations: base.formations,
    lossLedger: base.lossLedger ?? null,
  });
  let state = addReport(base, {
    side: "red",
    reportId: "red-rpt-1",
    intelUnitId: "red-intel-1",
    observedAtHour: 0,
    description: "蓝方装甲单位迹象",
    estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 3 },
    confidence: "medium",
    recipients: [
      { seat: "red:fulda", availableAtHour: 0 },
      { seat: "red:hq", availableAtHour: 2 },
    ],
    targetUnitIds: ["blue-11acr"],
    linkKind: "true",
    privateNote: "PRIVATE_LINK_TRUTH",
  }).state;
  state = setIntelUnitLinks(state, {
    operationId: "link-multi",
    side: "red",
    intelUnitId: "red-intel-1",
    targetUnitIds: ["blue-11acr", "blue-3ad"],
    kind: "true",
  });
  const afterUnits = digestOf({
    units: state.units,
    formations: state.formations,
    lossLedger: state.lossLedger ?? null,
  });
  assert.equal(afterUnits, beforeUnits);
  assert.equal(state.intelligence?.links.length, 2);
  assert.equal(state.intelligence?.links.some((link) => link.targetUnitIds.length === 2), true);

  const fulda = intelligenceQuery(state, {
    side: "red",
    seat: "red:fulda",
    atHour: 0,
  });
  assert.equal(fulda.reports.length, 1);
  assert.equal(fulda.units.length, 1);
  assert.equal(fulda.reports[0]?.source.type, "natural");

  const hqEarly = intelligenceQuery(state, {
    side: "red",
    seat: "red:hq",
    atHour: 1,
  });
  assert.equal(hqEarly.reports.length, 0);
  assert.equal(hqEarly.units.length, 0);
  const hqLater = intelligenceQuery(state, {
    side: "red",
    seat: "red:hq",
    atHour: 2,
  });
  assert.equal(hqLater.reports.length, 1);
  assert.equal(hqLater.units.length, 1);
  assert.equal(hqLater.units[0]?.lastObservedHour, 0);

  const blue = intelligenceQuery(state, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 10,
  });
  assert.equal(blue.reports.length, 0);
  assert.equal(blue.units.length, 0);
  const serialized = JSON.stringify({ fulda, hqLater, blue });
  assert.equal(serialized.includes("PRIVATE_LINK_TRUTH"), false);
  assert.equal(serialized.includes("blue-11acr"), false);
  assert.equal(serialized.includes("blue-3ad"), false);
  assert.equal(JSON.stringify(state.intelligence?.links).includes("PRIVATE_LINK_TRUTH"), true);
});

test("失联后保留最后已知位置，按已知机动能力更新可能活动区，缺少依据标注未知", () => {
  const state = scenarioState();
  const known = addReport(state, {
    side: "blue",
    reportId: "blue-rpt-known",
    intelUnitId: "blue-intel-known",
    observedAtHour: 0,
    description: "红方推进单位",
    estimatedPosition: { lon: 9.9, lat: 50.58, errorRadiusKm: 2 },
    seenAttributes: ["tank"],
    knownMobilityKmPerHour: 10,
    recipients: [{ seat: "blue:fulda", availableAtHour: 0 }],
  }).state;
  const early = intelligenceQuery(known, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 1,
  });
  const unitEarly = early.units[0]!;
  assert.equal(unitEarly.stale, true);
  assert.equal(unitEarly.possibleActivityArea?.kind, "circle");
  assert.equal(
    unitEarly.possibleActivityArea?.kind === "circle"
      ? Math.round(unitEarly.possibleActivityArea.radiusKm)
      : -1,
    12,
  );
  const later = intelligenceQuery(known, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 2,
  });
  const unitLater = later.units[0]!;
  assert.equal(unitLater.estimatedPosition?.lon, 9.9);
  assert.equal(unitLater.estimatedPosition?.lat, 50.58);
  assert.equal(
    unitLater.possibleActivityArea?.kind === "circle"
      ? Math.round(unitLater.possibleActivityArea.radiusKm)
      : -1,
    22,
  );
  // 真实目标位置改变不影响本方认知。
  const changed = structuredClone(known);
  changed.units["red-2nd-mech"]!.location = { lon: 12, lat: 51 };
  const changedQuery = intelligenceQuery(changed, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 2,
  });
  assert.deepEqual(changedQuery.units[0], unitLater);

  const unknownState = addReport(state, {
    side: "blue",
    reportId: "blue-rpt-unknown",
    intelUnitId: "blue-intel-unknown",
    observedAtHour: 0,
    description: "缺乏机动依据的单位",
    estimatedPosition: { lon: 9.7, lat: 50.4, errorRadiusKm: 1 },
    recipients: [{ seat: "blue:fulda", availableAtHour: 0 }],
  }).state;
  const unknown = intelligenceQuery(unknownState, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 3,
  }).units[0]!;
  assert.equal(unknown.activityAreaUnknown, true);
  assert.equal(unknown.estimatedPosition?.lon, 9.7);
  const snapshotUpdated = updatePossibleActivityArea(
    snapshot({ knownMobilityKmPerHour: 5 }),
    2,
    { terrainFactor: 0.5 },
  );
  assert.equal(
    snapshotUpdated.possibleActivityArea?.kind === "circle"
      ? snapshotUpdated.possibleActivityArea.radiusKm
      : -1,
    7,
  );
});

test("误报更正保持历史版本且重复应用只写入一次", () => {
  const initial = addReport(scenarioState(), {
    side: "red",
    reportId: "red-rpt-false",
    intelUnitId: "red-intel-false",
    observedAtHour: 0,
    description: "疑似蓝方装甲营",
    estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 2 },
    recipients: [{ seat: "red:fulda", availableAtHour: 0 }],
    linkKind: "false-report",
    targetUnitIds: [],
  }).state;
  const correctionInput = {
    reportId: "red-rpt-false",
    side: "red" as const,
    correctedAtHour: 2,
    correctionKind: "false-report" as const,
    reason: "确认误判为友军车辆",
    description: "经核实原报告为误报",
  };
  const first = correctReport(initial, correctionInput);
  const second = correctReport(first.state, correctionInput);
  assert.equal(second.report.id, first.report.id);
  assert.equal(second.state.intelligence?.reports.length, 2);
  assert.equal(first.report.version, 2);
  assert.equal(first.report.status, "false");
  const before = intelligenceQuery(initial, {
    side: "red",
    seat: "red:fulda",
    atHour: 1,
  });
  assert.equal(before.reports[0]?.status, "active");
  assert.equal(before.reports[0]?.id, "red-rpt-false@v1");
  const after = intelligenceQuery(second.state, {
    side: "red",
    seat: "red:fulda",
    atHour: 2,
  });
  assert.equal(after.reports.length, 1);
  assert.equal(after.reports[0]?.id, "red-rpt-false@v2");
  assert.equal(after.reports[0]?.status, "false");
  assert.equal(after.units[0]?.status, "false-report");
  const historical = intelligenceQuery(second.state, {
    side: "red",
    seat: "red:fulda",
    atHour: 1,
  });
  assert.equal(historical.reports[0]?.id, "red-rpt-false@v1");
  assert.equal(historical.reports[0]?.status, "active");
  const old = second.state.intelligence?.reports.find((report) => report.id === "red-rpt-false@v1");
  assert.equal(old?.status, "corrected");
  assert.equal(old?.supersededBy, "red-rpt-false@v2");

  const withArea = correctReport(second.state, {
    operationId: "fix-area",
    reportId: "red-rpt-false",
    side: "red",
    correctedAtHour: 3,
    correctionKind: "update",
    possibleActivityArea: {
      kind: "circle",
      center: { lon: 9.7, lat: 50.5 },
      radiusKm: 4,
    },
  });
  assert.equal(withArea.report.possibleActivityArea?.kind, "circle");
  assert.equal(withArea.state.intelligence?.units["red:red-intel-false"]?.current.possibleActivityArea?.kind, "circle");
});

