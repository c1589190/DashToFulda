import test from "node:test";
import assert from "node:assert/strict";
import type { SeatId } from "../src/model/types.js";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import type { SeatAgentConfig } from "../src/runtime/agent-config.js";
import type { SeatModel, SeatModelReply } from "../src/runtime/agent-model.js";
import { FIXTURE_SEATS } from "./fixture-scenario.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

test("群聊按需唤醒：普通消息不触发，@ 与引用只唤醒目标席位", async () => {
  const env = setupRuntime("dm-agent-chat-wake", { seats: false });
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const blueSeats: SeatId[] = ["blue:fulda", "blue:hq", "blue:northag"];
  const configs: SeatAgentConfig[] = [];
  for (const seat of blueSeats) {
    const token = `chat-wake-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `assign-${seat}`,
      participantId: `agent-${seat.replace(":", "-")}`,
      displayName: `AI ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    configs.push({ seat, token });
  }
  const humanSouthToken = "chat-wake-human-south-token";
  service.assignParticipant(host, {
    operationId: "assign-human-south",
    participantId: "human-blue-south",
    displayName: "真人南德指挥",
    kind: "human",
    role: "dm",
    seat: "blue:south",
    credential: humanSouthToken,
  });
  service.openRound(host, { operationId: "open-wake", reconRules: RECON_RULES });
  const calls = new Map<SeatId, number>();
  const model = (seat: SeatId): SeatModel => ({
    name: `wake-${seat}`,
    generate(context): SeatModelReply {
      calls.set(seat, (calls.get(seat) ?? 0) + 1);
      if (context.mode === "deliberate") return { complete: true };
      if (context.chat.mentioned) {
        const hit = [...context.chat.recent].reverse().find((item) => item.mentions.includes(seat));
        return {
          complete: true,
          chat: [
            {
              text: `${seat} 已响应点名`,
              ...(hit ? { replyTo: hit.messageId } : {}),
              key: `wake-${seat}-${hit?.messageId ?? "none"}`,
            },
          ],
        };
      }
      return {
        complete: true,
        candidate: { id: `none-${seat.replace(":", "-")}`, kind: "none" },
        submit: true,
      };
    },
  });
  const seats = configs.map((config) => ({ ...config, modelAdapter: model(config.seat) }));
  const initial = await new DeliberationExecutor({ service, seats, concurrency: 2 }).runStage({
    stage: "recon",
  });
  assert.equal(initial.results.every((item) => item.status === "completed"), true);
  assert.deepEqual(Object.fromEntries(calls), {
    "blue:fulda": 2,
    "blue:hq": 2,
    "blue:northag": 2,
  });
  assert.equal(initial.metrics.chatWakes, 0);

  const humanSouth = service.authenticate(humanSouthToken);
  service.chatSend(humanSouth, {
    operationId: "ordinary-message",
    seat: "blue:south",
    text: "普通情况通报，不要求回复。",
  });
  // 超过单页上限后仍须找到点名，后续普通消息也不能把点名挤出上下文。
  for (let i = 0; i < 200; i++) {
    service.chatSend(humanSouth, { operationId: `notice-${i}`, text: '普通通报' });
  }
  const mention = service.chatSend(humanSouth, {
    operationId: "mention-message",
    seat: "blue:south",
    text: "@blue:hq 请确认协同重点。",
    mentions: ["blue:hq"],
  });
  service.chatSend(humanSouth, { operationId: 'long-notice', text: '报'.repeat(9000) });
  for (const seat of blueSeats) calls.set(seat, 0);
  const wakeRun = await new DeliberationExecutor({ service, seats, concurrency: 2 }).runStage({
    stage: "recon",
  });
  assert.equal(wakeRun.metrics.modelCalls, 1);
  assert.equal(wakeRun.metrics.chatWakes, 1);
  assert.equal(wakeRun.metrics.chatMessages, 1);
  assert.equal(calls.get("blue:hq"), 1);
  assert.equal(calls.get("blue:fulda"), 0);
  assert.equal(calls.get("blue:northag"), 0);
  const channel = service.chatRead(humanSouth, { limit: 50 });
  assert.equal(
    channel.messages.some(
      (item) => item.fromSeat === "blue:hq" && item.replyTo === mention.messageId,
    ),
    true,
  );
  // 已读进度持久化，重复运行不会再次唤醒。
  const repeat = await new DeliberationExecutor({ service, seats, concurrency: 2 }).runStage({
    stage: "recon",
  });
  assert.equal(repeat.metrics.modelCalls, 0);
});

test("离线模型在阵营频道产生稳定幂等的群聊发言与回复", async () => {
  const env = setupRuntime("dm-agent-chat-offline", { seats: false });
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const configs: SeatAgentConfig[] = [];
  for (const seat of FIXTURE_SEATS) {
    const token = `chat-offline-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `assign-offline-${seat}`,
      participantId: `offline-${seat.replace(":", "-")}`,
      displayName: `离线 ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    configs.push({ seat, token });
  }
  service.openRound(host, { operationId: "open-offline-chat", reconRules: RECON_RULES });
  const run = await new DeliberationExecutor({
    service,
    seats: configs,
    concurrency: 2,
    waitTimeoutMs: 50,
  }).runStage({ stage: "recon" });
  assert.equal(run.results.every((item) => item.status === "completed"), true);
  assert.equal(run.metrics.chatMessages >= 2, true);
  const blue = service.authenticate(configs.find((item) => item.seat === "blue:fulda")!.token);
  const channel = service.chatRead(blue, { limit: 50 });
  assert.equal(
    channel.messages.some(
      (item) => item.fromSeat === "blue:fulda" && item.mentions.includes("blue:hq"),
    ),
    true,
  );
  assert.equal(
    channel.messages.some((item) => item.fromSeat === "blue:hq" && Boolean(item.replyTo)),
    true,
  );
  assert.equal(channel.messages.some((item) => item.fromSeat.startsWith("red:")), false);
  const countBefore = channel.counts.total;
  service = env.restart();
  const repeat = await new DeliberationExecutor({
    service,
    seats: configs,
    concurrency: 2,
    waitTimeoutMs: 50,
  }).runStage({ stage: "recon" });
  assert.equal(repeat.metrics.modelCalls, 0);
  assert.equal(
    service.chatRead(service.authenticate(configs.find((item) => item.seat === "blue:fulda")!.token)).counts.total,
    countBefore,
  );
  assert.equal(JSON.stringify(env.sink.records).includes("离线群聊"), false);
});
