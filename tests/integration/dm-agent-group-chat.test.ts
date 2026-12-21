import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { DecisionRuntimeService } from "../../src/runtime/service.js";
import { loadScenario } from "../../src/scenario/index.js";
import { initializeStore } from "../../src/storage/campaign-store.js";
import { makeTempDir } from "../helpers.js";
import { RECON_RULES } from "../runtime-helpers.js";

test("正式八席剧本：动态阵营频道与双方南德席位参与群聊", () => {
  const scenario = loadScenario(resolve("assets"));
  const expected = [...scenario.meta.seats].sort();
  assert.equal(expected.length, 8);
  const saveDir = makeTempDir("formal-chat");
  initializeStore(saveDir, scenario.openingState);
  const service = new DecisionRuntimeService({ saveDir });
  const hostToken = "formal-chat-host-token-0123456789";
  service.bootstrapHost({ id: "host-1", credential: hostToken });
  const host = service.authenticate(hostToken);
  const tokens = new Map<string, string>();
  for (const seat of scenario.meta.seats) {
    const token = `formal-chat-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `formal-chat-assign-${seat}`,
      participantId: `formal-chat-agent-${seat.replace(":", "-")}`,
      displayName: `AI ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    tokens.set(seat, token);
  }
  const reconRules = scenario.meta.reconRules ?? RECON_RULES;
  service.openRound(host, {
    operationId: "formal-chat-open",
    reconRules,
    reconDeadlineHour: 0.25,
  });

  const hostChannels = service.chatChannels(host);
  assert.deepEqual(hostChannels.channels.map((item) => item.channelId).sort(), ["blue", "red"]);
  for (const side of ["blue", "red"] as const) {
    const channel = hostChannels.channels.find((item) => item.channelId === side)!;
    assert.deepEqual(
      channel.members.map((item) => item.seat).sort(),
      expected.filter((seat) => seat.startsWith(`${side}:`)),
    );
    assert.equal(channel.members.some((member) => member.seat === `${side}:south`), true);
  }

  // 双方南德席位都能在本方频道发言；群聊成员与权限由剧本动态席位决定。
  const blueSouth = service.authenticate(tokens.get("blue:south")!);
  const redSouth = service.authenticate(tokens.get("red:south")!);
  const blueFulda = service.authenticate(tokens.get("blue:fulda")!);
  const blueHq = service.authenticate(tokens.get("blue:hq")!);
  const blueMessage = service.chatSend(blueSouth, {
    operationId: "formal-chat-blue-south",
    seat: "blue:south",
    text: "南德方向已准备，通报本方频道。",
  });
  const mention = service.chatSend(blueFulda, {
    operationId: "formal-chat-blue-fulda",
    seat: "blue:fulda",
    text: "@blue:hq 请确认本轮协同重点。",
    mentions: ["blue:hq"],
  });
  const reply = service.chatSend(blueHq, {
    operationId: "formal-chat-blue-hq",
    seat: "blue:hq",
    text: "总部确认协同重点。",
    replyTo: mention.messageId,
  });
  assert.equal(reply.replyTo, mention.messageId);
  service.chatSend(redSouth, {
    operationId: "formal-chat-red-south",
    seat: "red:south",
    text: "南德方向已准备，通报本方频道。",
  });
  const blueHistory = service.chatHistory(host, { channelId: "blue" });
  const redHistory = service.chatHistory(host, { channelId: "red" });
  assert.equal(
    blueHistory.rounds.some((round) =>
      round.messages.some((message) => message.messageId === blueMessage.messageId),
    ),
    true,
  );
  assert.equal(
    blueHistory.rounds.some((round) =>
      round.messages.some((message) => message.mentions.includes("blue:hq")),
    ),
    true,
  );
  assert.equal(
    redHistory.rounds.some((round) =>
      round.messages.some((message) => message.fromSeat === "red:south"),
    ),
    true,
  );
  assert.equal(JSON.stringify(blueHistory).includes("red:south"), false);
  assert.equal(JSON.stringify(redHistory).includes("blue:"), false);
  assert.throws(
    () => service.chatRead(blueSouth, { channelId: "red" }),
    { code: "CROSS_SIDE_COMMUNICATION_DENIED" },
  );
});
