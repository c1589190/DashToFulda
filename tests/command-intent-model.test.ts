import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { initializeStore } from "../src/storage/campaign-store.js";
import { activeSeats } from "../src/model/types.js";
import { loadScenario as loadFormalScenario } from "../src/scenario/index.js";
import { FIXTURE_SEATS as SEAT_IDS, loadScenario } from "./fixture-scenario.js";
import { makeTempDir } from "./helpers.js";
import {
  RECON_RULES,
  TOKENS,
  openOrdersStage,
  setupRuntime,
} from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

test("命令意图模型表达侦察/正式命令两阶段及六席、八席剧本名单", async () => {
  const fixture = loadScenario();
  assert.deepEqual(activeSeats(fixture.openingState.formations), [...SEAT_IDS]);
  assert.equal(fixture.openingState.units["NATO-1CAG"], undefined);
  assert.equal(fixture.openingState.units["WP-CS13TD"], undefined);
  const formal = loadFormalScenario(resolve(process.cwd(), "assets"));
  const formalSeats = activeSeats(formal.openingState.formations);
  assert.equal(formalSeats.length, 8);
  assert.equal(formalSeats.includes("blue:south"), true);
  assert.equal(formalSeats.includes("red:south"), true);
  assert.equal(formal.openingState.units["NATO-1CAG"]?.personnel, 132);
  assert.equal(formal.openingState.units["WP-CS13TD"]?.personnel, 4680);
  assert.equal(formal.openingState.units["WP-CS14TD"]?.personnel, 4680);
  assert.equal(formal.openingState.units["WP-CS16TD"]?.personnel, 1925);

  // 六席合成剧本：侦察阶段意图可保存并关联现有行动候选。
  const env = setupRuntime("intent-model-six");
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
  assert.equal(reconReview.intents.length, 6);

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

  // 八席正式剧本：席位名单动态纳入意图审核，不硬编码六席。
  const saveDir = makeTempDir("intent-model-eight");
  initializeStore(saveDir, structuredClone(formal.openingState));
  const formalService = new DecisionRuntimeService({ saveDir });
  const hostCredential = "formal-host-token-0123456789";
  formalService.bootstrapHost({ id: "host-1", credential: hostCredential });
  const formalHost = formalService.authenticate(hostCredential);
  formalService.openRound(formalHost, { operationId: "formal-open" });
  const south = await formalService.submitCommandIntent(formalHost, {
    operationId: "formal-south-intent",
    stage: "recon",
    seat: "blue:south",
    originalText: "南德方向暂不主动侦察",
    candidate: { kind: "none" },
  });
  assert.equal(south.seat, "blue:south");
  assert.equal(south.status, "awaiting_confirmation");
  const formalReview = formalService.reviewCommandIntents(formalHost, { includePreview: false });
  assert.equal(formalReview.seats.length, 8);
  assert.equal(formalReview.intents.some((item) => item.seat === "blue:south"), true);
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
