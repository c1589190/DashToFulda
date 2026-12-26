import assert from "node:assert/strict";
import test from "node:test";
import type { IntelligenceReport } from "../src/intelligence/types.js";
import type { FrozenSeatDecision } from "../src/orders/types.js";
import { readR2MovementOptions } from "../src/simulation/r2-movement-orders.js";
import { chooseR2Route, type R2RouteLane } from "../src/simulation/r2-route.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

const seat = "blue:fulda";
const options = { authorization: "avoid", seat, decisionSecond: 3600, from: "entry", to: "goal" } as const;
const lanes: R2RouteLane[] = [
  { id: "short", from: "entry", to: "goal", durationSeconds: 600, passable: true, exposurePoint: { lon: 1, lat: 1 } },
  { id: "outer-1", from: "entry", to: "corner", durationSeconds: 350, passable: true, exposurePoint: { lon: 2, lat: 1 } },
  { id: "outer-2", from: "corner", to: "goal", durationSeconds: 350, passable: true, exposurePoint: { lon: 3, lat: 1 } },
];
const policy = { knownThreatSeconds: { avoid: 300, "self-defense": 200, screen: 100, active: 0 } };
function report(overrides: Partial<IntelligenceReport> = {}): IntelligenceReport {
  return { id: "visible.1", reportId: "visible", version: 1, side: "blue", source: { type: "recon" },
    observedAtHour: 0, availableAtHour: 0, confidence: "high", identification: "presence", status: "active",
    estimatedPosition: { lon: 1, lat: 1, errorRadiusKm: 1 }, recipients: [{ seat, availableAtHour: 0, deliveredAtHour: 1 }], ...overrides };
}

test("旧冻结事项缺省自卫；四类授权与路线只读原所属事项", () => {
  const base: FrozenSeatDecision = { seat, candidateId: "frozen", kind: "command", units: ["a", "b"],
    confirmedBy: { id: "sample", role: "dm", seat }, actions: [{ actionId: "move", type: "move", targetUnit: "a" }] };
  assert.deepEqual(readR2MovementOptions(base, "move", "a"), { engagementAuthorization: "self-defense" });
  for (const authorization of ["avoid", "self-defense", "screen", "active"]) {
    base.actions![0]!.parameters = { engagementAuthorization: authorization, routeLaneIds: ["short"] };
    assert.deepEqual(readR2MovementOptions(base, "move", "a"), { engagementAuthorization: authorization, routeLaneIds: ["short"] });
  }
  assert.throws(() => readR2MovementOptions(base, "move", "b"), { code: "NEEDS_RULING" });
  assert.throws(() => readR2MovementOptions({ ...base, kind: "hold" }, "move", "a"), { code: "NEEDS_RULING" });
  base.actions![0]!.parameters = { engagementAuthorization: "unlimited" };
  assert.throws(() => readR2MovementOptions(base, "move", "a"), { code: "NEEDS_RULING" });
});

test("仅当时送达本席的报告影响选路，优先指定路线且不可通行不自动绕行", () => {
  const state = buildTimelineRounds().openingState;
  state.intelligence = { schemaVersion: 1, units: {}, links: [], idLinks: [], operations: {}, reports: [] };
  const pick = (reports: IntelligenceReport[], override: Partial<Parameters<typeof chooseR2Route>[0]> = {}) => {
    state.intelligence!.reports = reports;
    return chooseR2Route({ state, ...options, lanes, policy, ...override });
  };
  const direct = pick([]);
  assert.deepEqual(direct, { source: "selected", routeLaneIds: ["short"], durationSeconds: 600 });
  assert.deepEqual(pick([report({ observedAtHour: 2 })]), direct);
  assert.deepEqual(pick([report({ recipients: [{ seat, availableAtHour: 0, deliveredAtHour: 2 }] })]), direct);
  assert.deepEqual(pick([report({ recipients: [{ seat, availableAtHour: 0, deliveredAtHour: null }] })]), direct);
  assert.deepEqual(pick([report({ recipients: [{ seat: "blue:northag", availableAtHour: 0 }] })]), direct);
  assert.deepEqual(pick([report({ validUntilHour: 0.5 })]), direct);
  assert.deepEqual(pick([report({ status: "false" })]), direct);
  assert.deepEqual(pick([report()]), { source: "selected", routeLaneIds: ["outer-1", "outer-2"], durationSeconds: 700 });
  assert.deepEqual(pick([report()], { routeLaneIds: ["short"] }), { ...direct, source: "specified" });
  assert.throws(() => pick([], { routeLaneIds: ["outer-2"] }), { code: "NEEDS_RULING" });
  assert.throws(() => pick([], { routeLaneIds: ["short"], lanes: [{ ...lanes[0]!, passable: false }, ...lanes.slice(1)] }), { code: "NEEDS_RULING" });
  assert.deepEqual(pick([], { lanes: [...lanes, { ...lanes[0]!, id: "also-short" }].reverse() }).routeLaneIds, ["also-short"]);
});
