import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario } from "../src/scenario/index.js";
import { addReport } from "../src/intelligence/index.js";
import { settleMorale } from "../src/simulation/r1-morale.js";
import { applyMoraleStep, moraleAllowsOperation } from "../src/simulation/r1-morale.js";
import { settleSupply, marchSpeedFactorBySide } from "../src/simulation/r1-supply.js";
import { settleObjectives } from "../src/simulation/r1-settlement.js";
import { projectR1ForSeat } from "../src/review/r1-projection.js";
import { TrialError } from "../src/simulation/errors.js";
import { ensureR1UnitProfiles, updateR1CombatPower } from "../src/simulation/r1-units.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { R1AirSituation, R1Rules } from "../src/simulation/r1-types.js";

const RULES: R1Rules = {
  version: "R1",
  supply: {
    soviet: { ammoPerDay: 0.5, fuelPerDay: 0.3, radiusKm: [100, 150] },
    us: { ammoPerDay: 1, fuelPerDay: 0.5, radiusKm: 200 },
    superiorityRadiusFactor: 0.7,
    superioritySpeedFactor: 0.85,
    cutoffHours: { red: [48, 96], blue: [72, 120] },
    cutoffPenalties: { red: [0.2, 0.5], blue: [0.15, 0.4] },
  },
};

function baseState() {
  const state = structuredClone(loadScenario(resolve(process.cwd(), "assets")).openingState);
  const unit = state.units["red-1st-armor"]!;
  unit.personnel = 30;
  unit.equipment = { tank: 10 };
  unit.losses = { personnel: 0, equipment: {} };
  unit.baseCombatPower = 100;
  unit.initialCombatPower = 100;
  unit.morale = "high";
  unit.equipmentWeights = { tank: 3 };
  const node = state.formations.nodes.find((item) => item.id === "red-1st-armor")!;
  node.direct = {
    personnel: { status: "known", value: 30 },
    equipment: { tank: { status: "known", value: 10 } },
  };
  return state;
}

test("S1 士气阈值严格大于、封顶忽略普通变化并与临时修正分离", () => {
  const cases = [
    [0.15, "high", "very-high"],
    [0.3, "high", "medium"],
    [0.5, "high", "low"],
    [0.51, "high", "collapse"],
  ] as const;
  for (const [rate, previous, expected] of cases) {
    const result = applyMoraleStep(previous, rate, 1, RULES);
    assert.equal(result.morale, expected);
  }
  const alreadyLower = applyMoraleStep("very-low", 0.2, 1, RULES);
  assert.equal(alreadyLower.morale, "very-low");
  assert.equal(alreadyLower.thresholdApplied, true);
  assert.equal(alreadyLower.ignoredDelta, true);
  assert.equal(applyMoraleStep("very-high", 0, 1, RULES).morale, "very-high");
  assert.equal(moraleAllowsOperation("very-low", "attack"), false);
  assert.equal(moraleAllowsOperation("very-low", "defend"), true);
  assert.equal(moraleAllowsOperation("collapse", "attack"), false);

  const state = baseState();
  ensureR1UnitProfiles(state, RULES);
  const unit = state.units["red-1st-armor"]!;
  unit.losses.personnel = 6;
  unit.losses.equipment.tank = 2;
  const power = updateR1CombatPower(state, "red-1st-armor", RULES);
  assert.equal(power.baseCombatPower, 80);
  const ref = {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: { shares: [] },
    ground: { movements: [], engagements: [] },
    strikes: [],
    r1: { moraleChanges: { "red-1st-armor": 1 } },
  } as RefereeInput;
  const changes = settleMorale(state, ref, RULES);
  assert.equal(changes[0]?.morale, "medium");
  assert.equal(state.r1?.units?.["red-1st-armor"]?.baseCombatPower, 80);
  assert.ok(Math.abs((state.r1?.units?.["red-1st-armor"]?.currentCombatPower ?? 0) - 76) < 1e-9);
});

test("S 补给半径/日耗分摊/断供阈值与恢复，空军优势各计一次", () => {
  const state = baseState();
  ensureR1UnitProfiles(state, RULES);
  const air: R1AirSituation = {
    version: 1,
    updatedAtHour: 0,
    theaters: {
      fulda: {
        redTier: "lost",
        blueTier: "absolute",
        coefficients: { red: 0.3, blue: 1.3 },
        supportCoefficient: { red: 0.3, blue: 1.3 },
        idleRounds: 0,
      },
      northag: {
        redTier: "contested",
        blueTier: "contested",
        coefficients: { red: 1, blue: 1 },
        supportCoefficient: { red: 1, blue: 1 },
        idleRounds: 0,
      },
    },
  };
  assert.equal(marchSpeedFactorBySide(air, RULES).red, 0.85);
  assert.equal(marchSpeedFactorBySide(air, RULES).blue, 1);

  const ref = (supply: Record<string, unknown>): RefereeInput =>
    ({
      turn: 0,
      targetTurn: 4,
      synthetic: true,
      air: { shares: [] },
      ground: { movements: [], engagements: [] },
      strikes: [],
      r1: { supply },
    }) as RefereeInput;

  const accessible = settleSupply(
    state,
    ref({ "red-1st-armor": { roadKmToNode: 80, ammoDaysRemaining: 2, fuelDaysRemaining: 2 } }),
    RULES,
    { startHour: 0, endHour: 4 },
    air,
  );
  assert.equal(accessible[0]?.accessible, true);
  assert.equal(accessible[0]?.radiusFactor, 0.7);
  assert.equal(accessible[0]?.speedFactor, 0.85);
  assert.equal(accessible[0]?.effectiveRadiusKm, 105);
  assert.ok(Math.abs((accessible[0]?.ammoUsedDays as number) - 0.5 * (4 / 24)) < 1e-9);
  assert.ok(Math.abs((accessible[0]?.fuelUsedDays as number) - 0.3 * (4 / 24)) < 1e-9);
  assert.equal(accessible[0]?.cutOffHours, 0);

  const partial = structuredClone(state);
  partial.r1!.units!["red-1st-armor"]!.supply = {
    cutOffHours: 44,
    ammoDaysRemaining: 2,
    fuelDaysRemaining: 2,
  };
  const cut = settleSupply(
    partial,
    ref({ "red-1st-armor": { roadKmToNode: 120 } }),
    RULES,
    { startHour: 0, endHour: 4 },
    air,
  );
  assert.equal(cut[0]?.accessible, false);
  assert.equal(cut[0]?.cutOffHours, 48);
  assert.equal(cut[0]?.penalty, 0.2);
  assert.equal(partial.r1?.units?.["red-1st-armor"]?.temporaryModifiers?.supply, -0.2);
  const recovered = settleSupply(
    partial,
    ref({ "red-1st-armor": { roadKmToNode: 80 } }),
    RULES,
    { startHour: 4, endHour: 8 },
    air,
  );
  assert.equal(recovered[0]?.cutOffHours, 0);
  assert.equal(recovered[0]?.penalty, 0);

  assert.throws(
    () =>
      settleSupply(
        structuredClone(state),
        ref({ "red-1st-armor": {} }),
        RULES,
        { startHour: 0, endHour: 4 },
        air,
      ),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("roadKmToNode")),
  );
});

test("S 目标缺判据返回 NEEDS_RULING，分方投影不含私令/隐藏关联/私有备注", () => {
  const state = baseState();
  const ref = {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: { shares: [] },
    ground: { movements: [], engagements: [] },
    strikes: [],
    r1: { objectives: [{ objectiveId: "obj-1" }] },
  } as RefereeInput;
  assert.throws(
    () => settleObjectives(state, ref, RULES, { startHour: 0, endHour: 4 }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("criteria")),
  );

  let secretState = state;
  secretState = addReport(secretState, {
    side: "blue",
    reportId: "SECRET-RPT",
    intelUnitId: "intel-secret",
    observedAtHour: 0.1,
    availableAtHour: 0.1,
    description: "公开描述",
    privateNote: "PRIVATE_NOTE_SECRET",
    recipients: [{ seat: "blue:fulda", availableAtHour: 0.25 }],
    targetUnitIds: ["red-1st-armor"],
    linkKind: "true",
  }).state;
  const projection = projectR1ForSeat(secretState, "blue:fulda", 0.3, {
    receipts: [
      {
        actionId: "a1",
        candidateId: "c1",
        seat: "blue:fulda",
        side: "blue",
        status: "executed",
        eventIds: ["e1"],
      },
      {
        actionId: "a2",
        candidateId: "c2",
        seat: "red:fulda",
        side: "red",
        status: "executed",
        eventIds: ["e2"],
      },
    ],
  });
  const text = JSON.stringify(projection);
  assert.equal(text.includes("PRIVATE_NOTE_SECRET"), false);
  assert.equal(text.includes("PRIVATE_R1_SECRET"), false);
  assert.equal(text.includes("link:"), false);
  assert.equal(text.includes("a2"), false);
  assert.equal(projection.receipts.some((item) => item.actionId === "a1"), true);
  assert.equal(projection.reports.length, 0);
  assert.equal(projection.intelligence.reports.some((item) => item.reportId === "SECRET-RPT"), true);
});
