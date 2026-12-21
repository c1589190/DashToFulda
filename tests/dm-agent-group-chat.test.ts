import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { RuntimeError } from "../src/runtime/errors.js";
import { FIXTURE_SEATS } from "./fixture-scenario.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

const isCode = (error: unknown, code: string) =>
  error instanceof RuntimeError && error.code === code;

test("阵营群聊动态频道、权限、引用回复、@、增量进度、重启幂等与日志脱敏", async () => {
  const env = setupRuntime("dm-agent-chat");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-chat", reconRules: RECON_RULES });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const dmSouth = service.authenticate(env.tokens["blue:south"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);
  const gm = service.authenticate(TOKENS.gm);
  const ga = service.authenticate(TOKENS.ga);

  // 动态阵营频道按当前启用席位生成，不包含敌对阵营。
  const blueView = service.chatChannels(dmBlue);
  assert.equal(blueView.role, "dm");
  assert.equal(blueView.channels.length, 1);
  assert.equal(blueView.channels[0]?.channelId, "blue");
  const blueMembers = blueView.channels[0]!.members.map((item) => item.seat).sort();
  assert.deepEqual(
    blueMembers,
    FIXTURE_SEATS.filter((seat) => seat.startsWith("blue:")).sort(),
  );
  assert.equal(blueMembers.some((seat) => seat.startsWith("red:")), false);
  assert.equal(service.chatChannels(dmRed).channels[0]?.channelId, "red");
  const hostView = service.chatChannels(host);
  assert.equal(hostView.role, "host");
  assert.deepEqual(hostView.channels.map((item) => item.channelId).sort(), ["blue", "red"]);
  assert.equal(hostView.channels.every((item) => item.readOnly && !item.writable), true);

  // 裁判、GA 无权访问；主持人只读；跨阵营读、写、@ 均被拒绝。
  for (const principal of [gm, ga]) {
    assert.throws(() => service.chatChannels(principal), (error) => isCode(error, "PERMISSION_DENIED"));
  }
  assert.throws(
    () => service.chatSend(host, { operationId: "host-send", text: "主持人不能发言" }),
    (error) => isCode(error, "PERMISSION_DENIED"),
  );
  assert.throws(
    () => service.chatRead(dmBlue, { channelId: "red" }),
    (error) => isCode(error, "CROSS_SIDE_COMMUNICATION_DENIED"),
  );
  assert.throws(
    () => service.chatSend(dmBlue, { operationId: "cross-send", channelId: "red", text: "不应送达" }),
    (error) => isCode(error, "CROSS_SIDE_COMMUNICATION_DENIED"),
  );
  assert.throws(
    () => service.chatSend(dmBlue, {
      operationId: "cross-mention",
      text: "@red:fulda 不应送达",
    }),
    (error) => isCode(error, "CROSS_SIDE_COMMUNICATION_DENIED"),
  );
  assert.throws(
    () => service.chatSend(dmBlue, {
      operationId: "cross-mention-list",
      text: "不应送达",
      mentions: ["red:fulda"],
    }),
    (error) => isCode(error, "CROSS_SIDE_COMMUNICATION_DENIED"),
  );

  const roundPath = service.store.roundPath(0);
  const roundBefore = readFileSync(roundPath, "utf8");
  const roundVersion = service.store.readRound(0)!.version;
  const secret = "绝密群聊正文不应写入日志";
  const sent = service.chatSend(dmBlue, {
    operationId: "chat-send-1",
    seat: "blue:fulda",
    text: `${secret} @blue:south 请核对`,
    mentions: ["blue:hq"],
  });
  assert.equal(sent.channelId, "blue");
  assert.equal(sent.sequence, 1);
  assert.equal(sent.fromSeat, "blue:fulda");
  assert.deepEqual([...sent.mentions].sort(), ["blue:hq", "blue:south"]);
  const reply = service.chatSend(dmHq, {
    operationId: "chat-reply-1",
    seat: "blue:hq",
    text: "收到协同重点。",
    replyTo: sent.messageId,
  });
  assert.equal(reply.sequence, 2);
  assert.equal(reply.replyTo, sent.messageId);
  assert.throws(
    () => service.chatSend(dmHq, {
      operationId: "chat-bad-reply",
      seat: "blue:hq",
      text: "引用不存在",
      replyTo: "chat-blue-999",
    }),
    (error) => isCode(error, "UNKNOWN_CHAT_MESSAGE"),
  );
  // 群聊写入不修改回合工作文件内容与版本。
  assert.equal(readFileSync(roundPath, "utf8"), roundBefore);
  assert.equal(service.store.readRound(0)!.version, roundVersion);
  assert.equal(service.store.readRound(0)!.letters.length, 0);
  assert.equal(existsSync(service.store.chatPath(0)), true);

  const incremental = service.chatRead(dmSouth, { afterSequence: 0 });
  assert.equal(incremental.messages.length, 2);
  assert.equal(incremental.latestSequence, 2);
  assert.equal(incremental.unread, 2);
  assert.equal(incremental.mentions, 1);
  assert.equal(incremental.messages[1]?.replyToFromSeat, "blue:fulda");
  const marked = service.chatMarkRead(dmSouth, {
    operationId: "chat-read-south",
    seat: "blue:south",
    lastReadSequence: 2,
  });
  assert.equal(marked.lastReadSequence, 2);
  assert.equal(service.chatRead(dmSouth, { unreadOnly: true }).messages.length, 0);
  const hostBlue = service.chatRead(host, { channelId: "blue" });
  assert.equal(hostBlue.messages.length, 2);
  assert.equal(service.chatRead(host, { channelId: "red" }).messages.length, 0);
  const redText = JSON.stringify(service.chatRead(host, { channelId: "red" }));
  assert.equal(redText.includes(secret), false);

  // 重启后消息、序号、读取进度与操作收据恢复，重复发送不追加。
  service = env.restart();
  const blue2 = service.authenticate(env.tokens["blue:fulda"]!);
  const hq2 = service.authenticate(env.tokens["blue:hq"]!);
  const south2 = service.authenticate(env.tokens["blue:south"]!);
  const replay = service.chatSend(blue2, {
    operationId: "chat-send-1",
    seat: "blue:fulda",
    text: `${secret} @blue:south 请核对`,
    mentions: ["blue:hq"],
  });
  assert.deepEqual(replay, sent);
  assert.equal(service.chatRead(blue2).counts.total, 2);
  assert.throws(
    () =>
      service.chatSend(blue2, {
        operationId: "chat-send-1",
        seat: "blue:fulda",
        text: "修改正文",
      }),
    (error) => isCode(error, "OPERATION_CONFLICT"),
  );
  const replayMark = service.chatMarkRead(south2, {
    operationId: "chat-read-south",
    seat: "blue:south",
    lastReadSequence: 2,
  });
  assert.deepEqual(replayMark, marked);
  assert.equal(service.chatRead(south2, { unreadOnly: true }).unread, 0);
  const history = service.chatHistory(host, { channelId: "blue" });
  assert.equal(history.rounds.length, 1);
  assert.equal(history.rounds[0]?.messages.length, 2);

  // 限时等待命中新消息；超时保留读取进度。
  const timeout = await service.chatWait(hq2, { afterSequence: 9999, timeoutMs: 20 });
  assert.equal(timeout.status, "timeout");
  const waiting = service.chatWait(blue2, { afterSequence: 2, timeoutMs: 500 });
  setTimeout(() => {
    service.chatSend(hq2, {
      operationId: "chat-wait-msg",
      seat: "blue:hq",
      text: "限时群聊回复",
    });
  }, 20);
  const received = await waiting;
  assert.equal(received.status, "received");
  assert.equal(received.messages[0]?.sequence, 3);

  // 换任后旧任职失去访问，新任按席位权限读取历史并从新的读取进度开始。
  const replacement = service.assignParticipant(service.authenticate(TOKENS.host), {
    operationId: "replace-chat-dm",
    participantId: "dm-blue-fulda-new",
    displayName: "新任富尔达指挥",
    kind: "human",
    role: "dm",
    seat: "blue:fulda",
    credential: "replacement-chat-token",
  });
  assert.ok(replacement.credential);
  assert.throws(
    () => service.chatChannels(blue2),
    (error) => isCode(error, "NO_ACTIVE_APPOINTMENT"),
  );
  const newBlue = service.authenticate(replacement.credential!);
  const newHistory = service.chatRead(newBlue, { seat: "blue:fulda" });
  assert.equal(newHistory.messages.length, 3);
  assert.equal(newHistory.lastReadSequence, 0);

  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes(secret), false);
  assert.equal(logText.includes("收到协同重点"), false);
  assert.equal(logText.includes("限时群聊回复"), false);
});
