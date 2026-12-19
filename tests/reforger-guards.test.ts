import test from "node:test";
import assert from "node:assert/strict";
import { buildMobilizationState, mobilizationReferee } from "./mobilization-helpers.js";
import { attachReforgerPlan } from "../src/reforger/plan.js";
import { startMobilizationPlan } from "../src/mobilization/start.js";
import { reforgerGateAt } from "../src/reforger/guards.js";
import { deployFormationNode } from "../src/deployment/state-ops.js";
import { validateSingleOrder, freezeOrders } from "../src/orders/freeze.js";
import { activeSeats } from "../src/model/types.js";
import { TrialError } from "../src/simulation/errors.js";
import { makePlan, ordersWithActions, runRound } from "./reforger-helpers.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";

function singleUnitPlan(options: { withMobilization?: boolean } = {}) {
  const base = makePlan();
  return {
    ...base,
    modelClassification: { tank: "prepositioned" },
    recipients: [
      {
        ...base.recipients[0]!,
        unitId: "ua",
        target: { tank: 260 },
        channels: { carried: {}, prepositioned: { tank: 260 }, airlift: {} },
        arrivalHour: 48,
        refitEndHour: 72,
        assemblyHour: 96,
        availableHour: 96,
        airliftDeliveryHour: 96,
      },
    ],
    groups: [{ groupId: "g", side: "blue", siteIds: ["s1", "s2", "s3", "s4", "s5"], recipientIds: ["ua"] }],
  };
}

function buildState(withMobilization: boolean) {
  const plan = singleUnitPlan();
  const mobility: MobilizationPlan | undefined = withMobilization
    ? {
        planId: "mob-ua",
        planVersion: "mob-test-v1",
        motherId: "ua",
        nodeId: "ua",
        side: "blue",
        approval: "approved",
        configStatus: "pending",
        orderedHour: null,
        arrived: { personnel: 100, equipment: {} },
        target: { personnel: 148, equipment: {} },
        normalHours: 48,
      }
    : undefined;
  const state = buildMobilizationState({
    campaignId: "reforger-guards",
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "blue-command", parent_id: "theater", side: "blue", personnel: 0 },
      { id: "ua", parent_id: "blue-command", side: "blue", personnel: 100 },
      { id: "ua-child", parent_id: "ua", side: "blue", personnel: 10 },
      { id: "ally", parent_id: "blue-command", side: "blue", personnel: 100 },
    ],
    deployments: [{ id: "ally", formationNodeId: "ally", side: "blue" }],
    ...(mobility ? { plan: mobility } : {}),
  });
  attachReforgerPlan(state, plan);
  return state;
}

function stepTo(state: ReturnType<typeof buildState>, toHour: number, activations?: unknown[]) {
  let current = state;
  while (current.hour < toHour) {
    const referee = mobilizationReferee(current, activations && current.hour === 72 ? { activations } : {});
    const { result } = runRound(current, referee, { trialId: `g-${current.hour}` });
    current = result.candidateState;
  }
  return current;
}

test("3.3 第四步兵师 H+48/60/72/96/120 的库存、换装、动员与行动许可", () => {
  let state = buildState(false);
  assert.equal(state.reforger!.recipients.ua!.issued.tank ?? 0, 0);
  state = stepTo(state, 48);
  assert.equal(state.units.ua?.personnel, 110);
  assert.equal(state.units.ua?.equipment.tank ?? 0, 0);
  state = stepTo(state, 60);
  assert.equal(state.reforger!.recipients.ua!.issued.tank, 130);
  assert.equal(state.units.ua!.equipment.tank, 130);
  assert.equal(state.units.ua!.equipment.tank, 130);
  // Refit period: direct command, transfer, split, move and attack are blocked.
  const commandCandidate = {
    id: "cmd-60",
    campaignId: state.campaignId,
    turn: 60,
    seat: "blue:hq" as const,
    kind: "command" as const,
    units: ["ua"],
    preparedBy: { id: "dm-blue-hq", role: "dm" as const, seat: "blue:hq" as const },
  };
  assert.throws(() => validateSingleOrder(commandCandidate, state), { code: "REFORGER_NOT_READY" });
  const transferCandidate = {
    ...commandCandidate,
    id: "transfer-60",
    kind: "transfer" as const,
    units: [],
    transfer: { nodeId: "ua", toSeat: "blue:fulda" as const },
  };
  assert.throws(() => validateSingleOrder(transferCandidate, state), { code: "REFORGER_NOT_READY" });
  const candidates = activeSeats(state.formations).map((seat) => ({
    id: `freeze-${seat}`,
    campaignId: state.campaignId,
    turn: state.hour,
    seat,
    kind: seat === "blue:hq" ? ("command" as const) : ("hold" as const),
    ...(seat === "blue:hq" ? { units: ["ua"] } : { units: [] }),
    preparedBy: { id: `dm-${seat}`, role: "dm" as const, seat },
  }));
  assert.throws(
    () =>
      freezeOrders({
        campaignId: state.campaignId,
        turn: state.hour,
        candidates,
        confirmations: candidates.map((candidate) => ({
          candidateId: candidate.id,
          confirmedBy: candidate.preparedBy,
          decision: "confirm" as const,
        })),
        tree: state.formations,
        assignments: state.commandAssignments,
        state,
      }),
    { code: "REFORGER_NOT_READY" },
  );
  assert.throws(
    () => deployFormationNode(state, { nodeId: "ua-child", location: { lon: 9.1, lat: 50.1 } }),
    { code: "REFORGER_NOT_READY" },
  );
  const moveReferee = mobilizationReferee(state);
  moveReferee.ground.movements = [
    { unitId: "ua", to: { lon: 9.2, lat: 50.2 }, startHour: 61, endHour: 62 },
  ];
  assert.throws(() => runRound(state, moveReferee), (error: unknown) =>
    error instanceof TrialError && error.code === "INVALID_REFEREE_INPUT",
  );
  const eventMoveReferee = mobilizationReferee(state, {
    events: [
      {
        eventId: "forced-move",
        startHour: 61,
        endHour: 62,
        effectiveHour: 61,
        effects: [{ effectId: "forced-move-e", type: "move", unitId: "ua", location: { lon: 9.2, lat: 50.2 } }],
      },
    ],
  });
  assert.throws(() => runRound(state, eventMoveReferee), (error: unknown) =>
    error instanceof TrialError && error.code === "INVALID_REFEREE_INPUT",
  );

  state = stepTo(state, 72);
  assert.equal(state.reforger!.recipients.ua!.issued.tank, 260);
  assert.equal(state.reforger!.recipients.ua!.refitComplete, true);
  assert.equal(state.reforger!.recipients.ua!.segments.tank!.quota, 260);
  assert.equal(startMobilizationPlan(state, { planId: "missing" }, 72)[0]?.status, "ignored");
  state = stepTo(state, 96);
  const allowed = {
    ...commandCandidate,
    id: "cmd-96",
    turn: 96,
  };
  const restored = { ...state, hour: 96, commandAssignments: { ...state.commandAssignments, ua: "blue:hq" as const } };
  validateSingleOrder(allowed, restored);
  assert.equal(restored.reforger!.recipients.ua!.issued.tank, 260);
  state = stepTo(state, 120);
  assert.equal(state.reforger!.recipients.ua!.issued.tank, 260);
});

test("3.3 换装期满才可动员，缺装按时结束，必要动员完成前不得行动", () => {
  let state = buildState(true);
  state = stepTo(state, 60);
  assert.throws(
    () => startMobilizationPlan(state, { planId: "mob-ua" }, 60),
    (error: unknown) =>
      error instanceof TrialError && (error.details?.refitEndHour === 72 || /换装/.test(error.message)),
  );
  state = stepTo(state, 72);
  // Explicit activation at H+72 is accepted; round H+72-76 must count only after refit end.
  const started = startMobilizationPlan(state, { planId: "mob-ua" }, 72);
  assert.equal(started[0]?.status, "activated");
  state = stepTo(state, 96, [{ planId: "mob-ua", hour: 72 }]);
  assert.equal(state.reforger!.recipients.ua!.issued.tank, 260);
  assert.equal(state.units.ua!.personnel > 100, true);
  // Required mobilization normalHours 48 started at H+72 completes at H+120.
  const blocked = mobilizationReferee(state);
  blocked.ground.movements = [
    { unitId: "ua", to: { lon: 9.2, lat: 50.2 }, startHour: 97, endHour: 98 },
  ];
  assert.throws(() => runRound(state, blocked), (error: unknown) =>
    error instanceof TrialError && (error.details?.reason === "reforger-mobilization" || error.code === "INVALID_REFEREE_INPUT"),
  );
  const final = stepTo(state, 120);
  assert.equal(reforgerGateAt(final, final.reforger!.recipients.ua!, 120).allowed, true);
  const allowedReferee = mobilizationReferee(final);
  allowedReferee.ground.movements = [
    { unitId: "ua", to: { lon: 9.2, lat: 50.2 }, startHour: 121, endHour: 122 },
  ];
  const moved = runRound(final, allowedReferee).result.candidateState;
  assert.deepEqual(moved.units.ua!.location, { lon: 9.2, lat: 50.2 });
  assert.equal(moved.reforger!.recipients.ua!.issued.tank, 260);
});

test("3.3 换装期不计动员工时：orderedHour=0 的计划从 H+72 起算", () => {
  const state = buildState(true);
  const plan = state.mobilization!.plans[0]!;
  plan.orderedHour = 0;
  const node = state.mobilization!.nodes.ua!;
  node.status = "active";
  node.firstStartedHour = 0;
  node.expectedCompletionHour = 48;
  const at68 = stepTo(state, 68);
  assert.equal(at68.mobilization!.nodes.ua!.effectiveSeconds, 0);
  assert.equal(at68.mobilization!.nodes.ua!.firstStartedHour, 72);
  const at76 = stepTo(at68, 76);
  assert.equal(at76.mobilization!.nodes.ua!.effectiveSeconds, 4 * 3600);
  assert.equal(at76.mobilization!.nodes.ua!.firstStartedHour, 72);
});
