import test from "node:test";
import assert from "node:assert/strict";
import { mobilizationReferee } from "./mobilization-helpers.js";
import {
  assertConservation,
  depotRemaining,
  makePlan,
  makeState,
  ordersWithActions,
  runRound,
} from "./reforger-helpers.js";
import { TrialError } from "../src/simulation/errors.js";

function runRounds(state: ReturnType<typeof makeState>, refereeFor: (state: ReturnType<typeof makeState>) => ReturnType<typeof mobilizationReferee>, toHour: number) {
  let current = state;
  while (current.hour < toHour) {
    const { result } = runRound(current, refereeFor(current), {
      trialId: `round-${current.hour}`,
    });
    current = result.candidateState;
  }
  return current;
}

test("1.2 五库两师：全毁一库、另库损 2、盟军领 30，交换到达顺序每师各领 80", () => {
  const runOrder = (arrivalA: number, arrivalB: number) => {
    const base = makePlan();
    const plan = {
      ...base,
      recipients: base.recipients.map((recipient, index) => ({
        ...recipient,
        arrivalHour: index === 0 ? arrivalA : arrivalB,
      })),
    };
    const state = makeState(plan);
    const alliedAction = {
      actionId: "allied-draw-1",
      type: "allied-draw",
      parameters: {
        depotId: "s3",
        model: "tank",
        quantity: 30,
        receivingNodeId: "ally",
      },
    };
    const orders = ordersWithActions(state, { "blue:hq": [alliedAction] });
    const round0Referee = mobilizationReferee(state, {
      events: [
        {
          eventId: "dmg-full",
          type: "depotDamage",
          side: "red",
          depotId: "s1",
          effectiveHour: 1,
          sourceRef: "ruling-full",
          rulingRef: "ruling-full",
          rulingVersion: 1,
          damageRateBps: 10000,
          basis: "test full depot",
        },
        {
          eventId: "dmg-two",
          type: "depotDamage",
          side: "red",
          depotId: "s2",
          effectiveHour: 1,
          sourceRef: "ruling-two",
          rulingRef: "ruling-two",
          rulingVersion: 1,
          damageRateBps: 417,
          basis: "test fractional damage carries remainder",
        },
        {
          eventId: "draw-30",
          type: "alliedDraw",
          side: "blue",
          depotId: "s3",
          effectiveHour: 1,
          orderRef: "allied-draw-1",
          model: "tank",
          quantity: 30,
          receivingNodeId: "ally",
          basis: "allied authorization",
        },
      ],
      worksheet: {
        rulings: [
          { rulingId: "ruling-full", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} },
          { rulingId: "ruling-two", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} },
        ],
      },
    });
    const first = runRound(state, round0Referee, { orders });
    let current = first.result.candidateState;
    assert.equal(current.reforger!.depots.s1!.models.tank!.remaining, 0);
    assert.equal(current.reforger!.depots.s1!.models.tank!.destroyed, 48);
    assert.equal(current.reforger!.depots.s2!.models.tank!.destroyed, 2);
    assert.equal(current.units.ally!.equipment.tank, 30);
    current = runRounds(current, (s) => mobilizationReferee(s), 44);
    for (const id of ["ua", "ub"]) {
      assert.equal(current.reforger!.recipients[id]!.issued.tank, 80, id);
      assert.equal(current.units[id]!.equipment.tank, 80, id);
    }
    assert.equal(depotRemaining(current, "tank"), 0);
    assertConservation(current);
    return current;
  };
  const forward = runOrder(10, 20);
  const reverse = runOrder(20, 10);
  assert.equal(forward.reforger!.recipients.ua!.issued.tank, 80);
  assert.equal(reverse.reforger!.recipients.ua!.issued.tank, 80);
  assert.equal(reverse.reforger!.recipients.ub!.issued.tank, 80);
});

test("1.3 超储、空库、多型号与尾数守恒", () => {
  const plan = makePlan();
  const base = makeState(plan);
  let current = runRounds(base, (s) => mobilizationReferee(s), 44);
  assert.equal(current.reforger!.recipients.ua!.issued.tank, 100);
  assert.equal(current.reforger!.recipients.ub!.issued.tank, 100);
  assert.equal(depotRemaining(current, "tank"), 40);
  assertConservation(current);

  // All depots destroyed before arrival: personnel still arrives, refit ends short, no later补库.
  const emptyState = makeState(plan);
  const emptyRef = mobilizationReferee(emptyState, {
    events: ["s1", "s2", "s3", "s4", "s5"].map((site, index) => ({
      eventId: `destroy-${site}`,
      type: "depotDamage",
      side: "red",
      depotId: site,
      effectiveHour: index * 0.5,
      sourceRef: `ruling-${site}`,
      rulingRef: "ruling-destroy",
      rulingVersion: 1,
      damageRateBps: 10000,
      basis: "test",
    })),
    worksheet: {
      rulings: [{ rulingId: "ruling-destroy", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} }],
    },
  });
  const emptyResult = runRound(emptyState, emptyRef).result.candidateState;
  let empty = runRounds(emptyResult, (s) => mobilizationReferee(s), 48);
  assert.equal(empty.units.ua!.equipment.tank ?? 0, 0);
  assert.equal(empty.reforger!.recipients.ua!.issued.tank ?? 0, 0);
  assert.equal(empty.reforger!.recipients.ua!.refitComplete, true);
  assert.equal(empty.reforger!.recipients.ua!.shortageReason, "depot-empty");
  const later = runRounds(empty, (s) => mobilizationReferee(s), 60);
  assert.equal(later.reforger!.recipients.ua!.issued.tank ?? 0, 0);
  assert.equal(later.units.ua!.equipment.tank ?? 0, 0);
  assertConservation(later);

  // Multi-model unequal targets, remainder allocation and no cross-model substitution.
  const multiPlan = makePlan({
    modelClassification: { tank: "prepositioned", apc: "prepositioned" },
    sites: makePlan().sites.slice(0, 3).map((site, index) => ({ ...site, weight: index === 0 ? 2 : 1 })),
    groups: [{ groupId: "g", side: "blue", siteIds: ["s1", "s2", "s3"], recipientIds: ["ua", "ub"] }],
    recipients: makePlan().recipients.map((recipient, index) => ({
      ...recipient,
      target: { tank: index === 0 ? 60 : 40, apc: 1 },
      channels: {
        carried: {},
        prepositioned: { tank: index === 0 ? 60 : 40, apc: 1 },
        airlift: {},
      },
    })),
  });
  const multi = makeState(multiPlan);
  assert.equal(multi.reforger!.depots.s1!.models.tank!.initial, 60);
  assert.equal(multi.reforger!.depots.s2!.models.tank!.initial, 30);
  assert.equal(multi.reforger!.depots.s3!.models.tank!.initial, 30);
  assert.equal(multi.reforger!.depots.s1!.models.apc!.initial, 1);
  assert.equal(multi.reforger!.depots.s2!.models.apc!.initial, 1);
  const multiDone = runRounds(multi, (s) => mobilizationReferee(s), 44);
  assert.equal(multiDone.reforger!.recipients.ua!.issued.tank, 60);
  assert.equal(multiDone.reforger!.recipients.ua!.issued.apc, 1);
  assert.equal(multiDone.reforger!.recipients.ub!.issued.tank, 40);
  assert.equal(multiDone.reforger!.recipients.ub!.issued.apc, 1);
  assert.equal(depotRemaining(multiDone, "tank"), 20);
  assert.equal(depotRemaining(multiDone, "apc"), 0);
  assertConservation(multiDone);
});

test("1.3 换装中受袭与已发战损分账：各再领 30，最终实有 65 与 70", () => {
  const plan = makePlan({
    coverageBasisPoints: 10000,
    sites: makePlan().sites.slice(0, 2).map((site) => ({ ...site, weight: 1 })),
    groups: [{ groupId: "g", side: "blue", siteIds: ["s1", "s2"], recipientIds: ["ua", "ub"] }],
    recipients: makePlan().recipients.map((recipient) => ({
      ...recipient,
      arrivalHour: 0,
      refitEndHour: 10,
      assemblyHour: 12,
      availableHour: 12,
      airliftDeliveryHour: 12,
      target: { tank: 100 },
      channels: { carried: {}, prepositioned: { tank: 100 }, airlift: {} },
    })),
  });
  const state = makeState(plan);
  assert.equal(state.reforger!.depots.s1!.models.tank!.initial, 100);
  assert.equal(state.reforger!.depots.s2!.models.tank!.initial, 100);
  const round0 = mobilizationReferee(state, {
    events: [
      // Fires at H+4 after 40 each have been issued and stock is 60 per depot.
      {
        eventId: "destroy-s1",
        type: "depotDamage",
        side: "red",
        depotId: "s1",
        effectiveHour: 4,
        sourceRef: "ruling-hit",
        rulingRef: "ruling-hit",
        rulingVersion: 1,
        damageRateBps: 10000,
        basis: "test",
      },
    ],
    worksheet: {
      rulings: [{ rulingId: "ruling-hit", basis: "test", phase: "3C", ruleClause: "test", adoptedValue: {} }],
    },
  });
  const current0 = runRound(state, round0).result.candidateState;
  assert.equal(current0.reforger!.recipients.ua!.issued.tank, 40);
  assert.equal(current0.reforger!.recipients.ua!.issued.tank, current0.reforger!.recipients.ub!.issued.tank);
  assert.equal(current0.reforger!.depots.s1!.models.tank!.destroyed, 60);
  assert.equal(depotRemaining(current0, "tank"), 60);
  const round1Ref = mobilizationReferee(current0, {
    events: [
      {
        eventId: "loss-5",
        startHour: 5,
        endHour: 5,
        effectiveHour: 5,
        effects: [{ effectId: "loss-5-e", type: "loss", unitId: "ua", equipment: { tank: 5 } }],
      },
    ],
  });
  const current1 = runRound(current0, round1Ref).result.candidateState;
  const final = runRounds(current1, (s) => mobilizationReferee(s), 16);
  assert.equal(final.reforger!.recipients.ua!.issued.tank, 70);
  assert.equal(final.reforger!.recipients.ub!.issued.tank, 70);
  assert.equal(final.units.ua!.equipment.tank, 65);
  assert.equal(final.units.ub!.equipment.tank, 70);
  assert.equal(depotRemaining(final, "tank"), 0);
  assertConservation(final);
});

test("2.3 计划校验：坏坐标、重复分组、负库存、时限反转、缺失型号与版本", () => {
  assert.throws(
    () => makeState(makePlan({ sites: makePlan().sites.map((site, i) => (i === 0 ? { ...site, location: { lat: 200, lon: 9 } } : site)) })),
    (error: unknown) => error instanceof TrialError,
  );
  assert.throws(
    () => makeState(makePlan({ groups: [makePlan().groups[0]!, makePlan().groups[0]!] })),
    (error: unknown) => error instanceof TrialError,
  );
  assert.throws(
    () => makeState(makePlan({ recipients: makePlan().recipients.map((r, i) => (i === 0 ? { ...r, target: { tank: -1 } } : r)) })),
    (error: unknown) => error instanceof TrialError,
  );
  assert.throws(
    () => makeState(makePlan({ recipients: makePlan().recipients.map((r, i) => (i === 0 ? { ...r, assemblyHour: 1 } : r)) })),
    (error: unknown) => error instanceof TrialError,
  );
  assert.throws(
    () => makeState(makePlan({ modelClassification: {} })),
    (error: unknown) => error instanceof TrialError,
  );
  assert.throws(
    () => makeState(makePlan({ planVersion: "" })),
    (error: unknown) => error instanceof TrialError,
  );
});
