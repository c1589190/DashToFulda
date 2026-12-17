import test from "node:test";
import assert from "node:assert/strict";
import {
  assessGroundContact,
  createIntelUnit,
  intelligenceQuery,
  mergeIntelUnits,
  setIntelUnitLinks,
  splitIntelUnit,
} from "../src/intelligence/index.js";
import type { IntelUnitSnapshot } from "../src/intelligence/index.js";
import { scenarioState, snapshot } from "./intelligence-helpers.js";

test("情报单位支持零/一/多目标、合并、拆分与历史编号关联", () => {
  const base = scenarioState();
  let state = createIntelUnit(base, {
    id: "red-a",
    side: "red",
    snapshot: snapshot({ description: "A 部" }),
  });
  state = createIntelUnit(state, {
    id: "red-b",
    side: "red",
    snapshot: snapshot({ description: "B 部" }),
  });
  state = setIntelUnitLinks(state, {
    side: "red",
    intelUnitId: "red-a",
    targetUnitIds: [],
    kind: "duplicate",
  });
  assert.throws(() =>
    setIntelUnitLinks(state, {
      side: "red",
      intelUnitId: "red-a",
      targetUnitIds: ["no-such-target"],
      kind: "true",
    }),
  );
  const merged = mergeIntelUnits(state, {
    operationId: "merge-a-b",
    side: "red",
    targetIntelUnitId: "red-a",
    sourceIntelUnitIds: ["red-b"],
    atHour: 1,
  });
  const mergedAgain = mergeIntelUnits(merged, {
    operationId: "merge-a-b",
    side: "red",
    targetIntelUnitId: "red-a",
    sourceIntelUnitIds: ["red-b"],
    atHour: 1,
  });
  assert.equal(mergedAgain.intelligence?.idLinks.length, merged.intelligence?.idLinks.length);
  assert.equal(merged.intelligence?.units["red:red-b"]?.status, "merged");
  assert.equal(merged.intelligence?.units["red:red-b"]?.mergedInto, "red-a");
  assert.equal(merged.intelligence?.idLinks.some((link) => link.relation === "merged"), true);
  const split = splitIntelUnit(merged, {
    operationId: "split-a-c",
    side: "red",
    sourceIntelUnitId: "red-a",
    newIntelUnitId: "red-c",
    atHour: 2,
    snapshot: { description: "拆分出的 C 部" },
  });
  assert.equal(split.intelligence?.units["red:red-c"]?.splitFrom?.[0], "red-a");
  assert.equal(split.intelligence?.idLinks.some((link) => link.relation === "split"), true);
  const beforeMerge = intelligenceQuery(state, {
    side: "red",
    seat: "red:fulda",
    atHour: 0,
  });
  assert.equal(beforeMerge.units.find((unit) => unit.id === "red-b")?.status, "active");
  const afterMerge = intelligenceQuery(split, {
    side: "red",
    seat: "red:fulda",
    atHour: 2,
  });
  const mergedSource = afterMerge.units.find((unit) => unit.id === "red-b");
  assert.equal(mergedSource?.status, "merged");
  assert.equal(mergedSource?.mergedInto, "red-a");
  assert.equal(afterMerge.units.some((unit) => unit.id === "red-c"), true);
});

test("地面接敌旧距离/走廊条件不自动授予识别", () => {
  const point = { lon: 9.7, lat: 50.5 };
  const exact30 = assessGroundContact(point, point, {
    distanceKm: 30,
    sameCorridor: false,
  });
  assert.equal(exact30.contact, false);
  assert.equal(exact30.conditions.withinDistance, false);
  assert.equal(exact30.grantsIdentification, false);
  assert.equal(exact30.identificationLevel, null);
  const sameCorridor = assessGroundContact(point, point, {
    distanceKm: 30,
    sameCorridor: true,
  });
  assert.equal(sameCorridor.contact, true);
  assert.equal(sameCorridor.conditions.sameCorridor, true);
  assert.equal(sameCorridor.grantsIdentification, false);
  const justUnder = assessGroundContact(point, point, {
    distanceKm: 29.999,
    sameCorridor: false,
  });
  assert.equal(justUnder.contact, true);
  assert.equal(justUnder.grantsIdentification, false);
  const inferred = assessGroundContact(
    { location: point, corridor: "fulda-north" },
    { location: { lon: 10.2, lat: 50.9 }, corridor: "fulda-north" },
  );
  assert.equal(inferred.contact, true);
  assert.equal(inferred.grantsIdentification, false);
});
