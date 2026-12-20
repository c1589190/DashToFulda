import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import type { CommandTranslationContext } from "../src/runtime/command-translation.js";
import { hashFiles } from "./helpers.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

function setupRecon(prefix: string) {
  const env = setupRuntime(prefix);
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: `${prefix}-delegate`,
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: `${prefix}-open`, reconRules: undefined });
  const ga = service.authenticate(TOKENS.ga);
  const dm = service.authenticate(env.tokens["blue:fulda"]!);
  let calls = 0;
  const contexts: CommandTranslationContext[] = [];
  service.setCommandTranslationModel({
    name: "input-test-model",
    translate(context) {
      calls += 1;
      contexts.push(context);
      return {
        candidate: {
          kind: "none",
          purpose: `模型翻译候选-${calls}`,
        },
      };
    },
  });
  return {
    env,
    service,
    host,
    ga,
    dm,
    calls: () => calls,
    contexts: () => contexts,
  };
}

test("两阶段支持文本、结构化候选与并存输入，空请求被拒且服务端推断 inputKind", async () => {
  const recon = setupRecon("intent-input-recon");
  const natural = await recon.service.submitCommandIntent(recon.ga, {
    operationId: "recon-natural",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不主动侦察",
  });
  assert.equal(natural.status, "awaiting_confirmation");
  assert.equal(natural.inputKind, "natural");
  assert.equal(natural.originalText, "本轮不主动侦察");
  assert.equal(natural.inputCandidate, null);
  assert.equal(natural.candidateSource, "translated");
  assert.equal(natural.translation.status, "ok");
  assert.equal(natural.translation.model, "input-test-model");
  assert.equal(recon.calls(), 1);
  assert.equal(natural.candidate?.purpose, "模型翻译候选-1");

  const structuredRaw = { id: "recon-structured", kind: "none", purpose: "直交候选" };
  const structured = await recon.service.submitCommandIntent(recon.ga, {
    operationId: "recon-structured",
    stage: "recon",
    seat: "blue:fulda",
    candidate: structuredRaw,
  });
  assert.equal(structured.status, "awaiting_confirmation");
  assert.equal(structured.inputKind, "structured");
  assert.equal(structured.originalText, null);
  assert.deepEqual(structured.inputCandidate, structuredRaw);
  assert.equal(structured.translation.status, "skipped");
  assert.equal(structured.candidateSource, "submitted");
  assert.equal(structured.candidate?.purpose, "直交候选");
  assert.equal((structured.candidate?.preparedBy as { id?: string }).id, "ga-1");
  assert.equal(recon.calls(), 1);

  const combined = await recon.service.submitCommandIntent(recon.ga, {
    operationId: "recon-combined",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "原话与候选同时提交",
    candidate: { id: "recon-combined", kind: "none", purpose: "并存候选" },
  });
  assert.equal(combined.inputKind, "combined");
  assert.equal(combined.originalText, "原话与候选同时提交");
  assert.deepEqual(combined.inputCandidate, {
    id: "recon-combined",
    kind: "none",
    purpose: "并存候选",
  });
  assert.equal(combined.translation.status, "skipped");
  assert.equal(recon.calls(), 1);

  // 空请求及非对象候选被拒，无写入、无模型调用。
  const beforeEmpty = hashFiles(recon.env.saveDir);
  const intentCount = Object.keys(recon.service.store.readRound(0)!.commandInterpretations ?? {}).length;
  for (const bad of [
    { originalText: "   " },
    { originalText: null },
    { candidate: [] as unknown as Record<string, unknown> },
  ]) {
    await assert.rejects(
      () =>
        recon.service.submitCommandIntent(recon.ga, {
          operationId: `recon-empty-${JSON.stringify(bad)}`,
          stage: "recon",
          seat: "blue:fulda",
          ...bad,
        }),
      (error: unknown) => assertCode(error, "INVALID_RUNTIME_INPUT"),
    );
  }
  assert.equal(recon.calls(), 1);
  assert.equal(
    Object.keys(recon.service.store.readRound(0)!.commandInterpretations ?? {}).length,
    intentCount,
  );
  assert.deepEqual(hashFiles(recon.env.saveDir), beforeEmpty);

  // 正式命令阶段同样接受三种输入。
  const ordersEnv = setupRuntime("intent-input-orders");
  const { service: orderService } = openOrdersStage(ordersEnv);
  const dmHq = orderService.authenticate(ordersEnv.tokens["blue:hq"]!);
  const orderNatural = await orderService.submitCommandIntent(dmHq, {
    operationId: "orders-natural",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部维持现状",
  });
  assert.equal(orderNatural.inputKind, "natural");
  assert.equal(orderNatural.status, "awaiting_confirmation");
  assert.equal(orderNatural.candidate?.kind, "hold");
  const orderStructured = await orderService.submitCommandIntent(dmHq, {
    operationId: "orders-structured",
    stage: "orders",
    seat: "blue:hq",
    candidate: { id: "orders-structured-hold", kind: "hold", units: [] },
  });
  assert.equal(orderStructured.inputKind, "structured");
  assert.equal(orderStructured.originalText, null);
  assert.equal(orderStructured.status, "awaiting_confirmation");
  const orderCombined = await orderService.submitCommandIntent(dmHq, {
    operationId: "orders-combined",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部维持现状",
    candidate: { id: "orders-combined-hold", kind: "hold", units: [] },
  });
  assert.equal(orderCombined.inputKind, "combined");
  assert.equal(orderCombined.originalText, "总部维持现状");
  assert.equal(orderCombined.status, "awaiting_confirmation");
});

test("旧存档缺少新证据字段按 legacy 显示且不重写原摘要", async () => {
  const ctx = setupRecon("intent-input-legacy");
  const created = await ctx.service.submitCommandIntent(ctx.ga, {
    operationId: "legacy-create",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不侦察",
    candidate: { id: "legacy-candidate", kind: "none" },
  });
  const roundPath = join(ctx.env.saveDir, "work", "rounds", "H000.json");
  const raw = JSON.parse(readFileSync(roundPath, "utf8")) as {
    commandInterpretations: Record<string, {
      inputKind?: string;
      inputCandidate?: unknown;
      candidateSource?: string;
      decisionSource?: unknown;
      versions: Array<Record<string, unknown>>;
    }>;
    receipts: Record<string, unknown>;
  };
  const record = raw.commandInterpretations[created.intentId]!;
  delete record.inputKind;
  delete record.inputCandidate;
  delete record.candidateSource;
  delete record.decisionSource;
  for (const version of record.versions) {
    delete version.inputKind;
    delete version.inputCandidate;
    delete version.candidateSource;
    delete version.decisionSource;
  }
  writeFileSync(roundPath, JSON.stringify(raw));
  const restarted = ctx.env.restart();
  const host = restarted.authenticate(TOKENS.host);
  const fetched = restarted.getCommandIntent(host, { intentId: created.intentId });
  assert.equal(fetched.contentDigest, created.contentDigest);
  assert.equal(fetched.versions[0]?.contentDigest, created.contentDigest);
  assert.equal(fetched.inputKind, "legacy");
  assert.equal(fetched.candidateSource, "legacy");
  assert.equal(fetched.decisionSource.source, "unknown");
  assert.equal(fetched.decisionSource.verified, false);
  assert.equal(fetched.originalText, "本轮不侦察");
  assert.equal(fetched.inputCandidate, null);

  // 后续写入不重算旧版摘要。
  const ga = restarted.authenticate(TOKENS.ga);
  await restarted.submitCommandIntent(ga, {
    operationId: "legacy-second-create",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "legacy-second", kind: "none" },
  });
  const after = JSON.parse(readFileSync(roundPath, "utf8")) as {
    commandInterpretations: Record<string, {
      contentDigest: string;
      versions: Array<{ contentDigest: string; inputKind?: string }>;
    }>;
  };
  const old = after.commandInterpretations[created.intentId]!;
  assert.equal(old.contentDigest, created.contentDigest);
  assert.equal(old.versions[0]?.contentDigest, created.contentDigest);
  assert.equal(old.versions[0]?.inputKind, "legacy");
});

test("补丁语义：只改原话重译、只改候选保留原话并标注人工修订、只改问题保留候选重校验", async () => {
  const ctx = setupRecon("intent-input-patch");
  const service = ctx.service;
  const created = await service.submitCommandIntent(ctx.ga, {
    operationId: "patch-create",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不侦察",
    candidate: { id: "patch-candidate", kind: "none", purpose: "初始候选" },
  });
  assert.equal(created.version, 1);
  assert.equal(ctx.calls(), 0);
  service.confirmCommandIntent(ctx.dm, {
    operationId: "patch-confirm-1",
    intentId: created.intentId,
    expectedVersion: 1,
  });
  const beforeCandidatePatch = ctx.calls();

  // 仅改候选：保留原话、跳过模型、标注人工修订并清除旧确认。
  const candidatePatch = await service.updateCommandIntent(ctx.ga, {
    operationId: "patch-candidate",
    intentId: created.intentId,
    expectedVersion: 1,
    candidate: { kind: "none", purpose: "人工修订候选" },
  });
  assert.equal(candidatePatch.version, 2);
  assert.equal(candidatePatch.status, "awaiting_confirmation");
  assert.equal(candidatePatch.originalText, "本轮不侦察");
  assert.equal(candidatePatch.inputKind, "combined");
  assert.equal(candidatePatch.candidateSource, "manual_revision");
  assert.equal(candidatePatch.translation.status, "skipped");
  assert.equal(ctx.calls(), beforeCandidatePatch);
  assert.equal(candidatePatch.candidate?.purpose, "人工修订候选");
  assert.equal(service.getCommandIntent(ctx.host, { intentId: created.intentId }).confirmation, undefined);

  // 仅改原话：重新翻译并替换候选。
  const textPatch = await service.updateCommandIntent(ctx.ga, {
    operationId: "patch-text",
    intentId: created.intentId,
    expectedVersion: 2,
    originalText: "改为明确不侦察",
  });
  assert.equal(textPatch.version, 3);
  assert.equal(textPatch.inputKind, "natural");
  assert.equal(textPatch.inputCandidate, null);
  assert.equal(textPatch.candidateSource, "translated");
  assert.equal(textPatch.translation.status, "ok");
  assert.equal(ctx.calls(), beforeCandidatePatch + 1);
  assert.equal(ctx.contexts().at(-1)?.originalText, "改为明确不侦察");
  assert.equal(ctx.contexts().at(-1)?.existingCandidate, undefined);
  assert.match(String(textPatch.candidate?.purpose), /模型翻译候选/);
  assert.equal(textPatch.originalText, "改为明确不侦察");

  // 仅改问题：保留候选并重新校验；非空问题使旧行动失效。
  service.confirmCommandIntent(ctx.dm, {
    operationId: "patch-confirm-3",
    intentId: created.intentId,
    expectedVersion: 3,
  });
  const questionPatch = await service.updateCommandIntent(ctx.ga, {
    operationId: "patch-questions",
    intentId: created.intentId,
    expectedVersion: 3,
    openQuestions: ["需要澄清是否保持观察"],
  });
  assert.equal(questionPatch.version, 4);
  assert.equal(questionPatch.status, "needs_clarification");
  assert.equal(questionPatch.candidate?.kind, "none");
  assert.equal(questionPatch.candidateSource, "translated");
  assert.equal(ctx.calls(), beforeCandidatePatch + 1);
  const afterQuestion = service.getCommandIntent(ctx.host, { intentId: created.intentId });
  assert.equal(afterQuestion.confirmation, undefined);
  const linkedIntake = service.store.readRound(0)!.intake[questionPatch.intakeId!]!;
  assert.equal(linkedIntake.status, "returned");
  assert.equal(linkedIntake.confirmation, undefined);

  const clearedQuestions = await service.updateCommandIntent(ctx.ga, {
    operationId: "patch-questions-clear",
    intentId: created.intentId,
    expectedVersion: 4,
    openQuestions: [],
  });
  assert.equal(clearedQuestions.status, "awaiting_confirmation");
  assert.equal(clearedQuestions.version, 5);
  assert.equal(clearedQuestions.candidate?.kind, "none");
  assert.equal(clearedQuestions.inputKind, "natural");
  assert.equal(ctx.calls(), beforeCandidatePatch + 1);

  // 明确清除原话必须同时给出候选；仅清除被拒且无写入。
  const beforeInvalidClear = hashFiles(ctx.env.saveDir);
  await assert.rejects(
    () =>
      service.updateCommandIntent(ctx.ga, {
        operationId: "patch-clear-invalid",
        intentId: created.intentId,
        expectedVersion: 5,
        originalText: null,
      }),
    (error: unknown) => assertCode(error, "INVALID_RUNTIME_INPUT"),
  );
  assert.deepEqual(hashFiles(ctx.env.saveDir), beforeInvalidClear);
  await assert.rejects(
    () =>
      service.updateCommandIntent(ctx.ga, {
        operationId: "patch-clear-invalid-candidate",
        intentId: created.intentId,
        expectedVersion: 5,
        originalText: null,
        candidate: { kind: "command", units: ["no-such-unit"], text: "无效候选" },
      }),
    (error: unknown) => error instanceof RuntimeError,
  );
  assert.deepEqual(hashFiles(ctx.env.saveDir), beforeInvalidClear);
  const clearedText = await service.updateCommandIntent(ctx.ga, {
    operationId: "patch-clear-valid",
    intentId: created.intentId,
    expectedVersion: 5,
    originalText: null,
    candidate: { kind: "none", purpose: "清除原话后的结构化候选" },
  });
  assert.equal(clearedText.version, 6);
  assert.equal(clearedText.status, "awaiting_confirmation");
  assert.equal(clearedText.originalText, null);
  assert.equal(clearedText.inputKind, "structured");
  assert.equal(clearedText.candidateSource, "manual_revision");
  assert.equal(clearedText.translation.status, "skipped");
  const versions = service.getCommandIntent(ctx.host, { intentId: created.intentId }).versions;
  assert.equal(versions.length, 6);
  assert.deepEqual(
    versions.map((item) => item.version),
    [1, 2, 3, 4, 5, 6],
  );
  assert.equal(versions[5]?.basedOnVersion, 5);
});

test("离线翻译匹配整句：复合机动/侦察待澄清，失败后可继续修订", async () => {
  const env = setupRuntime("intent-input-offline-sentence");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const ambiguous = await service.submitCommandIntent(dmBlue, {
    operationId: "offline-composite",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第一营待命，第二营机动",
  });
  assert.equal(ambiguous.status, "needs_clarification");
  assert.equal(ambiguous.candidate, null);
  assert.equal(ambiguous.openQuestions[0]?.code, "AMBIGUOUS_ORDERS");
  assert.equal(ambiguous.intakeId, undefined);
  assert.equal(Object.keys(service.store.readRound(0)!.intake).filter((id) => id === ambiguous.intakeId).length, 0);
  const intakeCount = Object.keys(service.store.readRound(0)!.intake).length;

  const revised = await service.updateCommandIntent(dmBlue, {
    operationId: "offline-composite-revise",
    intentId: ambiguous.intentId,
    expectedVersion: 1,
    originalText: "总部维持现状",
  });
  assert.equal(revised.version, 2);
  assert.equal(revised.status, "awaiting_confirmation");
  assert.equal(revised.candidate?.kind, "hold");
  assert.equal(typeof revised.intakeId, "string");
  assert.equal(Object.keys(service.store.readRound(0)!.intake).length, intakeCount + 1);
  const confirmed = service.confirmCommandIntent(dmBlue, {
    operationId: "offline-composite-confirm",
    intentId: ambiguous.intentId,
    expectedVersion: 2,
  });
  assert.equal(confirmed.status, "confirmed");

  const reconEnv = setupRuntime("intent-input-offline-recon");
  const recon = reconEnv.getService();
  const host = recon.authenticate(TOKENS.host);
  recon.openRound(host, { operationId: "offline-recon-open", reconRules: undefined });
  const dmRecon = recon.authenticate(reconEnv.tokens["blue:fulda"]!);
  const reconAmbig = await recon.submitCommandIntent(dmRecon, {
    operationId: "offline-recon-composite",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "第一营不侦察，第二营侦察",
  });
  assert.equal(reconAmbig.status, "needs_clarification");
  assert.equal(reconAmbig.openQuestions[0]?.code, "AMBIGUOUS_RECON");
  const reconFixed = await recon.updateCommandIntent(dmRecon, {
    operationId: "offline-recon-fix",
    intentId: reconAmbig.intentId,
    expectedVersion: 1,
    originalText: "本轮不侦察，保持观察",
  });
  assert.equal(reconFixed.status, "awaiting_confirmation");
  assert.equal(reconFixed.candidate?.kind, "none");
});
