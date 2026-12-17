import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { executeScenarioRound, publishScenarioRecon } from "../src/campaign/service.js";
import { Logger } from "../src/logging/index.js";
import { MemorySink, makeTempDir } from "./helpers.js";
import { loadScenario } from "../src/scenario/index.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { commitTrial } from "../src/storage/commit.js";
import { intelligenceQuery } from "../src/intelligence/index.js";
import { ReconError } from "../src/reconnaissance/index.js";
import { TrialError } from "../src/simulation/errors.js";
import { activeSubmission, baseTaskFields, buildRound, reconReferee, scenario } from "./recon-service-helpers.js";

test("侦察发布中断可恢复，重试取回原收据且正式试算失败不重算不重复消耗", () => {
  const s = scenario();
  const saveDir = makeTempDir("recon-publish");
  initializeStore(saveDir, structuredClone(s.openingState));
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const active = activeSubmission("red:fulda", "recon-r0-red", baseTaskFields());
  const recon = reconReferee(0, [
    {
      requestId: "recon-r0-red",
      status: "completed",
      coverage: [{ kind: "point", point: { lon: 9.93, lat: 50.58 } }],
      executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1 }],
      observations: [
        {
          observationId: "obs-r0",
          outcome: "identified",
          observedAtHour: 0.5,
          intelUnitId: "intel-r0",
          reportId: "rpt-r0",
          description: "发现蓝方装骑团",
          estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 2 },
          targetUnitIds: ["blue-11acr"],
          privateNote: "PRIVATE_OBS_NOTE",
        },
      ],
    },
  ], { privateGuidance: "PRIVATE_RECON_GUIDANCE" });
  const round = buildRound(s.rounds[0]!, s.openingState, [active], recon);
  const signer = { id: "gm-test", role: "gm" };
  const fixedNow = () => "2026-12-18T00:00:00.000Z";

  assert.throws(
    () =>
      publishScenarioRecon({
        saveDir,
        round,
        logger,
        gmSigner: signer,
        now: fixedNow,
        reconFaultInjector: (stage) => {
          if (stage === "after-recon-node") throw new Error("simulated crash");
        },
      }),
    (error: unknown) =>
      error instanceof ReconError && error.code === "RECON_PUBLISH_INTERRUPTED",
  );
  assert.equal(loadPublishedRecon(saveDir, 0), null);
  const interrupted = loadPublishedCampaign(saveDir, { log: false });
  assert.equal(interrupted.state.hour, 0);
  assert.equal(interrupted.recovery.orphanFiles.some((file) => file.startsWith("recon/nodes/")), true);
  const published = publishScenarioRecon({
    saveDir,
    round,
    logger,
    gmSigner: signer,
    now: fixedNow,
  });
  assert.equal(published.status, "published");
  const digest = published.reconPublication.signature.digest;
  assert.equal(published.reconPublication.requestDigest.length > 0, true);
  const again = publishScenarioRecon({
    saveDir,
    round,
    logger,
    gmSigner: signer,
    now: () => "2026-12-18T00:01:00.000Z",
  });
  assert.equal(again.status, "recovered");
  assert.equal(again.reconPublication.signature.digest, digest);
  assert.equal(again.reconPublication.publishedAt, "2026-12-18T00:00:00.000Z");

  const changed = structuredClone(round);
  changed.recon!.referee.tasks[0]!.observations![0]!.description = "改写结果";
  assert.throws(
    () => publishScenarioRecon({ saveDir, round: changed, logger, gmSigner: signer }),
    (error: unknown) =>
      error instanceof ReconError && error.code === "RECON_ALREADY_PUBLISHED",
  );

  // 正式试算失败：发布节点和正式状态保持不变。
  const failing = structuredClone(round);
  failing.referee.ground.movements = [
    { unitId: "blue-11acr", to: { lon: 9.7, lat: 50.6 }, startHour: 1, endHour: 2 },
    { unitId: "blue-11acr", to: { lon: 9.8, lat: 50.6 }, startHour: 1, endHour: 2 },
  ];
  assert.throws(
    () => executeScenarioRound({ saveDir, round: failing, logger }),
    (error: unknown) => error instanceof TrialError && error.code === "DUPLICATE_MOVEMENT",
  );
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.hour, 0);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
  const afterFailure = loadPublishedRecon(saveDir, 0)!;
  assert.equal(afterFailure.publication.signature.digest, digest);
  assert.equal(afterFailure.publication.result.deliveries.length, 1);

  const outcome = executeScenarioRound({ saveDir, round, logger, gmSigner: signer });
  assert.equal(outcome.reconPublication?.signature.digest, digest);
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds.length, 1);
  assert.equal(chain.pointer.hour, 4);
  const history = chain.rounds[0]!.history;
  assert.equal(history.reconDigest, digest);
  assert.equal(history.reconPublication?.signature.digest, digest);
  assert.equal(history.frozenOrders.reconDigest, digest);
  assert.equal(history.stateAfter.intelligence?.reports.length, 1);
  assert.equal(history.stateAfter.intelligence?.reports[0]?.id, "rpt-r0@v1");
  assert.equal(history.reconPublication?.deliveryLog.length, 1);
  assert.equal(
    history.reconPublication?.deliveryLog[0]?.deliveredAt,
    "2026-12-18T00:00:00.000Z",
  );
  const red = intelligenceQuery(history.stateAfter, {
    side: "red",
    seat: "red:fulda",
    atHour: 1,
  });
  assert.equal(red.reports.length, 1);
  assert.equal(red.units[0]?.id, "intel-r0");
  const blue = intelligenceQuery(history.stateAfter, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 1,
  });
  assert.equal(blue.reports.length, 0);

  // 同一正式结果重复提交不重复推进。
  const duplicate = commitTrial({
    saveDir,
    result: outcome.result,
    signature: outcome.signature,
    frozenOrders: outcome.frozenOrders,
    refereeInput: round.referee,
    reconPublication: outcome.reconPublication!,
    logger,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 1);

  const logText = JSON.stringify(sink.records);
  assert.equal(logText.includes("PRIVATE_OBS_NOTE"), false);
  assert.equal(logText.includes("PRIVATE_RECON_GUIDANCE"), false);
  assert.equal(logText.includes("blue-11acr"), false);
  assert.equal(logText.includes("PRIVATE_ORDER"), false);
  assert.equal(sink.records.some((record) => record.event === "recon.recovered"), true);
  assert.equal(sink.records.some((record) => record.event === "recon.published"), true);
  assert.equal(sink.records.some((record) => record.event === "recon.publish_failed"), true);
});

test("侦察日志失败不阻断已发布节点，正式签署与提交保持可恢复", () => {
  const s = scenario();
  const saveDir = makeTempDir("recon-log-failure");
  initializeStore(saveDir, structuredClone(s.openingState));
  const failingSink = {
    write: () => ({ ok: false as const, errorCode: "LOG_WRITE_FAILED" as const }),
  };
  const logger = new Logger({ sink: failingSink, level: "info" });
  const active = activeSubmission("red:fulda", "recon-log", baseTaskFields());
  const round = buildRound(
    s.rounds[0]!,
    s.openingState,
    [active],
    reconReferee(0, [
      {
        requestId: "recon-log",
        status: "completed",
        coverage: [{ kind: "point", point: { lon: 9.93, lat: 50.58 } }],
        executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1 }],
      },
    ]),
  );
  const published = publishScenarioRecon({ saveDir, round, logger });
  assert.equal(published.reconPublication.result.tasks[0]?.status, "completed");
  assert.equal(loadPublishedRecon(saveDir, 0)?.publication.signature.digest, published.reconPublication.signature.digest);
  const outcome = executeScenarioRound({ saveDir, round, logger });
  assert.equal(outcome.commit.clockAdvanced, true);
  assert.equal(
    outcome.diagnostics.some((item) => item.errorCode === "LOG_WRITE_FAILED"),
    true,
  );
  assert.equal(loadPublishedChain(saveDir).pointer.hour, 4);
});
