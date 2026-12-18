import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario } from "../src/scenario/index.js";
import { runR1GroundPhase } from "../src/simulation/ground-phase.js";
import { TrialError } from "../src/simulation/errors.js";
import { digestOf } from "../src/storage/digest.js";
import { haversineKm } from "../src/intelligence/contact.js";
import type { RefereeInput } from "../src/simulation/types.js";

const RULES = { version: "R1" };
const KM_PER_DEG = (6371 * Math.PI) / 180;

function baseScenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

function referee(turn: number, movements: unknown[], extra: Record<string, unknown> = {}): RefereeInput {
  return {
    turn,
    targetTurn: turn + 4,
    synthetic: true,
    air: { adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } }, shares: [] },
    ground: { movements, engagements: [] } as never,
    strikes: [],
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    r1: { rulings: [], events: [] },
    ...extra,
  } as RefereeInput;
}

function stateWithUnits() {
  const state = structuredClone(baseScenario().openingState);
  state.units["red-1st-armor"]!.location = { lon: 0, lat: 0 };
  state.units["red-2nd-mech"]!.location = { lon: 0, lat: 0 };
  state.units["blue-11acr"]!.location = { lon: 0, lat: 0 };
  return state;
}

test("B1 分段路线计时、超时截段、270 分钟施工跨轮续建与位置守恒", () => {
  const state = stateWithUnits();
  const start = { lon: 0, lat: 0 };
  const dest = { lon: 15 / KM_PER_DEG, lat: 0 };
  assert.equal(Math.abs(haversineKm(start, dest) - 15) < 1e-6, true);
  const movement = {
    unitId: "red-1st-armor",
    to: dest,
    route: [start, dest],
    startHour: 0.25,
    endHour: 4,
    terrain: "dryDirt",
    baseSpeedKmPerHour: 30,
    construction: { bridgeId: "bridge-b1", minutes: 270 },
  };
  const outcome = runR1GroundPhase(
    state,
    referee(0, [movement]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
  );
  const moved = outcome.movements[0] as typeof outcome.movements[number] & {
    status?: string;
    bridgeId?: string;
    remainingMinutes?: number;
    actualRoute?: Array<{ lon: number; lat: number }>;
  };
  assert.equal(moved.endHour, 4);
  assert.equal(moved.arrivalHour, 0.75);
  assert.equal(moved.status, "in-progress");
  assert.equal(moved.bridgeId, "bridge-b1");
  assert.equal(moved.remainingMinutes, 75);
  assert.equal(state.r1?.bridges?.["bridge-b1"]?.completedMinutes, 195);
  assert.equal(state.r1?.bridges?.["bridge-b1"]?.requiredMinutes, 270);
  assert.equal(state.r1?.ongoingTasks?.length, 1);
  assert.equal(state.r1?.ongoingTasks?.[0]?.remainingMinutes, 75);
  assert.equal(state.r1?.ongoingTasks?.[0]?.actualPosition?.lon, dest.lon);
  const taskId = state.r1?.ongoingTasks?.[0]?.taskId;
  assert.ok(taskId);
  assert.equal(state.r1?.ongoingTasks?.[0]?.settledThroughHour, 4);

  state.hour = 4;
  const outcome2 = runR1GroundPhase(
    state,
    referee(4, []),
    { startHour: 4, endHour: 8 },
    new Map(),
    {},
  );
  const continued = outcome2.movements.find((m) => m.unitId === "red-1st-armor") as typeof moved | undefined;
  assert.ok(continued);
  assert.equal(continued.endHour, 5.25);
  assert.equal(continued.status, "completed");
  assert.equal(state.r1?.bridges?.["bridge-b1"]?.completedMinutes, 270);
  assert.equal(state.r1?.ongoingTasks?.length ?? 0, 0);
  assert.equal(haversineKm(state.units["red-1st-armor"]!.location, dest) < 1e-6, true);
});

test("B1 地形速度范围、坡度减半、各类修正与展开拥堵", () => {
  const state = stateWithUnits();
  const start = { lon: 0, lat: 0 };
  const dest = { lon: 5 / KM_PER_DEG, lat: 0 };
  // 蓝方丘陵范围 12-18 km/h，选 12；坡度 >15% 减半为 6 km/h；夜战与雨泥各自相乘。
  const outcome = runR1GroundPhase(
    state,
    referee(0, [
      {
        unitId: "blue-11acr",
        to: dest,
        route: [start, dest],
        startHour: 0.25,
        endHour: 4,
        terrain: "hills",
        slopePercent: 20,
        baseSpeedKmPerHour: 12,
        modifiers: { night: true, rain: true, mud: true },
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
  );
  const moved = outcome.movements[0]!;
  const expectedHours = 0.25 + Math.ceil((3600 * 5) / (12 * 0.5 * 0.6 * 0.7)) / 3600;
  assert.ok(Math.abs(moved.endHour - expectedHours) < 1e-9);

  const deployState = stateWithUnits();
  const deployOutcome = runR1GroundPhase(
    deployState,
    referee(0, [
      {
        unitId: "blue-11acr",
        to: dest,
        route: [start, dest],
        startHour: 1.25,
        endHour: 4,
        terrain: "paved",
        baseSpeedKmPerHour: 40,
        deploy: { durationHours: 2, congestion: true },
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
  );
  const deployed = deployOutcome.movements[0]! as typeof deployOutcome.movements[number] & {
    deployment?: { hours?: number; completed?: boolean };
    status?: string;
  };
  assert.equal(deployed.deployment?.hours, 3);
  assert.equal(deployed.status, "in-progress");
  assert.equal(deployOutcome.movements[0]!.endHour, 4);
});

test("B1 渡河工期、强渡互斥与同桥后来者等待剩余工时", () => {
  const state = stateWithUnits();
  const start = { lon: 0, lat: 0 };
  const near = { lon: 5 / KM_PER_DEG, lat: 0 };
  const far = { lon: 5.2 / KM_PER_DEG, lat: 0 };
  const first = runR1GroundPhase(
    state,
    referee(0, [
      {
        unitId: "red-1st-armor",
        to: far,
        route: [start, near, far],
        startHour: 0,
        endHour: 4,
        terrain: "paved",
        baseSpeedKmPerHour: 40,
        steps: [
          { terrain: "paved", baseSpeedKmPerHour: 40 },
          {
            terrain: "paved",
            baseSpeedKmPerHour: 40,
            river: { bridgeId: "river-x", class: "medium" },
          },
        ],
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
  );
  const moved = first.movements[0]!;
  // 5km/40km/h=450s=0.125h 到达近岸，中河无桥默认架桥 60 分钟；4h 内足够。
  assert.equal(state.r1?.bridges?.["river-x"]?.completedMinutes, 60);
  assert.equal(state.units["red-1st-armor"]!.location.lon, far.lon);
  assert.ok(Math.abs(moved.endHour - (0.125 + 60 / 60 + (0.2 / 40))) < 0.01);

  const forcedState = stateWithUnits();
  runR1GroundPhase(
    forcedState,
    referee(0, [
      {
        unitId: "red-1st-armor",
        to: far,
        route: [start, near, far],
        startHour: 0,
        endHour: 4,
        steps: [
          { terrain: "paved", baseSpeedKmPerHour: 40 },
          { terrain: "paved", baseSpeedKmPerHour: 40, river: { bridgeId: "river-y", class: "medium", forcedCrossing: true, forceType: "mechanized" } },
        ],
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
  );
  assert.equal(forcedState.r1?.bridges?.["river-y"], undefined);
  const forced = forcedState.units["red-1st-armor"]!.location;
  assert.equal(forced.lon, far.lon);
  assert.throws(
    () =>
      runR1GroundPhase(
        stateWithUnits(),
        referee(0, [
          {
            unitId: "red-1st-armor",
            to: far,
            route: [start, near, far],
            startHour: 0,
            endHour: 4,
            steps: [
              { terrain: "paved", baseSpeedKmPerHour: 40 },
              {
                terrain: "paved",
                baseSpeedKmPerHour: 40,
                river: {
                  bridgeId: "river-z",
                  class: "medium",
                  forcedCrossing: true,
                  forceType: "mechanized",
                  roadBridge: true,
                },
              },
            ],
          },
        ]),
        { startHour: 0, endHour: 4 },
        new Map(),
        {},
      ),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_REFEREE_INPUT",
  );
});

test("B1a 途中最小距离接触、期末不保留候选、恰为 30 km 不触发", () => {
  const runContact = (offsetKm: number) => {
    const state = stateWithUnits();
    state.units["red-2nd-mech"]!.location = { lon: -30 / KM_PER_DEG, lat: 0 };
    state.units["blue-11acr"]!.location = { lon: 30 / KM_PER_DEG, lat: offsetKm / KM_PER_DEG };
    const outcome = runR1GroundPhase(
      state,
      referee(0, [
        {
          unitId: "red-2nd-mech",
          to: { lon: 30 / KM_PER_DEG, lat: 0 },
          route: [
            { lon: -30 / KM_PER_DEG, lat: 0 },
            { lon: 30 / KM_PER_DEG, lat: 0 },
          ],
          startHour: 0.25,
          endHour: 4,
          terrain: "paved",
          baseSpeedKmPerHour: 40,
          corridor: "corridor-red",
        },
        {
          unitId: "blue-11acr",
          to: { lon: -30 / KM_PER_DEG, lat: offsetKm / KM_PER_DEG },
          route: [
            { lon: 30 / KM_PER_DEG, lat: offsetKm / KM_PER_DEG },
            { lon: -30 / KM_PER_DEG, lat: offsetKm / KM_PER_DEG },
          ],
          startHour: 0.25,
          endHour: 4,
          terrain: "paved",
          baseSpeedKmPerHour: 40,
          corridor: "corridor-blue",
        },
      ]),
      { startHour: 0, endHour: 4 },
      new Map(),
      {},
    );
    return { state, outcome };
  };
  const near = runContact(20);
  const contacts = (near.outcome as unknown as {
    contactEvents?: Array<{
      red: string;
      blue: string;
      startHour: number;
      endHour: number;
      minDistanceKm: number;
      grantsIdentification: boolean;
    }>;
  }).contactEvents ?? [];
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0]!.red, "red-2nd-mech");
  assert.equal(contacts[0]!.blue, "blue-11acr");
  assert.ok(Math.abs(contacts[0]!.minDistanceKm - 20) < 0.2);
  assert.equal(contacts[0]!.grantsIdentification, false);
  assert.ok(contacts[0]!.startHour > 0.25 && contacts[0]!.startHour < 1.75);
  assert.ok(contacts[0]!.endHour > contacts[0]!.startHour && contacts[0]!.endHour < 1.75);
  const endCandidates = near.outcome.contactCandidates ?? [];
  assert.equal(endCandidates.some((c) => c.red === "red-2nd-mech" && c.blue === "blue-11acr"), false);

  const exact = runContact(30);
  const exactContacts = (exact.outcome as unknown as { contactEvents?: unknown[] }).contactEvents ?? [];
  assert.equal(exactContacts.length, 0);
});

test("B1 缺失路线依据返回 NEEDS_RULING，非法路线连续性被拒", () => {
  const state = stateWithUnits();
  const start = { lon: 0, lat: 0 };
  const dest = { lon: 10 / KM_PER_DEG, lat: 0 };
  assert.throws(
    () =>
      runR1GroundPhase(
        state,
        referee(0, [
          {
            unitId: "red-1st-armor",
            to: dest,
            route: [start, dest],
            startHour: 0.25,
            endHour: 4,
          },
        ]),
        { startHour: 0, endHour: 4 },
        new Map(),
        {},
      ),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("baseSpeed")),
  );
  assert.throws(
    () =>
      runR1GroundPhase(
        state,
        referee(0, [
          {
            unitId: "red-1st-armor",
            to: dest,
            route: [{ lon: 1, lat: 1 }, dest],
            startHour: 0.25,
            endHour: 4,
            terrain: "paved",
            baseSpeedKmPerHour: 40,
          },
        ]),
        { startHour: 0, endHour: 4 },
        new Map(),
        {},
      ),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_ROUTE",
  );
});
