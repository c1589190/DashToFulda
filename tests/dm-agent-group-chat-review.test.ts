import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { RuntimeError } from "../src/runtime/errors.js";
import { handleRuntimeApi } from "../src/runtime/http-api.js";
import { RECON_RULES, TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

const isCode = (error: unknown, code: string) =>
  error instanceof RuntimeError && error.code === code;

test("冻结后群聊只读、裁判与独审员无权，独审封存摘要不受影响", () => {
  const env = setupRuntime("dm-agent-chat-freeze");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  for (const submission of env.scenario.rounds[0]!.orderSubmissions) {
    const dm = service.authenticate(env.tokens[submission.seat]!);
    const recorded = service.actionRecord(dm, {
      operationId: `order-${submission.seat}`,
      stage: "orders",
      seat: submission.seat,
      candidate: {
        id: submission.id,
        kind: submission.kind,
        units: submission.units,
        ...(submission.publicIntent ? { publicIntent: submission.publicIntent } : {}),
        ...(submission.text !== undefined ? { text: submission.text } : {}),
      },
    });
    service.actionConfirm(dm, {
      operationId: `order-confirm-${submission.seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
      candidateVersion: 1,
      contentDigest: recorded.contentDigest,
    });
  }
  const blue = service.authenticate(env.tokens["blue:fulda"]!);
  const roundPath = service.store.roundPath(0);
  const beforeChat = readFileSync(roundPath, "utf8");
  const sent = service.chatSend(blue, {
    operationId: "orders-chat",
    seat: "blue:fulda",
    text: "命令收单期间的群聊协调。",
  });
  assert.equal(readFileSync(roundPath, "utf8"), beforeChat);
  assert.equal(service.store.readRound(0)!.phase, "orders_intake");
  service.freezeOrders(host, { operationId: "freeze-orders" });
  const frozenRound = readFileSync(roundPath, "utf8");
  assert.equal(service.chatChannels(blue).readOnly, true);
  assert.throws(() => service.chatSend(blue, {
    operationId: "orders-chat", seat: "blue:fulda", text: sent.text,
  }), (error) => isCode(error, "CHAT_READ_ONLY"));
  assert.equal(service.store.readRound(0)!.phase, "orders_frozen");
  assert.throws(
    () => service.chatSend(blue, { operationId: "frozen-send", text: "冻结后不得发送" }),
    (error) => isCode(error, "CHAT_READ_ONLY"),
  );
  assert.throws(
    () =>
      service.chatMarkRead(blue, {
        operationId: "frozen-read",
        lastReadSequence: sent.sequence,
      }),
    (error) => isCode(error, "CHAT_READ_ONLY"),
  );
  assert.equal(readFileSync(roundPath, "utf8"), frozenRound);
  assert.equal(service.chatRead(host, { channelId: "blue" }).messages.length, 1);

  const start = {
    action: "start" as const,
    judgeId: "gm-1",
    reviewerId: "gm-2",
    guidance: "HOST_GUIDANCE_CHAT",
  };
  service.reviewAct(host, {
    ...start,
    openingHour: 0,
    operationId: "review-start-chat",
    expectedVersion: service.reviewGet(host, { openingHour: 0 }).version,
  });
  const reviewer = service.authenticate(TOKENS.gm2);
  const judge = service.authenticate(TOKENS.gm);
  const blind = service.reviewGet(reviewer, { openingHour: 0 });
  service.reviewAct(reviewer, {
    action: "seal",
    openingHour: 0,
    operationId: "review-seal-chat",
    expectedVersion: blind.version,
    prediction: "SEALED_CHAT_CHECK",
    checks: blind.orders.map((order) => ({ id: order.id, note: "核对通过" })),
  });
  const sealedRound = readFileSync(roundPath, "utf8");
  const sealedReview = JSON.stringify(service.reviewGet(reviewer, { openingHour: 0 }));
  for (const principal of [reviewer, judge, service.authenticate(TOKENS.ga)]) {
    assert.throws(() => service.chatChannels(principal), (error) => isCode(error, "PERMISSION_DENIED"));
    assert.throws(
      () => service.chatRead(principal, { channelId: "blue" }),
      (error) => isCode(error, "PERMISSION_DENIED"),
    );
    assert.throws(
      () => service.chatHistory(principal, { channelId: "blue" }),
      (error) => isCode(error, "PERMISSION_DENIED"),
    );
  }
  assert.throws(
    () => service.chatSend(blue, { operationId: "sealed-send", text: "封存后不得发送" }),
    (error) => isCode(error, "CHAT_READ_ONLY"),
  );
  assert.equal(readFileSync(roundPath, "utf8"), sealedRound);
  assert.equal(JSON.stringify(service.reviewGet(reviewer, { openingHour: 0 })), sealedReview);
  assert.equal(JSON.stringify(env.sink.records).includes("SEALED_CHAT_CHECK"), false);
  assert.equal(JSON.stringify(env.sink.records).includes("HOST_GUIDANCE_CHAT"), false);
  assert.equal(JSON.stringify(env.sink.records).includes("命令收单期间的群聊协调"), false);
});

test("群聊 HTTP 调用与查询路由复用服务权限与幂等", async (t) => {
  const env = setupRuntime("dm-agent-chat-http");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-http-chat", reconRules: RECON_RULES });
  const web = createServer((req, res) => {
    void handleRuntimeApi(req, res, service);
  });
  web.listen(0, "127.0.0.1");
  t.after(() => web.close());
  await once(web, "listening");
  const address = web.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const blueToken = env.tokens["blue:fulda"]!;
  const post = await fetch(`${base}/api/runtime/call`, {
    method: "POST",
    headers: { Authorization: `Bearer ${blueToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      method: "chat_send",
      input: { operationId: "http-chat-send", text: "HTTP 群聊发送", mentions: ["blue:hq"] },
    }),
  });
  assert.equal(post.status, 200);
  const postBody = (await post.json()) as {
    ok: boolean;
    result: { messageId: string; sequence: number };
  };
  assert.equal(postBody.ok, true);
  assert.equal(postBody.result.sequence, 1);
  const channels = await fetch(`${base}/api/runtime/chat/channels`, {
    headers: { Authorization: `Bearer ${blueToken}` },
  });
  assert.equal(channels.status, 200);
  assert.equal(
    ((await channels.json()) as { result: { channels: Array<{ channelId: string }> } }).result
      .channels[0]?.channelId,
    "blue",
  );
  const messages = await fetch(
    `${base}/api/runtime/chat?channelId=blue&afterSequence=0`,
    { headers: { Authorization: `Bearer ${blueToken}` } },
  );
  assert.equal(messages.status, 200);
  const messageBody = (await messages.json()) as {
    result: { messages: Array<{ text: string }> };
  };
  assert.equal(messageBody.result.messages[0]?.text, "HTTP 群聊发送");
});
