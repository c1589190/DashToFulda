import test from "node:test";
import assert from "node:assert/strict";
import { executeScenarioRound } from "../src/campaign/service.js";
import { makeTempDir } from "./helpers.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { intelligenceQuery } from "../src/intelligence/index.js";
import { activeSubmission, buildRound, reconReferee, scenario } from "./recon-service-helpers.js";

test("跨两轮在途侦察保留占用与待报结果，第二轮续办并交付延迟报告", () => {
  const s = scenario();
  const saveDir = makeTempDir("recon-cross-round");
  initializeStore(saveDir, structuredClone(s.openingState));
  const active = activeSubmission("red:fulda", "recon-cross", {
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
        requestId: "recon-cross",
        status: "in-progress",
        coverage: [{ kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 2 }],
        executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 5.5 }],
        observations: [
          {
            observationId: "obs-cross",
            outcome: "detected",
            observedAtHour: 1,
            availableAtHour: 5,
            intelUnitId: "intel-cross-late",
            reportId: "rpt-cross-late",
            description: "延迟报告",
            estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 2 },
            targetUnitIds: ["blue-11acr"],
          },
        ],
      },
    ]),
  );
  const outcome0 = executeScenarioRound({ saveDir, round: round0 });
  const publication0 = outcome0.reconPublication!;
  assert.equal(publication0.result.tasks[0]?.status, "in-progress");
  assert.equal(publication0.result.tasks[0]?.carried?.remainingMinutes, 90);
  assert.equal(publication0.result.tasks[0]?.resourceUse.minutes, 240);
  assert.equal(publication0.result.tasks[0]?.carried?.pendingReportIds.length, 1);
  assert.equal(publication0.deliveryLog.length, 0);
  const state0 = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(state0.hour, 4);
  assert.equal(state0.recon?.ongoingTasks.length, 1);
  assert.equal(state0.recon?.ongoingTasks[0]?.remainingMinutes, 90);
  assert.equal(state0.recon?.ongoingTasks[0]?.expiresAtHour, 5.5);
  assert.equal(
    intelligenceQuery(state0, { side: "red", seat: "red:fulda", atHour: 4 }).reports.length,
    0,
  );
  assert.equal(
    intelligenceQuery(state0, { side: "red", seat: "red:fulda", atHour: 5 }).reports.length,
    1,
  );

  const round1Recon = reconReferee(
    4,
    [
      {
        resumeTaskId: "recon-cross",
        status: "completed",
        coverage: [{ kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 4 }],
      },
    ],
    { deadlineHour: 5, decisionEffectiveHour: 5 },
  );
  const round1 = buildRound(s.rounds[1]!, state0, [], round1Recon);
  const outcome1 = executeScenarioRound({ saveDir, round: round1 });
  const publication1 = outcome1.reconPublication!;
  assert.equal(publication1.result.tasks[0]?.status, "completed");
  assert.equal(publication1.result.tasks[0]?.fromCarriedTask, true);
  assert.equal(publication1.result.resourceSummary.totalMinutes, 90);
  assert.equal(publication1.result.stateAfter.recon?.ongoingTasks.length, 0);
  assert.equal(publication1.deliveryLog.length, 1);
  assert.equal(publication1.deliveryLog[0]?.reportVersionId, "rpt-cross-late@v1");
  assert.equal(publication1.deliveryLog[0]?.deliveredAtHour, 5);
  assert.equal(publication1.deliveryLog[0]?.deliveredAt, publication1.publishedAt);

  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.pointer.hour, 8);
  assert.equal(chain.rounds.length, 2);
  for (const round of chain.rounds) {
    assert.equal(
      round.history.frozenOrders.reconDigest,
      round.history.reconPublication?.signature.digest,
    );
    assert.equal(round.history.reconDigest, round.history.reconPublication?.signature.digest);
  }
  const totalMinutes =
    chain.rounds[0]!.history.reconPublication!.result.resourceSummary.totalMinutes +
    chain.rounds[1]!.history.reconPublication!.result.resourceSummary.totalMinutes;
  assert.equal(totalMinutes, 330);
  assert.equal(
    chain.rounds[1]!.history.stateAfter.recon?.ongoingTasks.length ?? 0,
    0,
  );
  assert.deepEqual(
    (chain.rounds[1]!.history.stateAfter.intelligence?.reports ?? []).map((report) => report.id),
    (chain.rounds[0]!.history.stateAfter.intelligence?.reports ?? []).map((report) => report.id),
  );
  const finalState = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(
    intelligenceQuery(finalState, { side: "red", seat: "red:fulda", atHour: 5 }).reports.length,
    1,
  );
  assert.equal(
    intelligenceQuery(finalState, { side: "blue", seat: "blue:fulda", atHour: 5 }).reports.length,
    0,
  );
  assert.equal(loadPublishedRecon(saveDir, 0)?.publication.signature.digest, publication0.signature.digest);
  assert.equal(loadPublishedRecon(saveDir, 4)?.publication.signature.digest, publication1.signature.digest);
});

