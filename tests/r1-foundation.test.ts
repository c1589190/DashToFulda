import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { addReport } from "../src/intelligence/index.js";
import { freezeOrders, prepareCandidate, type OrderCandidate, type OrderConfirmation } from "../src/orders/index.js";
import { loadScenario, materializeScenarioOrders } from "../src/scenario/index.js";
import { runTrial } from "../src/simulation/trial.js";
import { TrialError } from "../src/simulation/errors.js";
import {
  computeResultDigest,
  signTrial,
  verifySignature,
} from "../src/simulation/signing.js";
import {
  diceModifierFromSum,
  intervalsOverlap,
  roundHalfEven,
  toGameSeconds,
  validateTimeInterval,
} from "../src/simulation/r1-time.js";
import { resolveR1Rules } from "../src/simulation/r1-rules.js";
import { R1DraftStore, resolveR1Dice } from "../src/simulation/r1-draft-store.js";
import { digestOf } from "../src/storage/digest.js";
import { makeTempDir } from "./helpers.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { R1EventInput } from "../src/simulation/r1-types.js";

const RULES = {
  version: "R1",
  roundMinutes: 240,
  air: { baseRate: { red: 0.5, blue: 0.5 } },
};

function baseScenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

function r1Referee(base: ReturnType<typeof baseScenario>["rounds"][number]["referee"]): RefereeInput {
  return {
    ...structuredClone(base),
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    air: {
      adjudication: {
        superiority: { fulda: "blue" as const, northag: "red" as const },
        availableSorties: { red: 30, blue: 40 },
      },
      shares: [],
    },
    ground: { movements: [], engagements: [] },
    strikes: [],
    r1: { rulings: [], events: [] },
  };
}

function freezeScenarioWith(
  scenario: ReturnType<typeof baseScenario>,
  state = scenario.openingState,
  mutate?: (candidate: OrderCandidate, confirmation: OrderConfirmation) => void,
) {
  const materialized = materializeScenarioOrders(scenario.rounds[0]!);
  if (mutate) {
    for (const candidate of materialized.candidates) {
      const confirmation = materialized.confirmations.find((item) => item.candidateId === candidate.id)!;
      mutate(candidate, confirmation);
    }
  }
  return freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
}

function stateWithReport() {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  const withReport = addReport(state, {
    side: "blue",
    reportId: "O1",
    intelUnitId: "intel-o1",
    observedAtHour: 0.1,
    availableAtHour: 0.1,
    description: "富尔达方向发现红方装甲单位",
    estimatedPosition: { lon: 9.9, lat: 50.55, errorRadiusKm: 2 },
    recipients: [
      { seat: "blue:fulda", availableAtHour: 0.25 },
      { seat: "blue:hq", availableAtHour: 0.5 },
    ],
    targetUnitIds: ["red-1st-armor"],
  }).state;
  return { state: withReport, withReport };
}

test("F 时间取整、左闭右开占用、半数取偶与骰子修正", () => {
  assert.equal(toGameSeconds(0.25), 900);
  assert.equal(toGameSeconds(1 / 3600), 1);
  assert.throws(() => toGameSeconds(Number.NaN), /时间/);
  const window = { startHour: 0, endHour: 4 };
  assert.equal(validateTimeInterval(0, 4, window, "3B").endSecond, 14400);
  assert.throws(
    () => validateTimeInterval(0.5, 0.5 + 0.00001, window, "3B"),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_TIME_WINDOW",
  );
  assert.throws(
    () => validateTimeInterval(4, 4, window, "3B"),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_TIME_WINDOW",
  );
  assert.equal(intervalsOverlap(0, 1, 1, 2), false);
  assert.equal(intervalsOverlap(0, 1, 0.999, 2), true);
  assert.deepEqual([0.5, 1.5, 2.5, 3.5, -1.5].map(roundHalfEven), [0, 2, 2, 4, -2]);
  assert.equal(diceModifierFromSum(7), 0);
  assert.equal(diceModifierFromSum(2), -0.1);
  assert.equal(diceModifierFromSum(12), 0.1);
});

test("F 规则版本与摘要校验，缺项返回 NEEDS_RULING", () => {
  const scenario = baseScenario();
  const frozen = freezeScenarioWith(scenario);
  const referee = r1Referee(scenario.rounds[0]!.referee);
  const resolved = resolveR1Rules(referee as never);
  assert.equal(resolved.version, "R1");
  assert.equal(resolved.digest, referee.rulesDigest);
  assert.equal(resolved.rules.roundMinutes, 240);
  const missingDigest = structuredClone(referee) as unknown as Record<string, unknown>;
  delete missingDigest.rulesDigest;
  assert.throws(
    () => runTrial(scenario.openingState, frozen, missingDigest as never),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).includes("rulesDigest"),
  );
  assert.equal(scenario.openingState.hour, 0);
});

test("F1 决策引用报告必须在该席决策时已送达", () => {
  const scenario = baseScenario();
  const { state } = stateWithReport();
  const referee = r1Referee(scenario.rounds[0]!.referee);

  const frozenBad = freezeScenarioWith(scenario, state, (candidate) => {
    if (candidate.seat === "blue:hq") {
      candidate.decisionHour = 0.3;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
      candidate.citedReports = [{ reportId: "O1", version: 1 }];
    } else if (candidate.seat === "blue:fulda") {
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
      candidate.citedReports = [{ reportId: "O1", version: 1 }];
    } else {
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
    }
  });
  assert.throws(
    () => runTrial(state, frozenBad, referee as never),
    (error: unknown) =>
      error instanceof TrialError && error.code === "INTEL_REPORT_UNAVAILABLE",
  );
  assert.equal(state.hour, 0);

  const frozenGood = freezeScenarioWith(scenario, state, (candidate) => {
    if (candidate.seat === "blue:fulda") {
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
      candidate.citedReports = [{ reportId: "O1", version: 1 }];
    } else {
      candidate.decisionHour = 0.3;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
    }
  });
  const result = runTrial(state, frozenGood, referee as never, { trialId: "trial-f1" });
  assert.equal(result.rulesVersion, "R1");
  assert.equal(result.r1?.decisions.find((item) => item.seat === "blue:fulda")?.citedReports[0]?.reportId, "O1");
});

test("F 裁定校验缺依据与保护程序派生字段，合法裁定进入摘要", () => {
  const scenario = baseScenario();
  const frozen = freezeScenarioWith(scenario);
  const referee = r1Referee(scenario.rounds[0]!.referee);
  const noBasis = structuredClone(referee);
  noBasis.r1!.rulings = [
    { rulingId: "r-1", phase: "3B", ruleClause: "B1", adoptedValue: 30, unit: "km/h" },
  ];
  assert.throws(
    () => runTrial(scenario.openingState, frozen, noBasis as never),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "NEEDS_RULING" &&
      (error.missing ?? []).some((item) => item.includes("basis")),
  );
  const protectedField = structuredClone(referee);
  protectedField.r1!.rulings = [
    {
      rulingId: "r-2",
      phase: "3A",
      ruleClause: "A1",
      basis: "不得覆盖余额",
      overrides: { availableSorties: 999 },
    },
  ];
  assert.throws(
    () => runTrial(scenario.openingState, frozen, protectedField as never),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_RULING",
  );
  const valid = structuredClone(referee);
  valid.r1!.rulings = [
    {
      rulingId: "r-3",
      phase: "3B",
      ruleClause: "B1",
      adoptedValue: 30,
      unit: "km/h",
      basis: "平路基速取中值",
    },
  ];
  const result = runTrial(scenario.openingState, frozen, valid as never, { trialId: "trial-ruling" });
  assert.equal(result.r1?.rulings.length, 1);
  assert.equal(result.r1?.rulings[0]?.rulingId, "r-3");
});

test("F 原骰按战局、期初、事件和用途留存，重试与拆段不重掷", () => {
  const dir = makeTempDir("r1-dice");
  const store = new R1DraftStore(dir);
  const first = resolveR1Dice(store, {
    campaignId: "c1",
    openingHour: 0,
    openingDigest: "open-1",
    rulesDigest: "rules-1",
    rulesContentDigest: "content-1",
    eventId: "E1",
    purpose: "engagement-loss",
    dice: [2, 5],
  });
  assert.deepEqual(first.dice, [2, 5]);
  assert.equal(first.sum, 7);
  const retry = resolveR1Dice(store, {
    campaignId: "c1",
    openingHour: 0,
    openingDigest: "open-1",
    rulesDigest: "rules-1",
    rulesContentDigest: "content-1",
    eventId: "E1",
    purpose: "engagement-loss",
  });
  assert.deepEqual(retry.dice, [2, 5]);
  assert.throws(
    () =>
      resolveR1Dice(store, {
        campaignId: "c1",
        openingHour: 0,
        openingDigest: "open-1",
        rulesDigest: "rules-1",
        rulesContentDigest: "content-1",
        eventId: "E1",
        purpose: "engagement-loss",
        dice: [6, 6],
      }),
    (error: unknown) => error instanceof TrialError && error.code === "ORIGINAL_DICE_MISMATCH",
  );
  const changedPurpose = resolveR1Dice(store, {
    campaignId: "c1",
    openingHour: 0,
    openingDigest: "open-1",
    rulesDigest: "rules-1",
    rulesContentDigest: "content-1",
    eventId: "E1",
    purpose: "advance-speed",
  });
  assert.equal(changedPurpose.dice.length, 2);
  assert.equal(changedPurpose.dice.every((value) => Number.isInteger(value) && value >= 1 && value <= 6), true);
  assert.equal(Object.keys(new R1DraftStore(dir).read("c1", 0)?.dice ?? {}).length, 2);
});

test("F 事件按生效时间回放、顺序无关、依赖/重复/过早引用与失效依赖", () => {
  const scenario = baseScenario();
  const frozen = freezeScenarioWith(scenario);
  const state = structuredClone(scenario.openingState);
  const baseReferee = r1Referee(scenario.rounds[0]!.referee);
  const lateLoss: R1EventInput = {
    eventId: "E-late",
    phase: "3B",
    type: "loss",
    startHour: 1,
    endHour: 1.5,
    effectiveHour: 1.5,
    effects: [
      {
        effectId: "eff-late",
        type: "loss",
        unitId: "blue-11acr",
        resourceType: "equipment:ifv",
        amount: 10,
      },
    ],
  };
  const earlyLoss: R1EventInput = {
    eventId: "E-early",
    phase: "3C",
    type: "loss",
    startHour: 0.5,
    endHour: 0.75,
    effectiveHour: 0.75,
    effects: [
      {
        effectId: "eff-early",
        type: "loss",
        unitId: "blue-11acr",
        resourceType: "equipment:ifv",
        amount: 2,
      },
    ],
  };
  const forward = structuredClone(baseReferee);
  forward.r1!.events = [lateLoss, earlyLoss];
  const backward = structuredClone(baseReferee);
  backward.r1!.events = [earlyLoss, lateLoss];
  const r1 = runTrial(state, frozen, forward as never, { trialId: "trial-order-a" });
  const r2 = runTrial(state, frozen, backward as never, { trialId: "trial-order-b" });
  assert.equal(r1.candidateState.units["blue-11acr"]?.equipment.ifv ?? 0, 0);
  assert.equal(r1.candidateState.units["blue-11acr"]?.equipment.tank, 14);
  assert.deepEqual(r2.candidateState.units["blue-11acr"]?.equipment, r1.candidateState.units["blue-11acr"]?.equipment);
  assert.deepEqual(r1.r1?.events.map((event) => event.eventId), ["E-early", "E-late"]);
  assert.deepEqual(r1.r1?.effects.map((effect) => effect.effectId), ["eff-early", "eff-late"]);

  const cycle = structuredClone(baseReferee);
  cycle.r1!.events = [
    { ...earlyLoss, dependencies: ["E-late"] },
    { ...lateLoss, dependencies: ["E-early"] },
  ];
  assert.throws(
    () => runTrial(state, frozen, cycle as never),
    (error: unknown) => error instanceof TrialError && error.code === "CIRCULAR_DEPENDENCY",
  );

  const duplicate = structuredClone(baseReferee);
  duplicate.r1!.events = [
    earlyLoss,
    {
      ...lateLoss,
      effects: [{ ...earlyLoss.effects![0]!, effectId: "eff-early-again", refKey: "ifv-loss-once" }],
    },
    {
      ...earlyLoss,
      eventId: "E-early-copy",
      effects: [{ ...earlyLoss.effects![0]!, effectId: "eff-early-copy", refKey: "ifv-loss-once" }],
    },
  ];
  assert.throws(
    () => runTrial(state, frozen, duplicate as never),
    (error: unknown) => error instanceof TrialError && error.code === "DUPLICATE_EFFECT",
  );

  const stale = structuredClone(baseReferee);
  stale.r1!.events = [
    earlyLoss,
    {
      ...lateLoss,
      effects: [
        {
          effectId: "eff-stale",
          type: "loss",
          unitId: "blue-11acr",
          resourceType: "equipment:ifv",
          amount: 10,
          assumedAvailable: 12,
        },
      ],
    },
  ];
  assert.throws(
    () => runTrial(state, frozen, stale as never),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "STALE_DEPENDENCY" &&
      (error.details?.eventIds as string[] | undefined)?.includes("E-late") === true,
  );

  const conflict = structuredClone(baseReferee);
  conflict.r1!.events = [
    earlyLoss,
    {
      ...lateLoss,
      eventId: "E-late-2",
      effectiveHour: earlyLoss.effectiveHour,
      startHour: earlyLoss.startHour,
      endHour: earlyLoss.endHour,
      effects: [
        {
          effectId: "eff-conflict",
          type: "loss",
          unitId: "blue-11acr",
          resourceType: "equipment:ifv",
          amount: 12,
        },
      ],
    },
  ];
  assert.throws(
    () => runTrial(state, frozen, conflict as never),
    (error: unknown) => error instanceof TrialError && error.code === "RESOURCE_CONFLICT",
  );
});

test("F 回执覆盖全部事项，R1 摘要纳入签署且篡改被拒", () => {
  const scenario = baseScenario();
  const state = scenario.openingState;
  const frozen = freezeScenarioWith(scenario, state, (candidate) => {
    if (candidate.seat === "red:fulda") {
      candidate.actions = [
        {
          actionId: "a-move",
          type: "move",
          targetUnitIds: ["red-1st-armor"],
          constraints: { startHour: 0.5, endHour: 1 },
        },
        {
          actionId: "a-request",
          type: "request",
          targetUnitIds: ["red-2nd-mech"],
        },
      ];
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
    } else {
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
    }
  });
  const referee = r1Referee(scenario.rounds[0]!.referee);
  referee.r1!.events = [
    {
      eventId: "E-move",
      actionId: "a-move",
      phase: "3B",
      type: "move",
      startHour: 0.5,
      endHour: 1,
      effectiveHour: 1,
      effects: [
        {
          effectId: "eff-move",
          type: "move",
          unitId: "red-1st-armor",
          location: { lon: 9.95, lat: 50.6 },
        },
      ],
    },
  ];
  const result = runTrial(state, frozen, referee as never, { trialId: "trial-receipt" });
  const receipts = result.r1?.receipts ?? [];
  assert.equal(receipts.length >= 7, true);
  const moveReceipt = receipts.find((item) => item.actionId === "a-move")!;
  assert.equal(moveReceipt.status, "executed");
  assert.deepEqual(moveReceipt.eventIds, ["E-move"]);
  const requestReceipt = receipts.find((item) => item.actionId === "a-request")!;
  assert.equal(requestReceipt.status, "not-executed");
  assert.equal(result.candidateState.units["red-1st-armor"]?.location.lon, 9.95);
  assert.equal(result.r1?.events[0]?.eventId, "E-move");
  assert.equal(result.r1?.effects[0]?.effectId, "eff-move");

  const signature = signTrial(result, { id: "gm-r1", role: "gm" });
  verifySignature(result, signature);
  const tampered = structuredClone(result);
  tampered.r1!.effects[0]!.amount = 999;
  assert.notEqual(computeResultDigest(tampered), signature.digest);
  assert.throws(
    () => verifySignature(tampered, signature),
    (error: unknown) => error instanceof Error && error.name === "SigningError",
  );
});

test("F3 早于决策生效的行动须有真实持续任务凭据，已结算部分不重复执行", () => {
  const scenario = baseScenario();
  const state = structuredClone(scenario.openingState);
  const frozen = freezeScenarioWith(scenario, state, (candidate) => {
    candidate.decisionHour = 0.25;
    candidate.confirmationHour = 0.3;
    candidate.earliestEffectiveHour = 0.5;
    candidate.actions = [
      {
        actionId: `act-${candidate.seat}`,
        type: "move",
        targetUnitIds: [...candidate.units],
        constraints: { startHour: 0.1, endHour: 0.6 },
      },
    ];
  });
  const referee = r1Referee(scenario.rounds[0]!.referee);
  referee.ground = {
    movements: [
      {
        unitId: "red-1st-armor",
        to: { lon: 9.95, lat: 50.6 },
        startHour: 0.1,
        endHour: 0.6,
        ongoing: true,
      },
    ],
    engagements: [],
  };
  assert.throws(
    () => runTrial(state, frozen, referee, { trialId: "trial-f3-bad" }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "BEFORE_DECISION_EFFECTIVE" &&
      (error.details?.reason as string | undefined) === "missing-ongoing-evidence",
  );
  const withCredential = structuredClone(state);
  withCredential.r1 = {
    schemaVersion: 1,
    ongoingTasks: [
      {
        taskId: "carry-move-1",
        kind: "movement",
        unitId: "red-1st-armor",
        unitIds: ["red-1st-armor"],
        side: "red",
        settledThroughHour: 0.1,
        authorizationVersion: 1,
        remainingSeconds: 1800,
      },
    ],
  };
  const frozenGood = freezeScenarioWith(scenario, withCredential, (candidate) => {
    candidate.decisionHour = 0.25;
    candidate.confirmationHour = 0.3;
    candidate.earliestEffectiveHour = 0.5;
    candidate.actions = [
      {
        actionId: `act-${candidate.seat}`,
        type: "move",
        targetUnitIds: [...candidate.units],
      },
    ];
  });
  const goodReferee = r1Referee(scenario.rounds[0]!.referee);
  goodReferee.ground = {
    movements: [
      {
        unitId: "red-1st-armor",
        to: { lon: 9.95, lat: 50.6 },
        startHour: 0.1,
        endHour: 0.6,
        ongoing: true,
        taskId: "carry-move-1",
      },
    ],
    engagements: [],
  };
  const result = runTrial(withCredential, frozenGood, goodReferee, { trialId: "trial-f3-good" });
  assert.equal(result.candidateState.units["red-1st-armor"]?.location.lon, 9.95);
});

test("F2 条件分支须在获报时点后可执行，总部未送达报告不可引用", () => {
  const scenario = baseScenario();
  const base = stateWithReport().state;
  const state = addReport(base, {
    side: "blue",
    reportId: "O2",
    intelUnitId: "intel-o1",
    observedAtHour: 2,
    availableAtHour: 2,
    description: "交战后的更新",
    estimatedPosition: { lon: 9.9, lat: 50.6, errorRadiusKm: 1 },
    recipients: [
      { seat: "blue:fulda", availableAtHour: 2 },
      { seat: "blue:hq", availableAtHour: 3 },
    ],
    targetUnitIds: ["red-1st-armor"],
  }).state;
  const freeze = (seat: "blue:fulda" | "blue:hq", eventHour: number) => {
    const frozen = freezeScenarioWith(scenario, state, (candidate) => {
      candidate.decisionHour = 0.25;
      candidate.confirmationHour = 0.3;
      candidate.earliestEffectiveHour = 0.5;
      if (candidate.seat === seat) {
        candidate.actions = [
          {
            actionId: `cond-${seat}`,
            type: "move",
            targetUnitIds: ["red-1st-armor"],
            conditions: [{ type: "report", reportId: "O2", version: 1 }],
          },
        ];
      }
    });
    const referee = r1Referee(scenario.rounds[0]!.referee);
    referee.r1!.events = [
      {
        eventId: "E-cond",
        actionId: `cond-${seat}`,
        phase: "3B",
        type: "move",
        startHour: eventHour,
        endHour: eventHour + 0.5,
        effectiveHour: eventHour + 0.5,
        effects: [
          {
            effectId: "eff-cond",
            type: "move",
            unitId: "red-1st-armor",
            location: { lon: 9.95, lat: 50.6 },
          },
        ],
      },
    ];
    return { frozen, referee };
  };
  const early = freeze("blue:fulda", 1.5);
  assert.throws(
    () => runTrial(state, early.frozen, early.referee, { trialId: "trial-f2-early" }),
    (error: unknown) => error instanceof TrialError && error.code === "INTEL_REPORT_UNAVAILABLE",
  );
  const ok = freeze("blue:fulda", 2.5);
  const okResult = runTrial(state, ok.frozen, ok.referee, { trialId: "trial-f2-ok" });
  assert.equal(okResult.r1?.receipts.find((r) => r.actionId === "cond-blue:fulda")?.status, "executed");
  const hq = freeze("blue:hq", 2.5);
  assert.throws(
    () => runTrial(state, hq.frozen, hq.referee, { trialId: "trial-f2-hq" }),
    (error: unknown) => error instanceof TrialError && error.code === "INTEL_REPORT_UNAVAILABLE",
  );
});
