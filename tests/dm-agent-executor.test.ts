import test from "node:test";
import assert from "node:assert/strict";
import type { SeatId } from "../src/model/types.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import type { SeatAgentConfig } from "../src/runtime/agent-config.js";
import type { SeatModel, SeatModelContext, SeatModelReply } from "../src/runtime/agent-model.js";
import { createOfflineSeatModel } from "../src/runtime/agent-model.js";
import { RuntimeError } from "../src/runtime/errors.js";
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

function setupAgentRuntime(prefix: string) {
  const env = setupRuntime(prefix, { withIntel: true });
  let service = env.getService();
  let host = service.authenticate(TOKENS.host);
  const tokens: Partial<Record<SeatId, string>> = {};
  for (const seat of SEAT_IDS) {
    const token = `agent-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `assign-agent-${seat}`,
      participantId: `agent-${seat.replace(":", "-")}`,
      displayName: `AI ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    tokens[seat] = token;
  }
  service.openRound(host, {
    operationId: "open-agent",
    reconRules: RECON_RULES,
    reconDeadlineHour: 0.25,
  });
  const configs: SeatAgentConfig[] = SEAT_IDS.map((seat) => ({
    seat,
    participantId: `agent-${seat.replace(":", "-")}`,
    token: tokens[seat]!,
  }));
  return {
    env,
    tokens,
    configs,
    getService: () => service,
    getHost: () => host,
    setService: (next: typeof service) => {
      service = next;
      host = next.authenticate(TOKENS.host);
    },
  };
}

test("全席离线执行器完成两次研判、友席回复、重启幂等并推进到下一轮恢复待办", async () => {
  const ctx = setupAgentRuntime("dm-agent-executor");
  let service = ctx.getService();
  let host = ctx.getHost();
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
  assert.equal(reconRun.counts.seats, SEAT_IDS.length);
  assert.equal(reconRun.results.every((item) => item.status === "completed"), true);
  assert.equal(reconRun.metrics.maxConcurrentModelCalls <= 2, true);
  assert.equal(reconRun.metrics.modelCalls > 0, true);
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 0);

  const round0 = service.store.readRound(0)!;
  const letters = round0.letters ?? [];
  const firstContact = letters.find(
    (item) =>
      item.fromSeat === "blue:fulda" &&
      item.toSeat === "blue:hq" &&
      item.requiresReply &&
      item.kind === "todo",
  );
  assert.ok(firstContact);
  const friendlyReply = letters.find((item) => item.replyTo === firstContact.letterId);
  assert.ok(friendlyReply);
  assert.equal(friendlyReply.fromSeat, "blue:hq");
  assert.equal(friendlyReply.toSeat, "blue:fulda");
  assert.equal(
    letters.some((item) => item.fromSeat.startsWith("red:") && item.toSeat.startsWith("blue:")),
    false,
  );
  const reconRecords = Object.values(round0.intake).filter((item) => item.stage === "recon");
  assert.equal(reconRecords.length, SEAT_IDS.length);
  assert.equal(reconRecords.every((item) => item.status === "confirmed"), true);
  const check = service.getActivityStatus(host, { stage: "recon" });
  assert.equal(check.counts.completed, SEAT_IDS.length);

  // 重启后重复执行同一阶段：沿用收据与进度，不重复发信、交单或推进时钟。
  service = ctx.env.restart();
  ctx.setService(service);
  host = ctx.getHost();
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
  assert.equal(roundAfterRepeat.letters.length, letters.length);
  assert.equal(Object.keys(roundAfterRepeat.intake).length, Object.keys(round0.intake).length);
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 0);

  // 主推冻结发布侦察，全席在正式命令阶段继续通信并完成第二次研判。
  service.freezeRecon(host, { operationId: "freeze-recon" });
  const published = service.publishRecon(host, {
    operationId: "publish-recon",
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
  assert.equal(published.phase, "orders_intake");
  executor = new DeliberationExecutor({
    service,
    seats: ctx.configs,
    model,
    concurrency: 2,
    logger: ctx.env.logger,
  });
  const ordersRun = await executor.runStage({ stage: "orders" });
  assert.equal(ordersRun.results.every((item) => item.status === "completed"), true);
  const roundOrders = service.store.readRound(0)!;
  const orderRecords = Object.values(roundOrders.intake).filter((item) => item.stage === "orders");
  assert.equal(orderRecords.length, SEAT_IDS.length);
  assert.equal(orderRecords.every((item) => item.status === "confirmed"), true);
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 0);

  // 主推冻结、试算、签署并正式发布一次到 H+4。
  service.freezeOrders(host, { operationId: "freeze-orders" });
  const trial = service.runTrial(host, {
    operationId: "trial-orders",
    refereeInput: ctx.env.scenario.rounds[0]!.referee,
  });
  assert.equal(trial.status, "completed");
  service.signTrial(host, { operationId: "sign-orders" });
  const publishedRound = service.publishRound(host, { operationId: "publish-round" });
  assert.equal(publishedRound.closingHour, 4);
  assert.equal(publishedRound.clockAdvanced, true);
  assert.equal(loadPublishedCampaign(ctx.env.saveDir, { log: false }).state.hour, 4);
  const settled = service.getSeatBriefing(service.authenticate(ctx.tokens["blue:fulda"]!));
  assert.equal(settled.officialHour, 4);
  assert.equal(settled.atHour, 4);
  assert.equal(settled.previousRound?.closingHour, 4);

  // 下一轮开启后各席恢复个人未办事项、研判待办与上轮回执简报。
  const next = service.openRound(host, { operationId: "open-h4" });
  assert.equal(next.openingHour, 4);
  for (const seat of SEAT_IDS) {
    const dm = service.authenticate(ctx.tokens[seat]!);
    const context = service.getWorkContext(dm, { openingHour: 4 });
    assert.equal(context.todos.some((todo) => todo.kind === "open_item"), true);
    assert.equal(context.todos.some((todo) => todo.kind === "deliberation"), true);
    const briefing = service.getSeatBriefing(dm, { openingHour: 4 });
    assert.equal(briefing.memory.openItems.length > 0, true);
    assert.equal(briefing.previousRound?.closingHour, 4);
  }
  const nextStatus = service.getActivityStatus(host, { openingHour: 4, stage: "recon" });
  assert.equal(nextStatus.counts.seats, SEAT_IDS.length);
  assert.equal(nextStatus.counts.completed, 0);
  const logText = JSON.stringify(ctx.env.sink.records);
  assert.equal(logText.includes("离线研判"), false);
  assert.equal(logText.includes("请求总部确认"), false);
});

test("执行器限制并发与预算，等待回信时释放模型名额，换任与真人接管后停止模型", async () => {
  const ctx = setupAgentRuntime("dm-agent-executor-limits");
  const service = ctx.getService();
  const host = ctx.getHost();
  const start = Date.now();
  let secondStartedAt = 0;
  let active = 0;
  let peak = 0;
  const waitSeat: SeatId = "blue:fulda";
  const modelAdapter = (seat: SeatId): SeatModel => ({
    name: `limit-${seat}`,
    async generate(context: SeatModelContext): Promise<SeatModelReply> {
      active += 1;
      peak = Math.max(peak, active);
      if (seat === "blue:hq" && !secondStartedAt) secondStartedAt = Date.now() - start;
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (seat === waitSeat) {
          return {
            memo: "等待回信",
            complete: true,
            candidate: { id: "wait-none", kind: "none" },
            submit: true,
            wait: { afterSequence: 9999, timeoutMs: 60 },
          };
        }
        return {
          memo: "完成",
          complete: true,
          candidate: { id: `none-${seat}`, kind: "none", purpose: context.stage },
          submit: true,
        };
      } finally {
        active -= 1;
      }
    },
  });
  const seats = ctx.configs.map((config) => ({
    ...config,
    modelAdapter: modelAdapter(config.seat),
  }));
  const executor = new DeliberationExecutor({
    service,
    seats,
    concurrency: 1,
    waitTimeoutMs: 60,
  });
  const run = await executor.runStage({ stage: "recon", seats: [waitSeat, "blue:hq"] });
  assert.equal(peak, 1);
  assert.equal(run.metrics.maxConcurrentModelCalls, 1);
  assert.equal(run.metrics.waitsReleased, 1);
  const waitResult = run.results.find((item) => item.seat === waitSeat)!;
  assert.equal(waitResult.status, "wait_timeout");
  assert.equal(waitResult.waitTimeouts, 1);
  // 等待期间已释放并发名额，其他席位模型无需等待超时结束。
  assert.equal(secondStartedAt < 50, true);

  // 预算不足时停止继续调用模型。
  const budgetSeat: SeatId = "red:fulda";
  const budgetExecutor = new DeliberationExecutor({
    service,
    seats: ctx.configs.map((config) =>
      config.seat === budgetSeat
        ? {
            ...config,
            modelAdapter: {
              name: "budget",
              generate: () => ({
                send: [
                  {
                    toSeat: "red:hq" as const,
                    text: "预算测试信件",
                    requiresReply: true,
                    key: "budget-contact",
                  },
                ],
                complete: false,
              }),
            },
          }
        : config,
    ),
    maxModelCallsPerSeat: 1,
    maxCycles: 1,
  });
  const budgetRun = await budgetExecutor.runStage({
    stage: "recon",
    seats: [budgetSeat],
  });
  assert.equal(budgetRun.results[0]?.modelCalls, 1);
  assert.equal(budgetRun.metrics.budgetExhausted, true);
  assert.equal(budgetRun.results[0]?.status, "budget_exhausted");

  // 换任后旧 Agent 凭据不再有效，新真人可接管席位操作。
  const replacement = service.assignParticipant(host, {
    operationId: "replace-blue-north",
    participantId: "human-blue-north",
    displayName: "真人接任",
    kind: "human",
    role: "dm",
    seat: "blue:northag",
    credential: "human-blue-north-token",
  });
  assert.ok(replacement.credential);
  const staleConfig = ctx.configs.find((item) => item.seat === "blue:northag")!;
  const staleExecutor = new DeliberationExecutor({
    service,
    seats: [staleConfig],
    model: createOfflineSeatModel(),
  });
  const staleRun = await staleExecutor.runStage({ stage: "recon", seats: ["blue:northag"] });
  assert.equal(staleRun.results[0]?.status, "unavailable");
  assert.equal(staleRun.results[0]?.modelCalls, 0);
  const humanExecutor = new DeliberationExecutor({
    service,
    seats: [{ ...staleConfig, token: "human-blue-north-token" }],
    model: createOfflineSeatModel(),
  });
  const humanRun = await humanExecutor.runStage({ stage: "recon", seats: ["blue:northag"] });
  assert.equal(humanRun.results[0]?.status, "human_controlled");
  assert.equal(humanRun.results[0]?.modelCalls, 0);
  const humanPrincipal = service.authenticate("human-blue-north-token");
  assert.equal(
    service.completeActivity(humanPrincipal, {
      operationId: "human-complete",
      stage: "recon",
      memo: "真人直接完成研判",
    }).status,
    "completed",
  );

  // 主推接管后执行器也不再为模型席位调用模型。
  service.controlActivity(host, {
    operationId: "takeover-red-hq",
    stage: "recon",
    action: "takeover",
    seat: "red:hq",
    reason: "改为人工处理",
  });
  const takeoverExecutor = new DeliberationExecutor({
    service,
    seats: ctx.configs.filter((item) => item.seat === "red:hq"),
    model: createOfflineSeatModel(),
  });
  const takeoverRun = await takeoverExecutor.runStage({ stage: "recon", seats: ["red:hq"] });
  assert.equal(takeoverRun.results[0]?.status, "human_takeover");
  assert.equal(takeoverRun.results[0]?.modelCalls, 0);
  assert.throws(
    () =>
      service.completeActivity(service.authenticate(ctx.tokens["red:hq"]!), {
        operationId: "red-hq-model-complete",
        stage: "recon",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
});
