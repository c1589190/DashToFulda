import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario, materializeScenarioOrders } from "../src/scenario/index.js";
import { freezeOrders } from "../src/orders/index.js";
import { runR1AirPhase } from "../src/simulation/air-phase.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import type { RefereeInput } from "../src/simulation/types.js";
import { digestOf } from "../src/storage/digest.js";
import { R1DraftStore } from "../src/simulation/r1-draft-store.js";
import { makeTempDir } from "./helpers.js";

const RULES = {
  version: "R1",
  air: { baseRate: { red: 0.5, blue: 0.5 } },
};

function baseScenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

function freezeFor(scenario: ReturnType<typeof baseScenario>, state = scenario.openingState) {
  const materialized = materializeScenarioOrders(scenario.rounds[0]!);
  return freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
}

function cardState(overrides: Record<string, unknown> = {}) {
  return { ...structuredClone(overrides) };
}

function baseAir(cards: unknown[], capCommitments: unknown[], shares: unknown[] = [], extra: Record<string, unknown> = {}) {
  return {
    cards,
    capCommitments,
    shares,
    ...extra,
  } as never;
}

function airReferee(air: unknown, extra: Record<string, unknown> = {}): RefereeInput {
  return {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: air as RefereeInput["air"],
    ground: { movements: [], engagements: [] },
    strikes: [],
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    r1: { rulings: [], events: [] },
    ...extra,
  } as RefereeInput;
}

function standardCards() {
  return [
    { cardId: "red-card", side: "red", baseId: "red-werra-ab", maxSorties: 40, strengthPercent: 100, baseRate: 0.5, weatherMultiplier: 1 },
    { cardId: "blue-card", side: "blue", baseId: "blue-fulda-ab", maxSorties: 40, strengthPercent: 100, baseRate: 0.5, weatherMultiplier: 1 },
  ];
}

function runAir(state = baseScenario().openingState, air: unknown, extra: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  return runR1AirPhase(
    { ...airReferee(air, extra), rulesDigest: digestOf(RULES) },
    state,
    { startHour: 0, endHour: 4 },
    {
      dice: { fulda: [3, 4], northag: [3, 4] },
      ...options,
    },
  );
}

test("A1 五档端点、骰子修正与蓝方倒数，旧三态投影", () => {
  for (const [redCap, expected] of [
    [3, "disadvantage"],
    [4, "contested"],
    [13, "advantage"],
    [12, "absolute"],
  ] as const) {
    const blueCap = redCap === 3 ? 6 : redCap === 4 ? 5 : redCap === 13 ? 10 : 6;
    const outcome = runAir(baseScenario().openingState, baseAir(standardCards(), [
      { cardId: "red-card", theater: "fulda", sorties: redCap },
      { cardId: "blue-card", theater: "fulda", sorties: blueCap },
      { cardId: "red-card", theater: "northag", sorties: 6 },
      { cardId: "blue-card", theater: "northag", sorties: 6 },
    ]));
    assert.equal(outcome.superiorityTiers!.red.fulda, expected);
    assert.equal(outcome.supportCoefficients!.red.fulda, {
      absolute: 1.3,
      advantage: 1.15,
      contested: 1,
      disadvantage: 0.7,
      lost: 0.3,
    }[expected]);
  }
  const symmetric = runAir(baseScenario().openingState, baseAir(standardCards(), [
    { cardId: "red-card", theater: "fulda", sorties: 6 },
    { cardId: "blue-card", theater: "fulda", sorties: 6 },
    { cardId: "red-card", theater: "northag", sorties: 6 },
    { cardId: "blue-card", theater: "northag", sorties: 6 },
  ]));
  assert.equal(symmetric.superiorityTiers!.red.fulda, "contested");
  assert.equal(symmetric.superiorityTiers!.blue.fulda, "contested");
  assert.equal(symmetric.superiority.fulda, "contested");

  const zeroOneSide = runAir(baseScenario().openingState, baseAir(standardCards(), [
    { cardId: "red-card", theater: "fulda", sorties: 6 },
    { cardId: "blue-card", theater: "fulda", sorties: 0 },
    { cardId: "red-card", theater: "northag", sorties: 6 },
    { cardId: "blue-card", theater: "northag", sorties: 0 },
  ]));
  assert.equal(zeroOneSide.superiorityTiers!.red.fulda, "absolute");
  assert.equal(zeroOneSide.superiorityTiers!.blue.fulda, "lost");
  assert.equal(zeroOneSide.superiority.fulda, "red");
});

test("A1 双方零 CAP 沿用期初、首轮缺空情需裁定、前置侦察不触发空战", () => {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  const withShare = baseAir(standardCards(), [
    { cardId: "red-card", theater: "fulda", sorties: 0 },
    { cardId: "blue-card", theater: "fulda", sorties: 0 },
    { cardId: "red-card", theater: "northag", sorties: 0 },
    { cardId: "blue-card", theater: "northag", sorties: 0 },
  ], [
    { shareId: "task-blue", side: "blue", theater: "fulda", mission: "close-support", sorties: 2, baseId: "blue-fulda-ab", cardId: "blue-card" },
  ]);
  assert.throws(
    () => runAir(state, withShare),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("initialSituation")),
  );
  const withInitial = runAir(state, withShare, {
    rules: {
      ...RULES,
      initialSuperiority: { fulda: "contested", northag: "contested" },
      initialSupportCoefficients: { red: { fulda: 1, northag: 1 }, blue: { fulda: 1, northag: 1 } },
    },
  });
  assert.equal(withInitial.supportCoefficients!.blue.fulda, 1);
  assert.equal(withInitial.airSituation!.theaters.fulda.noCap, true);

  const idle = runAir(state, baseAir([], [], []), {
    rules: {
      ...RULES,
      initialSuperiority: { fulda: "contested", northag: "contested" },
      initialSupportCoefficients: { red: { fulda: 1, northag: 1 }, blue: { fulda: 1, northag: 1 } },
    },
  });
  assert.equal(idle.supportCoefficients!.blue.fulda, 0.7);
  const state2 = structuredClone(state);
  state2.r1 = { schemaVersion: 1, airSituation: idle.airSituation! };
  const idle2 = runAir(state2, baseAir([], [], []));
  assert.equal(idle2.supportCoefficients!.blue.fulda, 0.7 * 0.7);
  assert.equal(idle2.supportCoefficients!.red.northag, 0.7 * 0.7);
  assert.equal(idle2.superiorityDice, undefined);
});

test("A2 混合机场组容量、侦察保留、一次折算与跨区超额", () => {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  state.airbases["blue-fulda-ab"]!.mainBases = [
    { baseId: "blue-fulda-ab", weight: 1 },
    { baseId: "blue-northag-ab", weight: 1 },
  ];
  state.airbases["blue-northag-ab"]!.status = "damaged";
  const initial = {
    rules: {
      ...RULES,
      initialSuperiority: { fulda: "contested", northag: "contested" },
      initialSupportCoefficients: {
        red: { fulda: 1, northag: 1 },
        blue: { fulda: 1, northag: 1 },
      },
    },
  };
  const cards = [
    {
      cardId: "blue-card",
      side: "blue",
      baseId: "blue-fulda-ab",
      maxSorties: 40,
      strengthPercent: 100,
      baseRate: 0.5,
      weatherMultiplier: 1,
    },
    {
      cardId: "red-card",
      side: "red",
      baseId: "red-werra-ab",
      maxSorties: 40,
      strengthPercent: 100,
      baseRate: 0.5,
      weatherMultiplier: 1,
    },
  ];
  const shares = [
    { shareId: "s-blue", side: "blue", theater: "fulda", mission: "independent-strike", sorties: 9, baseId: "blue-fulda-ab", cardId: "blue-card" },
    { shareId: "s-red", side: "red", theater: "fulda", mission: "independent-strike", sorties: 1, baseId: "red-werra-ab", cardId: "red-card" },
  ];
  const outcome = runR1AirPhase(
    {
      ...airReferee(baseAir(cards, [], shares), initial),
    },
    state,
    { startHour: 0, endHour: 4 },
    { reconConsumedEffectiveSorties: { red: 0, blue: 2 }, dice: { fulda: [3, 4], northag: [3, 4] } },
  );
  assert.equal(outcome.openingCoefficients["blue-fulda-ab"], 0.55);
  assert.equal(outcome.cards!.find((item) => item.cardId === "blue-card")!.capacity, 11);
  assert.equal(outcome.cards!.find((item) => item.cardId === "blue-card")!.reconConsumed, 2);
  assert.equal(outcome.cards!.find((item) => item.cardId === "blue-card")!.remainingCapacity, 9);
  assert.equal(outcome.openingAvailableSorties!.blue, 11);
  assert.equal(outcome.reconConsumedSorties!.blue, 2);
  assert.equal(outcome.availableSorties.blue, 9);
  assert.equal(outcome.shares.find((item) => item.shareId === "s-blue")!.effectiveSorties, 9);
  assert.equal(outcome.balance.blue, 0);
  assert.throws(
    () =>
      runR1AirPhase(
        airReferee(baseAir(cards, [], [
          { shareId: "s-blue-a", side: "blue", theater: "fulda", mission: "independent-strike", sorties: 5, baseId: "blue-fulda-ab", cardId: "blue-card" },
          { shareId: "s-blue-b", side: "blue", theater: "northag", mission: "independent-strike", sorties: 5, baseId: "blue-fulda-ab", cardId: "blue-card" },
          { shareId: "s-red", side: "red", theater: "fulda", mission: "independent-strike", sorties: 1, baseId: "red-werra-ab", cardId: "red-card" },
        ]), initial),
        state,
        { startHour: 0, endHour: 4 },
        { reconConsumedEffectiveSorties: { red: 0, blue: 2 }, dice: { fulda: [3, 4], northag: [3, 4] } },
      ),
    (error: unknown) => error instanceof TrialError && error.code === "SORTIE_CAPACITY_EXCEEDED",
  );
});

test("A2 分配账记录未分配与释放，接入 R1 试算并保存跨轮态势", () => {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  const frozen = freezeFor(scenario, state);
  const air = baseAir(standardCards(), [
    { cardId: "red-card", theater: "fulda", sorties: 6 },
    { cardId: "blue-card", theater: "fulda", sorties: 6 },
  ], [
    { shareId: "S1", side: "blue", theater: "fulda", mission: "close-support", sorties: 5, baseId: "blue-fulda-ab", cardId: "blue-card" },
    { shareId: "S2", side: "blue", theater: "fulda", mission: "independent-strike", sorties: 4, baseId: "blue-fulda-ab", cardId: "blue-card" },
  ]);
  const referee = airReferee(air, {
    rules: {
      ...RULES,
      initialSuperiority: { fulda: "contested", northag: "contested" },
      initialSupportCoefficients: {
        red: { fulda: 1, northag: 1 },
        blue: { fulda: 1, northag: 1 },
      },
    },
  });
  const threshold = (outcome: ReturnType<typeof runAir>) => ({
    redCap: outcome.shares.filter((s) => s.side === "red" && s.mission === "cap"),
    blueCap: outcome.shares.filter((s) => s.side === "blue" && s.mission === "cap"),
  });
  void threshold;
  const draftDir = makeTempDir("r1-air-draft");
  const result = runTrial(state, frozen, referee, {
    trialId: "trial-air",
    draftStore: new R1DraftStore(draftDir),
    reconConstraints: {
      decisionEffectiveHour: 0.25,
      reconOccupancy: [],
      reconConsumedEffectiveSorties: { red: 0, blue: 2 },
      reconShareIds: [],
    },
  });
  const outcome = result.phases[0].outcome as ReturnType<typeof runAir>;
  assert.equal(outcome.availableSorties.blue, 18);
  assert.equal(outcome.balance.blue, 3);
  assert.equal(outcome.allocatedEffectiveSorties.blue, 15);
  assert.equal(outcome.shares.find((s) => s.shareId === "S1")!.effectiveSorties, 5);
  assert.equal(outcome.shares.find((s) => s.shareId === "S2")!.effectiveSorties, 4);
  assert.equal(result.candidateState.r1?.airSituation?.theaters.fulda.redTier, "contested");
  assert.equal(result.r1?.dice.length, 1);

  const state2 = result.candidateState;
  const materialized = materializeScenarioOrders(scenario.rounds[0]!);
  const frozen2 = freezeOrders({
    campaignId: state2.campaignId,
    turn: state2.hour,
    candidates: materialized.candidates.map((candidate) => ({ ...candidate, turn: state2.hour })),
    confirmations: materialized.confirmations,
    tree: state2.formations,
    assignments: state2.commandAssignments,
  });
  const idleRef = airReferee(baseAir([], [], []), {
    turn: state2.hour,
    targetTurn: state2.hour + 4,
  });
  const idleResult = runTrial(state2, frozen2, idleRef, { trialId: "trial-air-idle" });
  const idleOutcome = idleResult.phases[0].outcome as ReturnType<typeof runAir>;
  assert.equal(idleOutcome.supportCoefficients!.blue.fulda, 0.7);
  assert.equal(idleResult.candidateState.r1?.airSituation?.theaters.fulda.idleRounds, 1);
});
