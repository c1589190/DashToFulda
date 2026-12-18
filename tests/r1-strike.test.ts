import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario, materializeScenarioOrders } from "../src/scenario/index.js";
import { freezeOrders } from "../src/orders/index.js";
import { runR1StrikePhase } from "../src/simulation/strike-phase.js";
import { transitionFacilitiesR1 } from "../src/simulation/facilities.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import { digestOf } from "../src/storage/digest.js";
import type { RefereeInput, FrozenAirShare } from "../src/simulation/types.js";

const RULES = {
  version: "R1",
  air: { repairLightHours: 4, repairHeavyHours: 8 },
};

function baseScenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

function makeShare(
  id: string,
  side: "red" | "blue",
  mission: FrozenAirShare["mission"],
  sorties = 4,
  theater: "fulda" | "northag" = "fulda",
): FrozenAirShare {
  return {
    shareId: id,
    side,
    theater,
    mission,
    sorties,
    baseId: side === "blue" ? "blue-fulda-ab" : "red-werra-ab",
    coefficient: 1,
    effectiveSorties: sorties,
    consumed: false,
    consumedPhase: null,
    status: "reserved",
  };
}

function refereeWith(strikes: unknown[], extra: Record<string, unknown> = {}): RefereeInput {
  return {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: { adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } }, shares: [] },
    ground: { movements: [], engagements: [] },
    strikes: strikes as never,
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    r1: { rulings: [], events: [] },
    ...extra,
  } as RefereeInput;
}

test("C1 误用近援或对方份额被拒，恢复正确份额后可继续且不重复扣", () => {
  const state = structuredClone(baseScenario().openingState);
  const shares = new Map<string, FrozenAirShare>([
    ["S1", makeShare("S1", "blue", "close-support")],
    ["S2", makeShare("S2", "blue", "independent-strike")],
    ["OPP", makeShare("OPP", "red", "independent-strike")],
  ]);
  const baseStrike = {
    id: "C1",
    theater: "fulda",
    side: "blue",
    targetAirbaseId: "red-werra-ab",
    startHour: 1,
    endHour: 2,
    status: "completed",
    outcome: "hit",
    damage: { status: "damaged", severity: "light" },
  };
  assert.throws(
    () =>
      runR1StrikePhase(
        state,
        refereeWith([{ ...baseStrike, shareIds: ["S1"] }]),
        { startHour: 0, endHour: 4 },
        shares,
        {},
        {},
      ),
    (error: unknown) =>
      error instanceof TrialError &&
      (error.code === "SHARE_MISSION_MISMATCH" || error.code === "INVALID_STRIKE"),
  );
  assert.equal(shares.get("S1")?.consumed, false);
  assert.equal(shares.get("S2")?.consumed, false);
  assert.throws(
    () =>
      runR1StrikePhase(
        state,
        refereeWith([{ ...baseStrike, shareIds: ["OPP"] }]),
        { startHour: 0, endHour: 4 },
        shares,
        {},
        {},
      ),
    (error: unknown) =>
      error instanceof TrialError &&
      (error.code === "INVALID_STRIKE" || error.code === "SHARE_MISSION_MISMATCH"),
  );
  assert.equal(shares.get("OPP")?.consumed, false);
  const outcome = runR1StrikePhase(
    state,
    refereeWith([{ ...baseStrike, shareIds: ["S2"] }]),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    {},
  );
  assert.deepEqual(outcome.consumedShareIds, ["S2"]);
  assert.equal(shares.get("S2")?.consumed, true);
  assert.equal(shares.get("S2")?.consumedPhase, "3C");
  assert.equal(shares.get("S2")?.status, "executed");
  assert.equal(outcome.facilityDamages[0]?.airbaseId, "red-werra-ab");
  assert.equal(outcome.facilityDamages[0]?.repairHours, 4);
});

test("C2 未命中核销无损伤、合法取消释放且不产生拦截损失", () => {
  const state = structuredClone(baseScenario().openingState);
  const shares = new Map<string, FrozenAirShare>([
    ["S2", makeShare("S2", "blue", "independent-strike")],
    ["CANCEL", makeShare("CANCEL", "blue", "independent-strike")],
    ["OTHER", makeShare("OTHER", "blue", "independent-strike")],
  ]);
  const receipts = new Map<string, import("../src/simulation/r1-types.js").R1OrderReceipt>([
    ["a-cancel", { actionId: "a-cancel", candidateId: "c", status: "not-executed", eventIds: [] }],
    ["a-miss", { actionId: "a-miss", candidateId: "c", status: "not-executed", eventIds: [] }],
  ]);
  const miss = runR1StrikePhase(
    state,
    refereeWith([
      {
        id: "C-miss",
        actionId: "a-miss",
        theater: "fulda",
        side: "blue",
        shareIds: ["S2"],
        targetAirbaseId: "red-werra-ab",
        startHour: 1,
        endHour: 2,
        status: "completed",
        outcome: "missed",
      },
    ]),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    { receipts },
  );
  assert.equal(miss.facilityDamages.length, 0);
  assert.deepEqual(miss.consumedShareIds, ["S2"]);
  assert.equal(miss.strikes[0]?.status, "completed");
  assert.equal(miss.strikes[0]?.effectiveSorties, 4);
  assert.equal(receipts.get("a-miss")?.status, "executed");

  const cancel = runR1StrikePhase(
    state,
    refereeWith(
      [
        {
          id: "C-cancel",
          actionId: "a-cancel",
          theater: "fulda",
          side: "blue",
          shareIds: ["CANCEL"],
          targetAirbaseId: "red-werra-ab",
          startHour: 1,
          endHour: 2,
          status: "cancelled",
          cancelledBeforeStart: true,
          interceptionRefs: ["itc-cancel"],
        },
      ],
      {
        air: {
          adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } },
          shares: [],
          interceptions: [
            {
              interceptionId: "itc-cancel",
              side: "red",
              targetEventId: "C-cancel",
              losses: {
                aircraft: 2,
                facility: { airbaseId: "red-werra-ab", status: "damaged", severity: "light" },
              },
              basis: "取消任务不得产生虚构拦截损失",
            },
          ],
        },
      },
    ),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    { receipts },
  );
  assert.equal(shares.get("CANCEL")?.consumed, false);
  assert.equal(shares.get("CANCEL")?.status, "released");
  assert.deepEqual(cancel.releasedShareIds ?? [], ["CANCEL"]);
  assert.equal(cancel.consumedShareIds.length, 0);
  assert.equal(cancel.facilityDamages.length, 0);
  assert.equal(cancel.strikes[0]?.status, "cancelled");
  assert.equal(cancel.strikes[0]?.effectiveSorties, 0);
  assert.equal(receipts.get("a-cancel")?.status, "not-executed");
  assert.equal(receipts.get("a-cancel")?.reason, "cancelled");

  const other = runR1StrikePhase(
    state,
    refereeWith([
      {
        id: "C-other",
        theater: "fulda",
        side: "blue",
        shareIds: ["OTHER"],
        targetKind: "other",
        target: { kind: "other", id: "supply-dump", description: "补给点" },
        startHour: 1,
        endHour: 2,
        status: "completed",
        outcome: "observation",
      },
    ]),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    {},
  );
  assert.equal(other.strikes.length, 1);
  assert.equal(other.facilityDamages.length, 0);
  assert.deepEqual(other.consumedShareIds, ["OTHER"]);
});

test("C3 同轮两次损伤逐条保留并取最高工时，设施修复与旧伤推进", () => {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  const shares = new Map<string, FrozenAirShare>([
    ["H", makeShare("H", "blue", "independent-strike")],
    ["L", makeShare("L", "blue", "independent-strike")],
  ]);
  const strikes = [
    {
      id: "C-heavy",
      theater: "fulda",
      side: "blue",
      shareIds: ["H"],
      targetAirbaseId: "red-werra-ab",
      startHour: 1,
      endHour: 2,
      status: "completed",
      outcome: "hit",
      damage: { status: "damaged", severity: "heavy" },
    },
    {
      id: "C-light",
      theater: "fulda",
      side: "blue",
      shareIds: ["L"],
      targetAirbaseId: "red-werra-ab",
      startHour: 2.5,
      endHour: 3,
      status: "completed",
      outcome: "hit",
      damage: { status: "damaged", severity: "light" },
    },
  ];
  const forward = runR1StrikePhase(
    state,
    refereeWith(strikes),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    {},
  );
  assert.equal(forward.facilityDamages.length, 2);
  assert.deepEqual(
    forward.facilityDamages.map((item) => item.repairHours).sort((a, b) => a - b),
    [4, 8],
  );
  const transitioned = transitionFacilitiesR1(
    scenario.openingState.airbases,
    state.airbases,
    forward.facilityDamages,
    4,
    RULES as never,
  );
  assert.equal(transitioned["red-werra-ab"]?.status, "damaged");
  assert.equal(transitioned["red-werra-ab"]?.repairHoursRemaining, 8);

  const reversedState = structuredClone(scenario.openingState);
  const reversedShares = new Map<string, FrozenAirShare>([
    ["H", makeShare("H", "blue", "independent-strike")],
    ["L", makeShare("L", "blue", "independent-strike")],
  ]);
  const reversed = runR1StrikePhase(
    reversedState,
    refereeWith([...strikes].reverse()),
    { startHour: 0, endHour: 4 },
    reversedShares,
    {},
    {},
  );
  const reversedTransition = transitionFacilitiesR1(
    scenario.openingState.airbases,
    reversedState.airbases,
    reversed.facilityDamages,
    4,
    RULES as never,
  );
  assert.deepEqual(reversedTransition["red-werra-ab"], transitioned["red-werra-ab"]);

  const openingDamaged = structuredClone(scenario.openingState.airbases);
  openingDamaged["red-werra-ab"]!.status = "damaged";
  openingDamaged["red-werra-ab"]!.repairHoursRemaining = 4;
  const after4 = transitionFacilitiesR1(openingDamaged, openingDamaged, [], 4, RULES as never);
  assert.equal(after4["red-werra-ab"]?.status, "normal");
  assert.equal(after4["red-werra-ab"]?.repairHoursRemaining, 0);
  openingDamaged["red-werra-ab"]!.repairHoursRemaining = 6;
  const withNew = transitionFacilitiesR1(
    openingDamaged,
    openingDamaged,
    [
      {
        airbaseId: "red-werra-ab",
        status: "damaged",
        repairHours: 4,
        strikeId: "new-light",
      },
    ],
    4,
    RULES as never,
  );
  assert.equal(withNew["red-werra-ab"]?.status, "damaged");
  assert.equal(withNew["red-werra-ab"]?.repairHoursRemaining, 4);
  const destroyed = structuredClone(scenario.openingState.airbases);
  destroyed["red-werra-ab"]!.status = "destroyed";
  destroyed["red-werra-ab"]!.repairHoursRemaining = 0;
  const stillDestroyed = transitionFacilitiesR1(destroyed, destroyed, [], 4, RULES as never);
  assert.equal(stillDestroyed["red-werra-ab"]?.status, "destroyed");
});

test("C 拦截共享去重、航空与停场损失分账", () => {
  const state = structuredClone(baseScenario().openingState);
  const shares = new Map<string, FrozenAirShare>([
    ["A", makeShare("A", "red", "independent-strike")],
    ["B", makeShare("B", "red", "independent-strike")],
  ]);
  const interception = {
    interceptionId: "itc-shared",
    side: "blue",
    altitude: "medium-high",
    losses: {
      aircraft: 1,
      parkedAircraft: 2,
      facility: { airbaseId: "red-werra-ab", status: "damaged" as const, severity: "light" as const },
    },
    basis: "区域防空依据",
  };
  const outcome = runR1StrikePhase(
    state,
    refereeWith(
      [
        {
          id: "SA",
          theater: "fulda",
          side: "red",
          shareIds: ["A"],
          targetAirbaseId: "blue-fulda-ab",
          startHour: 1,
          endHour: 2,
          status: "completed",
          outcome: "hit",
          interceptionRefs: ["itc-shared"],
          damage: { status: "damaged", severity: "light" },
        },
        {
          id: "SB",
          theater: "fulda",
          side: "red",
          shareIds: ["B"],
          targetAirbaseId: "blue-northag-ab",
          startHour: 1.5,
          endHour: 2.5,
          status: "completed",
          outcome: "hit",
          interceptionRefs: ["itc-shared"],
          damage: { status: "damaged", severity: "light" },
        },
      ],
      {
        air: {
          adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } },
          shares: [],
          interceptions: [interception],
        },
      },
    ),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    {},
  );
  assert.equal(outcome.interceptions?.filter((item) => item.interceptionId === "itc-shared").length, 1);
  assert.equal(outcome.airLosses?.length, 1);
  assert.equal(outcome.airLosses?.[0]?.aircraft, 1);
  assert.equal(outcome.parkedLosses?.length, 1);
  assert.equal(outcome.parkedLosses?.[0]?.parkedAircraft, 2);
  assert.equal(outcome.facilityDamages.filter((item) => item.strikeId === "itc-shared").length, 1);
  assert.equal(outcome.facilityDamages.length, 3);
});

test("X1 较早 3C 损失影响较晚 3B 余额，旧余额被拒且顺序无关不重复扣", () => {
  const scenario = baseScenario();
  const makeState = () => {
    const state = structuredClone(scenario.openingState);
    for (const id of ["red-1st-armor", "blue-11acr"]) {
      const unit = state.units[id]!;
      unit.personnel = 30;
      unit.equipment = { tank: 10 };
      unit.losses = { personnel: 0, equipment: {} };
      unit.baseCombatPower = 100;
      unit.initialCombatPower = 100;
      unit.morale = "high";
      unit.equipmentWeights = { tank: 3 };
      const node = state.formations.nodes.find((item) => item.id === id)!;
      node.direct = {
        personnel: { status: "known", value: 30 },
        equipment: { tank: { status: "known", value: 10 } },
      };
    }
    state.units["red-1st-armor"]!.location = { lon: 9.9, lat: 50.6 };
    state.units["blue-11acr"]!.location = { lon: 9.9, lat: 50.6 };
    return state;
  };
  const frozenFor = (state: ReturnType<typeof makeState>) => {
    const materialized = materializeScenarioOrders(scenario.rounds[0]!);
    return freezeOrders({
      campaignId: state.campaignId,
      turn: 0,
      candidates: materialized.candidates,
      confirmations: materialized.confirmations,
      tree: state.formations,
      assignments: state.commandAssignments,
    });
  };
  const refereeFor = (exposureTank: number) =>
    refereeWith(
      [
        {
          id: "C-early",
          theater: "fulda",
          side: "red",
          shareIds: ["S2"],
          targetKind: "unit",
          targetId: "blue-11acr",
          startHour: 0.5,
          endHour: 0.75,
          effectiveHour: 0.75,
          status: "completed",
          outcome: "hit",
          losses: [{ unitId: "blue-11acr", equipment: { tank: 2 } }],
          damage: { status: "damaged", severity: "light" },
          targetAirbaseId: "blue-fulda-ab",
        },
      ],
      {
        air: {
          adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } },
          shares: [
            {
              shareId: "S2",
              side: "red",
              theater: "fulda",
              mission: "independent-strike",
              sorties: 4,
              baseId: "red-werra-ab",
            },
          ],
        },
        ground: {
          movements: [],
          engagements: [
            {
              id: "E1",
              theater: "fulda",
              attackerUnit: "red-1st-armor",
              defenderUnit: "blue-11acr",
              startHour: 1,
              endHour: 2,
              baseLossRate: 0,
              dice: [2, 5],
              defenderExposure: { personnel: 30, equipment: { tank: exposureTank } },
              intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
            },
          ],
        },
      },
    ) as RefereeInput;

  const badState = makeState();
  assert.throws(
    () => runTrial(badState, frozenFor(badState), refereeFor(10), { trialId: "x1-bad" }),
    (error: unknown) =>
      error instanceof TrialError &&
      (error.code === "INVALID_LOSS" || error.code === "STALE_DEPENDENCY"),
  );
  assert.equal(badState.units["blue-11acr"]?.equipment.tank, 10);

  const goodState = makeState();
  const result = runTrial(goodState, frozenFor(goodState), refereeFor(8), { trialId: "x1-good" });
  assert.equal(result.candidateState.units["blue-11acr"]?.equipment.tank, 8);
  assert.equal(result.candidateState.units["blue-11acr"]?.personnel, 30);
  const air = result.phases[0].outcome;
  assert.equal(air.openingCoefficients["blue-fulda-ab"], 1);
  assert.equal(result.candidateState.airbases["blue-fulda-ab"]?.status, "damaged");
  assert.equal(result.candidateState.airbases["blue-fulda-ab"]?.repairHoursRemaining, 4);
  const strikeOutcome = result.phases[2].outcome as typeof result.phases[2]["outcome"] & {
    unitLosses?: Array<{ strikeId: string; unitId: string; equipment?: Record<string, number> }>;
  };
  const tally = (strikeOutcome.unitLosses ?? [])
    .filter((item) => item.unitId === "blue-11acr")
    .reduce((sum, item) => sum + (item.equipment?.tank ?? 0), 0);
  assert.equal(tally, 2);
  const ledgerRecords = result.candidateState.lossLedger?.records ?? [];
  assert.equal(
    ledgerRecords.filter((record) => record.equipment?.tank !== undefined).reduce(
      (sum, record) => sum + (record.equipment?.tank ?? 0),
      0,
    ),
    2,
  );
});
