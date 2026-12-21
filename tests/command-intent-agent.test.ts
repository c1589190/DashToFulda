import test from "node:test";
import assert from "node:assert/strict";
import type { SeatId } from "../src/model/types.js";
import { FIXTURE_SEATS as SEAT_IDS } from "./fixture-scenario.js";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import { createOfflineSeatModel } from "../src/runtime/agent-model.js";
import type { SeatAgentConfig } from "../src/runtime/agent-config.js";
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

function setupAgentRuntime(prefix: string) {
  const env = setupRuntime(prefix);
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const tokens: Partial<Record<SeatId, string>> = {};
  for (const seat of SEAT_IDS) {
    const token = `intent-agent-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `intent-assign-${seat}`,
      participantId: `intent-agent-${seat.replace(":", "-")}`,
      displayName: `AI ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    tokens[seat] = token;
  }
  service.openRound(host, {
    operationId: "intent-agent-open",
    reconRules: RECON_RULES,
    reconDeadlineHour: 0.25,
  });
  const configs: SeatAgentConfig[] = SEAT_IDS.map((seat) => ({
    seat,
    token: tokens[seat]!,
  }));
  return {
    env,
    tokens,
    configs,
    getService: () => service,
    restart: () => {
      service = env.restart();
      return service;
    },
  };
}

test("DM Agent 两阶段候选输出接入命令意图链路，原话/候选/确认版本一致且重启幂等", async () => {
  const ctx = setupAgentRuntime("command-intent-agent");
  let service = ctx.getService();
  let host = service.authenticate(TOKENS.host);
  const model = createOfflineSeatModel();
  let executor = new DeliberationExecutor({
    service,
    seats: ctx.configs,
    model,
    concurrency: 2,
    waitTimeoutMs: 50,
    logger: ctx.env.logger,
  });
  const reconRun = await executor.runStage({ stage: "recon" });
  assert.equal(reconRun.results.every((item) => item.status === "completed"), true);
  const round = service.store.readRound(0)!;
  const reconIntents = Object.values(round.commandInterpretations ?? {}).filter(
    (item) => item.stage === "recon",
  );
  assert.equal(reconIntents.length, SEAT_IDS.length);
  for (const intent of reconIntents) {
    assert.equal(intent.status, "confirmed");
    assert.equal(intent.source, "dm_agent");
    assert.equal((intent.originalText ?? "").length > 0, true);
    assert.equal(intent.submittedBy.participantKind, "agent");
    assert.equal(intent.confirmation?.intentVersion, intent.currentVersion);
    assert.equal(intent.confirmation?.contentDigest, intent.contentDigest);
    const intake = round.intake[intent.intakeId!]!;
    assert.equal(intake.status, "confirmed");
    assert.equal(intake.confirmation?.candidateVersion, intent.intakeVersion);
    assert.equal(intake.confirmation?.contentDigest, intent.intakeContentDigest);
    const version = intent.versions.find((item) => item.version === intent.currentVersion)!;
    const currentIntake = intake.versions.find((item) => item.version === intake.currentVersion)!;
    assert.equal(currentIntake.contentDigest, version.intakeContentDigest);
    assert.deepEqual(currentIntake.candidate, version.candidate);
    assert.equal(
      (currentIntake.candidate as { preparedBy?: { id?: string } }).preparedBy?.id,
      intent.submittedBy.participantId,
    );
  }

  // 重启后重跑同一阶段：不重复创建意图、不改动原话与确认版本。
  service = ctx.restart();
  host = service.authenticate(TOKENS.host);
  executor = new DeliberationExecutor({
    service,
    seats: ctx.configs,
    model,
    concurrency: 2,
    logger: ctx.env.logger,
  });
  const repeat = await executor.runStage({ stage: "recon" });
  assert.equal(repeat.results.every((item) => item.status === "completed"), true);
  assert.equal(repeat.metrics.modelCalls, 0);
  const roundAfterRepeat = service.store.readRound(0)!;
  assert.equal(
    Object.values(roundAfterRepeat.commandInterpretations ?? {}).filter(
      (item) => item.stage === "recon",
    ).length,
    SEAT_IDS.length,
  );
  assert.deepEqual(
    Object.values(roundAfterRepeat.commandInterpretations ?? {})
      .map((item) => [item.intentId, item.originalText, item.currentVersion])
      .sort(),
    reconIntents.map((item) => [item.intentId, item.originalText, item.currentVersion]).sort(),
  );
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 0);

  // 正式命令阶段同样走意图链路。
  service.freezeRecon(host, { operationId: "intent-agent-freeze-recon" });
  service.publishRecon(host, {
    operationId: "intent-agent-publish-recon",
    referee: {
      turn: 0,
      targetTurn: 4,
      synthetic: true,
      deadlineHour: 0.25,
      decisionEffectiveHour: 0.25,
      rules: RECON_RULES,
      tasks: [],
    },
  });
  executor = new DeliberationExecutor({
    service,
    seats: ctx.configs,
    model,
    concurrency: 2,
    logger: ctx.env.logger,
  });
  const ordersRun = await executor.runStage({ stage: "orders" });
  assert.equal(ordersRun.results.every((item) => item.status === "completed"), true);
  const orderRound = service.store.readRound(0)!;
  const orderIntents = Object.values(orderRound.commandInterpretations ?? {}).filter(
    (item) => item.stage === "orders",
  );
  assert.equal(orderIntents.length, SEAT_IDS.length);
  assert.equal(orderIntents.every((item) => item.source === "dm_agent"), true);
  assert.equal(orderIntents.every((item) => item.status === "confirmed"), true);
  assert.equal(orderIntents.every((item) => (item.originalText ?? "").length > 0), true);
  for (const intent of orderIntents) {
    const intake = orderRound.intake[intent.intakeId!]!;
    const version = intent.versions.find((item) => item.version === intent.currentVersion)!;
    const currentIntake = intake.versions.find((item) => item.version === intake.currentVersion)!;
    assert.deepEqual(currentIntake.candidate, version.candidate);
    assert.equal(intake.confirmation?.contentDigest, version.intakeContentDigest);
  }
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 0);
});

test("GA 预置意图可由 DM Agent 人工确认，保留原话且不新建重复意图", async () => {
  const ctx = setupAgentRuntime("command-intent-agent-confirm");
  const service = ctx.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "intent-agent-delegate",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  const ga = service.authenticate(TOKENS.ga);
  const submitted = await service.submitCommandIntent(ga, {
    operationId: "intent-agent-ga-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "GA 代录原话：蓝方富尔达本轮不主动侦察",
    candidate: { kind: "none" },
  });
  assert.equal(submitted.status, "awaiting_confirmation");
  const beforeCount = Object.keys(service.store.readRound(0)!.commandInterpretations ?? {}).length;
  const executor = new DeliberationExecutor({
    service,
    seats: ctx.configs.filter((item) => item.seat === "blue:fulda"),
    model: {
      generate(context) {
        const current = (context.briefing as {
          currentAction?: { status: string; contentDigest?: string };
        }).currentAction;
        assert.equal(current?.status, "awaiting_confirmation");
        return {
          complete: true,
          memo: "已核对 GA 草稿",
          confirmDigest: current?.contentDigest,
        };
      },
    },
  });
  const run = await executor.runStage({ stage: "recon", seats: ["blue:fulda"] });
  assert.equal(run.counts.completed, 1);
  assert.equal(run.results[0]?.confirmed, 1);
  const round = service.store.readRound(0)!;
  const intents = Object.values(round.commandInterpretations ?? {});
  assert.equal(intents.length, beforeCount);
  assert.equal(intents[0]?.status, "confirmed");
  assert.equal(intents[0]?.originalText, "GA 代录原话：蓝方富尔达本轮不主动侦察");
  assert.equal(intents[0]?.source, "ga");
  const intake = round.intake[intents[0]!.intakeId!]!;
  assert.equal(intake.status, "confirmed");
  assert.equal(intake.confirmation?.contentDigest, intents[0]?.intakeContentDigest);
  assert.equal(
    (intake.versions.find((item) => item.version === intake.currentVersion)?.candidate as
      | Record<string, unknown>
      | undefined)?.kind,
    "none",
  );
});
