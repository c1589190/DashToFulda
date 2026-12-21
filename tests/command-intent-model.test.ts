import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { activeSeats } from "../src/model/types.js";
import { FIXTURE_SEATS as SEAT_IDS, loadFixture } from "./fixture-scenario.js";
import {
  RECON_RULES,
  TOKENS,
  openOrdersStage,
  setupRuntime,
} from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

test("命令意图模型表达侦察/正式命令两阶段及合成席位名单", async () => {
  const fixture = loadFixture();
  assert.deepEqual(activeSeats(fixture.openingState.formations), [...SEAT_IDS]);
  assert.equal(fixture.openingState.units["NATO-1CAG"], undefined);
  assert.equal(fixture.openingState.units["WP-CS13TD"], undefined);
  // 全席合成剧本：侦察阶段意图可保存并关联现有行动候选。
  const env = setupRuntime("intent-model-fixture");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-all",
    delegateParticipantId: "ga-1",
    seats: [...SEAT_IDS],
  });
  service.openRound(host, { operationId: "open-recon", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  for (const seat of SEAT_IDS) {
    const result = await service.submitCommandIntent(ga, {
      operationId: `recon-intent-${seat}`,
      stage: "recon",
      seat,
      originalText: `${seat} 明确不主动侦察`,
      candidate: { kind: "none" },
    });
    assert.equal(result.status, "awaiting_confirmation");
    assert.equal(result.version, 1);
    assert.equal(result.source, "ga");
    assert.equal(typeof result.intakeId, "string");
  }
  const reconReview = service.reviewCommandIntents(host, { stage: "recon", includePreview: false });
  assert.equal(reconReview.intents.length, SEAT_IDS.length);

  // 正式命令阶段：两个阶段均使用同一意图与版本结构。
  const ordersEnv = setupRuntime("intent-model-orders");
  const { service: orderService, host: orderHost } = openOrdersStage(ordersEnv);
  const gm = orderService.authenticate(TOKENS.gm);
  const orderIntent = await orderService.submitCommandIntent(gm, {
    operationId: "order-intent",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部维持现状并不出动航空任务",
    candidate: { kind: "hold", units: [], airOrders: [] },
  });
  assert.equal(orderIntent.stage, "orders");
  assert.equal(orderIntent.source, "gm_agent");
  assert.equal(orderIntent.status, "awaiting_confirmation");
  assert.equal(orderIntent.submittedBy.role, "gm");
  assert.equal(orderIntent.candidate?.kind, "hold");
});

test("旧存档缺少命令意图桶按无意图读取，保存后重启原话/候选/版本/摘要一致", async () => {
  const env = setupRuntime("intent-model-old-save");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-old", reconRules: RECON_RULES });

  // 模拟旧版本写出的回合文件：明确去掉命令意图桶。
  const roundPath = join(env.saveDir, "work", "rounds", "H000.json");
  const raw = JSON.parse(readFileSync(roundPath, "utf8")) as Record<string, unknown>;
  delete raw.commandInterpretations;
  writeFileSync(roundPath, JSON.stringify(raw));
  const restarted = env.restart();
  const host2 = restarted.authenticate(TOKENS.host);
  assert.deepEqual(restarted.store.readRound(0)?.commandInterpretations, {});
  assert.equal(restarted.reviewCommandIntents(host2, { includePreview: false }).intents.length, 0);

  const ga = restarted.authenticate(TOKENS.ga);
  const submitted = await restarted.submitCommandIntent(ga, {
    operationId: "old-save-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "富尔达方向本周不主动侦察，保持观察",
    candidate: { kind: "none" },
    openQuestions: [],
  });
  const again = env.restart();
  const fetched = again.getCommandIntent(again.authenticate(TOKENS.host), {
    intentId: submitted.intentId,
  });
  assert.equal(fetched.originalText, "富尔达方向本周不主动侦察，保持观察");
  assert.equal(fetched.currentVersion, 1);
  assert.equal(fetched.contentDigest, submitted.contentDigest);
  assert.deepEqual(fetched.openQuestions, []);
  assert.equal(fetched.candidate?.kind, "none");
  assert.equal(fetched.versions[0]?.contentDigest, submitted.contentDigest);
  assert.equal(fetched.source, "ga");
});
