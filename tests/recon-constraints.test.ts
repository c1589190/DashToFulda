import test from "node:test";
import assert from "node:assert/strict";
import { executeScenarioRound, publishScenarioRecon } from "../src/campaign/service.js";
import { makeTempDir } from "./helpers.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { TrialError } from "../src/simulation/errors.js";
import { activeSubmission, buildRound, reconReferee, scenario } from "./recon-service-helpers.js";

test("正式试算继承剩余架次、决策生效时刻与侦察单位占用", () => {
  const s = scenario();
  const saveDir = makeTempDir("recon-constraints");
  initializeStore(saveDir, structuredClone(s.openingState));
  const active = activeSubmission("red:fulda", "recon-resource", {
    area: { kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 4 },
    method: "ground-recon",
    force: {
      unitIds: ["red-1st-armor"],
      air: [{ shareId: "recon-air", baseId: "red-werra-ab", sorties: 5 }],
    },
    constraints: { startHour: 0, endHour: 1.5 },
  });
  const recon = reconReferee(0, [
    {
      requestId: "recon-resource",
      status: "in-progress",
      coverage: [{ kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 1.5 }],
      executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1.5 }],
    },
  ]);
  const baseRound = buildRound(s.rounds[0]!, s.openingState, [active], recon);
  const published = publishScenarioRecon({ saveDir, round: baseRound });
  const digest = published.reconPublication.signature.digest;
  assert.equal(published.reconPublication.result.resourceSummary.effectiveAirSortiesBySide.red, 5);
  assert.deepEqual(published.reconPublication.result.resourceSummary.consumedShareIds, ["recon-air"]);

  const duplicateShareRound = structuredClone(baseRound);
  duplicateShareRound.referee.air.shares = [
    {
      shareId: "recon-air",
      side: "red",
      theater: "fulda",
      mission: "cap",
      sorties: 5,
      baseId: "red-werra-ab",
    },
  ];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: duplicateShareRound }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "DUPLICATE_ALLOCATION" &&
      error.phase === "3A" &&
      error.conflictPhase === "recon",
  );

  const earlyRound = structuredClone(baseRound);
  earlyRound.referee.ground.movements = [
    { unitId: "red-2nd-mech", to: { lon: 9.95, lat: 50.52 }, startHour: 0.5, endHour: 1 },
  ];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: earlyRound }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "BEFORE_DECISION_EFFECTIVE" &&
      error.phase === "3B",
  );

  const overlapRound = structuredClone(baseRound);
  overlapRound.referee.ground.movements = [
    { unitId: "red-1st-armor", to: { lon: 9.95, lat: 50.6 }, startHour: 1.2, endHour: 2 },
  ];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: overlapRound }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "RECON_RESOURCE_CONFLICT" &&
      error.phase === "3B" &&
      error.conflictPhase === "recon",
  );

  const overCapacity = structuredClone(baseRound);
  overCapacity.referee.air.shares = [
    {
      shareId: "formal-red",
      side: "red",
      theater: "fulda",
      mission: "cap",
      sorties: 26,
      baseId: "red-werra-ab",
    },
  ];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: overCapacity }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "SORTIE_CAPACITY_EXCEEDED" &&
      error.phase === "3A",
  );

  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.hour, 0);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
  assert.equal(loadPublishedRecon(saveDir, 0)?.publication.signature.digest, digest);

  const successRound = structuredClone(baseRound);
  successRound.referee.air.shares = [
    {
      shareId: "formal-red",
      side: "red",
      theater: "fulda",
      mission: "cap",
      sorties: 25,
      baseId: "red-werra-ab",
    },
  ];
  const outcome = executeScenarioRound({ saveDir, round: successRound });
  assert.equal(outcome.reconPublication?.signature.digest, digest);
  const air = outcome.result.phases[0].outcome;
  assert.equal(air.openingAvailableSorties?.red, 30);
  assert.equal(air.reconConsumedSorties?.red, 5);
  assert.equal(air.availableSorties.red, 25);
  assert.equal(air.allocatedEffectiveSorties.red, 25);
  assert.equal(air.balance.red, 0);
  assert.deepEqual(air.reconShareIds, ["recon-air"]);
  assert.equal(loadPublishedChain(saveDir).pointer.hour, 4);
  // 旧规格：无侦察时剩余字段保持兼容。
  const legacy = scenario();
  const legacyDir = makeTempDir("recon-legacy");
  initializeStore(legacyDir, structuredClone(legacy.openingState));
  const legacyOutcome = executeScenarioRound({ saveDir: legacyDir, round: legacy.rounds[0]! });
  assert.equal(legacyOutcome.reconPublication, undefined);
  assert.equal(legacyOutcome.result.reconDigest, undefined);
  assert.equal(legacyOutcome.result.phases[0].outcome.availableSorties.red, 30);
});


test("无新一轮侦察时继承在途占用约束正式行动", () => {
  const s = scenario();
  const saveDir = makeTempDir("recon-carry-fallback");
  initializeStore(saveDir, structuredClone(s.openingState));
  const active = activeSubmission("red:fulda", "recon-carry", {
    area: { kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 4 },
    method: "ground-recon",
    force: { unitIds: ["red-1st-armor"] },
    constraints: { startHour: 0, endHour: 5.5, allowCrossRound: true },
  });
  const round0 = buildRound(
    s.rounds[0]!,
    s.openingState,
    [active],
    reconReferee(0, [
      {
        requestId: "recon-carry",
        status: "in-progress",
        coverage: [{ kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 2 }],
        executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 5.5 }],
      },
    ]),
  );
  executeScenarioRound({ saveDir, round: round0 });
  const state = loadPublishedCampaign(saveDir, { log: false }).state;
  const round1 = structuredClone(s.rounds[1]!);
  round1.turn = 4;
  round1.referee.turn = 4;
  round1.referee.targetTurn = 8;
  round1.referee.air = {
    adjudication: {
      superiority: { fulda: "blue", northag: "red" },
      availableSorties: { red: 30, blue: 40 },
    },
    shares: [],
  };
  round1.referee.ground = {
    movements: [
      { unitId: "red-1st-armor", to: { lon: 9.95, lat: 50.6 }, startHour: 4.2, endHour: 5 },
    ],
    engagements: [],
  };
  round1.referee.strikes = [];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: round1 }),
    (error: unknown) =>
      error instanceof TrialError &&
      error.code === "RECON_RESOURCE_CONFLICT" &&
      error.phase === "3B" &&
      error.conflictPhase === "recon",
  );
  assert.equal(state.hour, 4);
  const fixed = structuredClone(round1);
  fixed.referee.ground = { movements: [], engagements: [] };
  const outcome = executeScenarioRound({ saveDir, round: fixed });
  assert.equal(outcome.reconPublication, undefined);
  assert.equal(loadPublishedChain(saveDir).pointer.hour, 8);
});
