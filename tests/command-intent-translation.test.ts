import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import {
  createOpenAiCompatibleTranslationModel,
  type CommandTranslationContext,
  type CommandTranslationModel,
} from "../src/runtime/command-translation.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

function officialSnapshot(saveDir: string): { opening: string; current: string } {
  return {
    opening: readFileSync(join(saveDir, "opening.json"), "utf8"),
    current: readFileSync(join(saveDir, "current.json"), "utf8"),
  };
}

async function setupReconWithModel(prefix: string, model: CommandTranslationModel) {
  const env = setupRuntime(prefix);
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open", reconRules: undefined });
  service.setCommandTranslationModel(model);
  const ga = service.authenticate(TOKENS.ga);
  return { env, service, host, ga };
}

test("模型空答、无效 JSON、歧义与规则错误保留原话且不产生正式变更", async () => {
  const cases: Array<{
    name: string;
    model: CommandTranslationModel;
    text: string;
    expectedCode?: string;
    expectedStatus: string;
  }> = [
    {
      name: "empty",
      model: {
        name: "empty-model",
        translate() {
          throw new RuntimeError("AGENT_EMPTY_OUTPUT", "MODEL_REPLY_SECRET_EMPTY");
        },
      },
      text: "PRIVATE_ORIGINAL_EMPTY 不侦察",
      expectedCode: "AGENT_EMPTY_OUTPUT",
      expectedStatus: "needs_clarification",
    },
    {
      name: "invalid-json",
      model: {
        name: "invalid-json-model",
        translate() {
          throw new RuntimeError("AGENT_INVALID_OUTPUT", "MODEL_REPLY_SECRET_JSON");
        },
      },
      text: "PRIVATE_ORIGINAL_JSON 不侦察",
      expectedCode: "AGENT_INVALID_OUTPUT",
      expectedStatus: "needs_clarification",
    },
    {
      name: "ambiguous",
      model: {
        name: "ambiguous-model",
        translate() {
          return { openQuestions: ["需明确侦察区域与方式"] };
        },
      },
      text: "PRIVATE_ORIGINAL_AMBIGUOUS 看情况侦察",
      expectedStatus: "needs_clarification",
    },
    {
      name: "candidate-with-question",
      model: {
        name: "question-model",
        translate() {
          return {
            candidate: { kind: "none" },
            openQuestions: ["请确认是否真的不侦察"],
          };
        },
      },
      text: "PRIVATE_ORIGINAL_QUESTION 大概不侦察",
      expectedStatus: "needs_clarification",
    },
  ];
  for (const item of cases) {
    const { env, service, host, ga } = await setupReconWithModel(
      `intent-translation-${item.name}`,
      item.model,
    );
    const before = officialSnapshot(env.saveDir);
    const result = await service.submitCommandIntent(ga, {
      operationId: `submit-${item.name}`,
      stage: "recon",
      seat: "blue:fulda",
      originalText: item.text,
    });
    assert.equal(result.status, item.expectedStatus, item.name);
    assert.equal(result.originalText, item.text);
    assert.equal(result.intakeId, undefined);
    if (item.expectedCode) assert.equal(result.translationErrorCode, item.expectedCode);
    assert.equal(result.openQuestions.length > 0, true);
    const round = service.store.readRound(0)!;
    assert.equal(Object.keys(round.intake).length, 0);
    const stored = service.getCommandIntent(host, { intentId: result.intentId });
    assert.equal(stored.originalText, item.text);
    assert.equal(stored.currentVersion, 1);
    assert.equal(stored.contentDigest, result.contentDigest);
    assert.deepEqual(officialSnapshot(env.saveDir), before);
  }

  // 规则校验错误：候选不进入正式收单，保留原话和错误码。
  const env = setupRuntime("intent-translation-rule-error");
  const { service, host } = openOrdersStage(env);
  service.setCommandTranslationModel({
    name: "rule-error-model",
    translate() {
      return {
        candidate: {
          kind: "command",
          units: ["blue-11acr"],
          text: "越权命令",
        },
      };
    },
  });
  const gm = service.authenticate(TOKENS.gm);
  const before = officialSnapshot(env.saveDir);
  const beforeIntake = Object.keys(service.store.readRound(0)!.intake).length;
  const failed = await service.submitCommandIntent(gm, {
    operationId: "rule-error-submit",
    stage: "orders",
    seat: "red:fulda",
    originalText: "PRIVATE_ORIGINAL_RULE 让第11装甲骑兵团进攻",
  });
  assert.equal(failed.status, "needs_clarification");
  assert.equal(typeof failed.validationErrorCode, "string");
  assert.equal(failed.originalText, "PRIVATE_ORIGINAL_RULE 让第11装甲骑兵团进攻");
  assert.equal(failed.intakeId, undefined);
  assert.equal(Object.keys(service.store.readRound(0)!.intake).length, beforeIntake);
  assert.deepEqual(officialSnapshot(env.saveDir), before);
  const stored = service.getCommandIntent(host, { intentId: failed.intentId });
  assert.equal(stored.versions[0]?.validationErrorCode, failed.validationErrorCode);
  assert.equal(stored.candidate?.kind, "command");
});

test("有效模型翻译绑定原话与候选，离线确定性模型可处理维持现状与不侦察", async () => {
  const calls: CommandTranslationContext[] = [];
  const model: CommandTranslationModel = {
    name: "capture-model",
    translate(context) {
      calls.push(context);
      return { candidate: { kind: "none", purpose: "按原话不主动侦察" } };
    },
  };
  const { env, service, host, ga } = await setupReconWithModel(
    "intent-translation-valid",
    model,
  );
  const before = officialSnapshot(env.saveDir);
  const result = await service.submitCommandIntent(ga, {
    operationId: "valid-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "请记录：蓝方富尔达本轮不主动侦察",
  });
  assert.equal(result.status, "awaiting_confirmation");
  assert.equal(result.translation.status, "ok");
  assert.equal(result.translation.model, "capture-model");
  assert.equal(result.translationErrorCode, undefined);
  assert.equal(result.openQuestions.length, 0);
  assert.equal(result.candidate?.kind, "none");
  assert.equal(result.originalText, "请记录：蓝方富尔达本轮不主动侦察");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.originalText, result.originalText);
  assert.equal(calls[0]?.stage, "recon");
  assert.equal(calls[0]?.seat, "blue:fulda");
  assert.equal(typeof result.intakeId, "string");
  const stored = service.getCommandIntent(host, { intentId: result.intentId });
  assert.equal(stored.candidate?.purpose, "按原话不主动侦察");
  assert.equal(stored.confirmation, undefined);
  assert.deepEqual(officialSnapshot(env.saveDir), before);

  // 默认离线模型：不侦察与维持现状可直接生成候选，其他原话保留并请求澄清。
  const offlineEnv = setupRuntime("intent-translation-offline");
  const offline = offlineEnv.getService();
  const offlineHost = offline.authenticate(TOKENS.host);
  offline.grantDelegation(offlineHost, {
    operationId: "delegate-offline",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  offline.openRound(offlineHost, { operationId: "offline-open" });
  const offlineGa = offline.authenticate(TOKENS.ga);
  const simple = await offline.submitCommandIntent(offlineGa, {
    operationId: "offline-none",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不侦察，保持观察",
  });
  assert.equal(simple.status, "awaiting_confirmation");
  assert.equal(simple.candidate?.kind, "none");
  const unclear = await offline.submitCommandIntent(offlineGa, {
    operationId: "offline-unclear",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "看情况行动",
  });
  assert.equal(unclear.status, "needs_clarification");
  assert.equal(unclear.openQuestions.length > 0, true);

  const ordersEnv = setupRuntime("intent-translation-offline-orders");
  const { service: orderService } = openOrdersStage(ordersEnv);
  const orderDm = orderService.authenticate(ordersEnv.tokens["blue:hq"]!);
  const hold = await orderService.submitCommandIntent(orderDm, {
    operationId: "offline-hold",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部维持现状",
  });
  assert.equal(hold.status, "awaiting_confirmation");
  assert.equal(hold.candidate?.kind, "hold");
  assert.equal(hold.source, "dm");
});

test("OpenAI 兼容翻译适配器复用现有 Agent 模型 JSON 协议与错误码", async () => {
  const originalFetch = globalThis.fetch;
  const responses = [
    {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ candidate: { kind: "none" } }) } }],
      }),
    },
    {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: "" } }] }),
    },
    {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: "not json" } }] }),
    },
  ];
  let lastBody: Record<string, unknown> | undefined;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    lastBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    return responses.shift()! as Response;
  }) as typeof fetch;
  try {
    const model = createOpenAiCompatibleTranslationModel({
      baseUrl: "http://127.0.0.1:1",
      apiFormat: "chat_completions",
      model: "test-model",
      apiKey: "test-key",
      concurrency: [],
    });
    const context: CommandTranslationContext = {
      campaignId: "campaign",
      openingHour: 0,
      seat: "blue:fulda",
      stage: "recon",
      originalText: "PRIVATE_ADAPTER_ORIGINAL 不侦察",
    };
    const reply = await model.translate(context);
    assert.equal(reply.candidate?.kind, "none");
    const messages = lastBody?.messages as Array<{ role: string; content: string }>;
    assert.equal(messages[0]?.role, "system");
    assert.equal(messages[1]?.content.includes("PRIVATE_ADAPTER_ORIGINAL 不侦察"), true);
    await assert.rejects(
      async () => model.translate(context),
      (error: unknown) => error instanceof RuntimeError && error.code === "AGENT_EMPTY_OUTPUT",
    );
    await assert.rejects(
      async () => model.translate(context),
      (error: unknown) => error instanceof RuntimeError && error.code === "AGENT_INVALID_OUTPUT",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
