import test from "node:test";
import assert from "node:assert/strict";
import { makePlan, makeState, runRound, depotRemaining, assertConservation, ordersWithActions } from "./reforger-helpers.js";
import { mobilizationReferee } from "./mobilization-helpers.js";
import { runR1StrikePhase } from "../src/simulation/strike-phase.js";
import { runR1Trial } from "../src/simulation/r1-trial.js";
import { digestOf } from "../src/storage/digest.js";
import { prepareReforgerRound } from "../src/reforger/runtime.js";
import { TrialError } from "../src/simulation/errors.js";
import type { FrozenAirShare, RefereeInput } from "../src/simulation/types.js";

const RULES = { version: "R1", air: { repairLightHours: 4, repairHeavyHours: 8 } };

function makeShare(id: string, side: "red" | "blue", sorties = 4): FrozenAirShare {
  return {
    shareId: id,
    side,
    theater: "fulda",
    mission: "independent-strike",
    sorties,
    baseId: side === "blue" ? "blue-base" : "red-base",
    coefficient: 1,
    effectiveSorties: sorties,
    consumed: false,
    consumedPhase: null,
    status: "reserved",
  };
}

function strikeReferee(strikes: unknown[], interceptions: unknown[] = []): RefereeInput {
  return {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: {
      adjudication: {
        superiority: { fulda: "red", northag: "red" },
        availableSorties: { red: 30, blue: 30 },
      },
      shares: [],
      interceptions: interceptions as never,
    },
    ground: { movements: [], engagements: [] },
    strikes: strikes as never,
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    r1: { rulings: [], events: [] },
  } as RefereeInput;
}

test("4.1 空袭仓库目标：全毁、取消、未命中、完全拦截与任务来源校验", () => {
  const baseStrike = {
    id: "C-depot",
    theater: "fulda",
    side: "red",
    shareIds: ["S1"],
    targetKind: "depot",
    targetId: "s1",
    startHour: 1,
    endHour: 2,
    status: "completed",
    outcome: "hit",
    damage: { status: "destroyed" },
  };
  const state = makeState();
  const shares = new Map([["S1", makeShare("S1", "red")]]);
  const outcome = runR1StrikePhase(
    state,
    strikeReferee([baseStrike]),
    { startHour: 0, endHour: 4 },
    shares,
    {},
    { rules: RULES as never },
  );
  assert.equal(outcome.depotDamages?.length, 1);
  assert.equal(outcome.depotDamages?.[0]?.depotId, "s1");
  assert.equal(outcome.depotDamages?.[0]?.damageRateBps, 10000);
  assert.equal(state.reforger!.depots.s1!.models.tank!.remaining, 0);
  assert.equal(state.reforger!.depots.s1!.models.tank!.destroyed, 48);
  assertConservation(state);

  // cancelled before start: no depot damage, share released.
  const cancelState = makeState();
  const cancelShares = new Map([["S1", makeShare("S1", "red")]]);
  const cancel = runR1StrikePhase(
    cancelState,
    strikeReferee([{ ...baseStrike, id: "C-cancel", status: "cancelled", cancelledBeforeStart: true }]),
    { startHour: 0, endHour: 4 },
    cancelShares,
    {},
    { rules: RULES as never },
  );
  assert.equal(cancel.depotDamages?.length ?? 0, 0);
  assert.equal(cancelState.reforger!.depots.s1!.models.tank!.remaining, 48);
  assert.deepEqual(cancel.releasedShareIds, ["S1"]);

  // missed outcome: share executed, no depot damage.
  const missState = makeState();
  const missShares = new Map([["S1", makeShare("S1", "red")]]);
  const miss = runR1StrikePhase(
    missState,
    strikeReferee([{ ...baseStrike, id: "C-miss", outcome: "missed" }]),
    { startHour: 0, endHour: 4 },
    missShares,
    {},
    { rules: RULES as never },
  );
  assert.equal(miss.depotDamages?.length ?? 0, 0);
  assert.equal(missState.reforger!.depots.s1!.models.tank!.remaining, 48);
  assert.deepEqual(miss.consumedShareIds, ["S1"]);

  // fully intercepted: no depot damage but interception loss is recorded.
  const interceptedState = makeState();
  const interceptedShares = new Map([["S1", makeShare("S1", "red")]]);
  const intercepted = runR1StrikePhase(
    interceptedState,
    strikeReferee([{ ...baseStrike, id: "C-intercepted" }], [
      {
        interceptionId: "itc-full",
        side: "blue",
        targetEventId: "C-intercepted",
        losses: { aircraft: 4 },
        basis: "complete interception",
      },
    ]),
    { startHour: 0, endHour: 4 },
    interceptedShares,
    {},
    { rules: RULES as never },
  );
  assert.equal(intercepted.depotDamages?.length ?? 0, 0);
  assert.equal(interceptedState.reforger!.depots.s1!.models.tank!.remaining, 48);
  assert.equal(intercepted.airLosses?.[0]?.aircraft, 4);

  // unknown depot and own-side depot target rejected.
  assert.throws(
    () =>
      runR1StrikePhase(
        makeState(),
        strikeReferee([{ ...baseStrike, id: "C-unknown", targetId: "missing" }]),
        { startHour: 0, endHour: 4 },
        new Map([["S1", makeShare("S1", "red")]]),
        {},
        { rules: RULES as never },
      ),
    (error: unknown) => error instanceof TrialError && error.code === "UNKNOWN_DEPOT",
  );
  assert.throws(
    () =>
      runR1StrikePhase(
        makeState(),
        strikeReferee([{ ...baseStrike, id: "C-own", side: "blue" }]),
        { startHour: 0, endHour: 4 },
        new Map([["S1", makeShare("S1", "blue")]]),
        {},
        { rules: RULES as never },
      ),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_STRIKE",
  );
});

test("4.1 连续小额损毁保留分数余量、零库存清残差、重复引用拒绝", () => {
  const plan = makePlan({
    coverageBasisPoints: 12000,
    sites: makePlan().sites.slice(0, 1),
    groups: [{ groupId: "g", side: "blue", siteIds: ["s1"], recipientIds: ["ua"] }],
    recipients: [
      {
        ...makePlan().recipients[0]!,
        target: { tank: 1 },
        channels: { carried: {}, prepositioned: { tank: 1 }, airlift: {} },
        arrivalHour: 20,
        refitEndHour: 30,
        assemblyHour: 32,
        availableHour: 32,
        airliftDeliveryHour: 32,
      },
    ],
  });
  const state = makeState(plan);
  assert.equal(state.reforger!.depots.s1!.models.tank!.initial, 1);
  const events = [1, 2, 3, 4].map((hour, index) => ({
    eventId: `small-${index}`,
    type: "depotDamage",
    side: "red",
    depotId: "s1",
    effectiveHour: hour,
    sourceRef: `ruling-${index}`,
    rulingRef: "ruling-small",
    rulingVersion: 1,
    damageRateBps: 2500,
    basis: "small damage",
  }));
  const referee = mobilizationReferee(state, {
    events,
    worksheet: {
      rulings: [{ rulingId: "ruling-small", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} }],
    },
  });
  const result = runRound(state, referee).result.candidateState;
  const model = result.reforger!.depots.s1!.models.tank!;
  assert.equal(model.destroyed, 1);
  assert.equal(model.remaining, 0);
  assert.equal(model.residual, 0);
  assertConservation(result);

  const duplicateRef = mobilizationReferee(makeState(), {
    events: [
      {
        eventId: "dup-a",
        type: "depotDamage",
        side: "red",
        depotId: "s1",
        effectiveHour: 1,
        sourceRef: "same-source",
        rulingRef: "ruling-dup",
        rulingVersion: 1,
        damageRateBps: 5000,
        basis: "test",
      },
      {
        eventId: "dup-b",
        type: "depotDamage",
        side: "red",
        depotId: "s2",
        effectiveHour: 2,
        sourceRef: "same-source",
        rulingRef: "ruling-dup",
        rulingVersion: 1,
        damageRateBps: 5000,
        basis: "test",
      },
    ],
    worksheet: {
      rulings: [{ rulingId: "ruling-dup", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} }],
    },
  });
  assert.throws(() => runRound(makeState(), duplicateRef), (error: unknown) =>
    error instanceof TrialError && error.code === "DUPLICATE_EFFECT",
  );
});

test("4.1 跨轮重复事件按 ID 去重，不重复扣库", () => {
  let state = makeState();
  const makeRef = (hour: number, effectiveHour: number) =>
    mobilizationReferee(state, {
      events: [
        {
          eventId: "same-event",
          type: "depotDamage",
          side: "red",
          depotId: "s2",
          effectiveHour,
          sourceRef: "same-ruling",
          rulingRef: "ruling-dup-cross",
          rulingVersion: 1,
          damageRateBps: 417,
          basis: "test",
        },
      ],
      worksheet: {
        rulings: [{ rulingId: "ruling-dup-cross", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} }],
      },
    });
  const first = runRound(state, makeRef(0, 1)).result;
  state = first.candidateState;
  assert.equal(first.r1?.reforger?.totals.destroyed, 2);
  assert.equal(state.reforger!.depots.s2!.models.tank!.destroyed, 2);
  const second = runRound(state, makeRef(4, 5)).result;
  assert.equal(second.r1?.reforger?.totals.destroyed, 0);
  assert.equal(second.r1?.reforger?.events?.length, 0);
  assert.equal(second.candidateState.reforger!.depots.s2!.models.tank!.destroyed, 2);
  assertConservation(second.candidateState);
});

test("4.2 盟军提领同刻先损毁后提领，超额整笔拒绝且无部分转账", () => {
  const plan = makePlan({
    coverageBasisPoints: 12000,
    sites: makePlan().sites.slice(0, 1),
    groups: [{ groupId: "g", side: "blue", siteIds: ["s1"], recipientIds: ["ua"] }],
    recipients: [
      {
        ...makePlan().recipients[0]!,
        target: { tank: 17 },
        channels: { carried: {}, prepositioned: { tank: 17 }, airlift: {} },
        arrivalHour: 20,
        refitEndHour: 30,
        assemblyHour: 32,
        availableHour: 32,
        airliftDeliveryHour: 32,
      },
    ],
  });
  const state = makeState(plan);
  // target 17 -> floor(1.2*17)=20 initial.
  assert.equal(state.reforger!.depots.s1!.models.tank!.initial, 20);
  const working = structuredClone(state);
  const action = {
    actionId: "allied-1",
    type: "allied-draw",
    parameters: { depotId: "s1", model: "tank", quantity: 15, receivingNodeId: "ally" },
  };
  const scheduled = [
    {
      record: {
        eventId: "draw-first-id",
        type: "alliedDraw",
        effectiveHour: 1,
        startHour: 1,
        endHour: 2,
        payload: {
          side: "blue",
          depotId: "s1",
          orderRef: "allied-1",
          model: "tank",
          quantity: 15,
          receivingNodeId: "ally",
          basis: "order",
        },
      },
    },
    {
      record: {
        eventId: "dmg-second-id",
        type: "depotDamage",
        effectiveHour: 1,
        startHour: 1,
        endHour: 2,
        payload: {
          side: "red",
          depotId: "s1",
          sourceRef: "ruling-hit",
          rulingRef: "ruling-hit",
          rulingVersion: 1,
          damageRateBps: 5000,
          basis: "hit",
        },
      },
    },
  ];
  const runtime = prepareReforgerRound(working, mobilizationReferee(working), { startHour: 0, endHour: 4 }, {
    actionLookup: new Map([["allied-1", { decision: { seat: "blue:hq" }, action }]]),
    rulings: [{ rulingId: "ruling-hit", phase: "3C", ruleClause: "test", basis: "test", version: 1 }],
    scheduled,
  })!;
  assert.throws(() => runtime.applyDueUpTo(working, 4), (error: unknown) =>
    error instanceof TrialError && error.code === "NEEDS_RULING",
  );
  // Damage first leaves 10; the 15-unit draw is rejected atomically, no partial transfer.
  assert.equal(working.reforger!.depots.s1!.models.tank!.remaining, 10);
  assert.equal(working.reforger!.depots.s1!.models.tank!.destroyed, 10);
  assert.equal(working.reforger!.depots.s1!.models.tank!.alliedDrawn, 0);
  assert.equal(working.units.ally?.equipment.tank ?? 0, 0);
  assertConservation(working);
});

test("4.2 盟军提领授权、越权、错型、接收白名单校验", () => {
  const state = makeState();
  const baseAction = {
    actionId: "ally-auth",
    type: "allied-draw",
    parameters: { depotId: "s1", model: "tank", quantity: 10, receivingNodeId: "ally" },
  };
  const runWithAction = (seat: "blue:fulda" | "red:hq" | "blue:hq", action: typeof baseAction | Record<string, unknown>) => {
    const actionObj = action as typeof baseAction;
    const orders = ordersWithActions(state, { [seat]: [actionObj] as never });
    const event = {
      eventId: "draw-e",
      type: "alliedDraw" as const,
      side: seat.startsWith("red:") ? "red" : "blue",
      depotId: "s1",
      effectiveHour: 1,
      orderRef: actionObj.actionId,
      model: "tank",
      quantity: 10,
      receivingNodeId: "ally",
      basis: "order",
    };
    const referee = mobilizationReferee(state, { events: [event] });
    return runRound(state, referee, { orders });
  };
  assert.throws(
    () => runWithAction("blue:fulda", baseAction),
    (error: unknown) => error instanceof Error && /总部|REFORGER|NEEDS_RULING|INVALID/.test(error.message),
  );
  assert.throws(
    () => runWithAction("blue:hq", { ...baseAction, actionId: "bad-type", parameters: { ...baseAction.parameters, model: "missing" } }),
    (error: unknown) => error instanceof Error,
  );
  assert.throws(
    () => runWithAction("blue:hq", { ...baseAction, actionId: "bad-recv", parameters: { ...baseAction.parameters, receivingNodeId: "not-allowed" } }),
    (error: unknown) => error instanceof Error,
  );
  const ok = runWithAction("blue:hq", baseAction).result.candidateState;
  assert.equal(ok.reforger!.depots.s1!.models.tank!.alliedDrawn, 10);
  assert.equal(ok.units.ally!.equipment.tank, 10);
  assertConservation(ok);
});

test("4.1 导弹裁定损毁：受限裁定/发射方校验与禁止借用空袭份额", () => {
  const state = makeState();
  const makeRef = (event: Record<string, unknown>, rulings = true) =>
    mobilizationReferee(state, {
      events: [
        {
          eventId: "missile-hit",
          type: "depotDamage",
          side: "red",
          depotId: "s1",
          effectiveHour: 1,
          sourceRef: "missile-r1",
          eventKind: "missile",
          rulingRef: "ruling-missile",
          rulingVersion: 1,
          damageRateBps: 417,
          launcherUnitId: "red-node",
          resourceRefs: ["missile-stock-1"],
          basis: "test",
          ...event,
        },
      ],
      worksheet: rulings
        ? {
            rulings: [
              {
                rulingId: "ruling-missile",
                basis: "test",
                phase: "3C",
                ruleClause: "test",
                adoptedValue: {},
              },
            ],
          }
        : { rulings: [] },
    });
  // Add a red formation node for launcher side validation.
  state.formations.nodes.push({
    id: "red-node",
    parent_id: state.formations.root_id,
    side: "red",
    direct: { personnel: { status: "known", value: 10 } },
  });
  const ok = runRound(state, makeRef({})).result.candidateState;
  assert.equal(ok.reforger!.depots.s1!.models.tank!.destroyed, 2);
  assertConservation(ok);
  assert.throws(
    () => runRound(state, makeRef({}, false)),
    (error: unknown) => error instanceof TrialError && error.code === "NEEDS_RULING",
  );
  assert.throws(
    () => runRound(state, makeRef({ sourceRef: "strike:C1" })),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_RULING",
  );
  assert.throws(
    () => runRound(state, makeRef({ launcherUnitId: "missing-launcher" })),
    (error: unknown) => error instanceof TrialError && error.code === "NEEDS_RULING",
  );
});
