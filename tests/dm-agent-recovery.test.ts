import test from "node:test";
import assert from "node:assert/strict";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import { createOfflineSeatModel } from "../src/runtime/agent-model.js";
import type { SeatAgentConfig } from "../src/runtime/agent-config.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

test("执行器中途停止后重启复用信件、候选与确认收据，不重复发信交单", async () => {
  const env = setupRuntime("dm-agent-recovery");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const tokens: Record<string, string> = {};
  for (const seat of SEAT_IDS) {
    const token = `recover-${seat.replace(":", "-")}-token`;
    service.assignParticipant(host, {
      operationId: `assign-recover-${seat}`,
      participantId: `recover-${seat.replace(":", "-")}`,
      displayName: `恢复席位 ${seat}`,
      kind: "agent",
      role: "dm",
      seat,
      credential: token,
    });
    tokens[seat] = token;
  }
  service.openRound(host, { operationId: "open-recover", reconRules: RECON_RULES });
  const configs: SeatAgentConfig[] = SEAT_IDS.map((seat) => ({
    seat,
    token: tokens[seat]!,
  }));

  // 第一段执行：只发出联络信后因预算中断，模拟中途重启。
  const firstExecutor = new DeliberationExecutor({
    service,
    seats: configs.map((config) => ({
      ...config,
      modelAdapter:
        config.seat === "blue:fulda"
          ? {
              name: "partial",
              generate: () => ({
                send: [
                  {
                    toSeat: "blue:hq" as const,
                    kind: "todo" as const,
                    requiresReply: true,
                    text: "重启前发出的联络信件。",
                    key: "recovery-contact",
                  },
                ],
                complete: false,
              }),
            }
          : createOfflineSeatModel(),
    })),
    maxModelCallsPerSeat: 1,
    maxCycles: 1,
  });
  const partial = await firstExecutor.runStage({
    stage: "recon",
    seats: ["blue:fulda"],
  });
  assert.equal(partial.results[0]?.status, "budget_exhausted");
  const partialRound = service.store.readRound(0)!;
  const originalLetter = partialRound.letters.find(
    (item) => item.fromSeat === "blue:fulda" && item.toSeat === "blue:hq",
  );
  assert.ok(originalLetter);
  assert.equal(Object.keys(partialRound.intake).length, 0);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 0);

  // 重启服务与执行器，离线模型看到已发信件后不重复发信，并完成回复与提交。
  service = env.restart();
  const resumedExecutor = new DeliberationExecutor({
    service,
    seats: configs.filter((item) => item.seat === "blue:fulda" || item.seat === "blue:hq"),
    model: createOfflineSeatModel(),
    concurrency: 2,
  });
  const resumed = await resumedExecutor.runStage({
    stage: "recon",
    seats: ["blue:fulda", "blue:hq"],
  });
  assert.equal(resumed.results.every((item) => item.status === "completed"), true);
  const restoredRound = service.store.readRound(0)!;
  const blueSendCount = restoredRound.letters.filter(
    (item) => item.fromSeat === "blue:fulda" && item.toSeat === "blue:hq" && item.kind === "todo",
  ).length;
  assert.equal(blueSendCount, 1);
  assert.equal(
    restoredRound.letters.some((item) => item.replyTo === originalLetter.letterId),
    true,
  );
  const blueRecords = Object.values(restoredRound.intake).filter(
    (item) => item.seat === "blue:fulda" && item.stage === "recon",
  );
  assert.equal(blueRecords.length, 1);
  assert.equal(blueRecords[0]?.status, "confirmed");
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 0);
});
