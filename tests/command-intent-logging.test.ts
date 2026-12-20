import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeError } from "../src/runtime/errors.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

test("命令意图与预演日志只记录阶段/计数/耗时/错误码，不泄露原话、候选、模型回复、凭据和预演正文", async () => {
  const env = setupRuntime("command-intent-logging");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const securityToken = env.tokens["blue:fulda"]!;

  service.setCommandTranslationModel({
    name: "log-sensitive-model",
    translate() {
      throw new RuntimeError(
        "AGENT_MODEL_FAILED",
        "PRIVATE_MODEL_REPLY_LOG full conversation with Bearer secret-token-xyz",
      );
    },
  });
  const failed = await service.submitCommandIntent(dmBlue, {
    operationId: "log-translation-failed",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "PRIVATE_ORIGINAL_LOG_TEXT 第11装甲骑兵团机动",
  });
  assert.equal(failed.status, "needs_clarification");
  assert.equal(failed.translationErrorCode, "AGENT_MODEL_FAILED");

  const moved = await service.submitCommandIntent(dmHq, {
    operationId: "log-preview-submit",
    stage: "orders",
    seat: "blue:hq",
    originalText: "PRIVATE_ORIGINAL_SECOND 总部维持现状并下达航空任务",
    candidate: {
      id: "PRIVATE_CANDIDATE_ID_LOG",
      kind: "hold",
      units: [],
      text: "PRIVATE_FORMATTED_COMMAND_LOG",
      airOrders: [
        {
          shareId: "log-cap",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 2,
        },
      ],
    },
  });
  assert.equal(moved.status, "awaiting_confirmation");
  service.setCommandTranslationModel({
    name: "log-success-model",
    translate() {
      return {
        candidate: {
          kind: "hold",
          units: [],
          text: "PRIVATE_MODEL_FORMATTED_LOG",
        },
      };
    },
  });
  const translated = await service.submitCommandIntent(dmHq, {
    operationId: "log-translation-ok",
    stage: "orders",
    seat: "blue:hq",
    originalText: "PRIVATE_ORIGINAL_TRANSLATED 维持待命",
  });
  assert.equal(translated.status, "awaiting_confirmation");
  service.previewCommand(host, { intentId: moved.intentId, intentVersion: 1 });
  service.reviewCommandIntents(host, { openingHour: 0 });
  service.getCommandIntent(host, { intentId: moved.intentId, version: 1 });

  // 失败路径同样包含稳定错误码与阶段，且不带上任何正文。
  assert.throws(
    () =>
      service.previewCommand(host, {
        intentId: moved.intentId,
        baselineDigest: "wrong-baseline",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PREVIEW_BASELINE_MISMATCH",
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(host, {
        operationId: "log-host-confirm",
        intentId: moved.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNAUTHORIZED_CONFIRMATION",
  );

  const records = env.sink.records;
  const serialized = JSON.stringify(records);
  for (const secret of [
    "PRIVATE_ORIGINAL_LOG_TEXT",
    "PRIVATE_ORIGINAL_SECOND",
    "PRIVATE_FORMATTED_COMMAND_LOG",
    "PRIVATE_CANDIDATE_ID_LOG",
    "PRIVATE_MODEL_REPLY_LOG",
    "PRIVATE_ORIGINAL_TRANSLATED",
    "PRIVATE_MODEL_FORMATTED_LOG",
    "secret-token-xyz",
    "未发布预演",
    "接触阈值",
    "org-chart-preview-body",
    TOKENS.host,
    TOKENS.ga,
    TOKENS.gm,
    securityToken,
  ]) {
    assert.equal(serialized.includes(secret), false, `日志泄露 ${secret}`);
  }
  const translationFailed = records.find(
    (record) => record.event === "command_intent.translation.failed",
  );
  assert.ok(translationFailed);
  assert.equal(translationFailed.phase, "orders");
  assert.equal(translationFailed.errorCode, "AGENT_MODEL_FAILED");
  assert.equal(translationFailed.result, "failed");
  assert.equal(typeof translationFailed.durationMs, "number");
  assert.equal(translationFailed.counts?.modelCalls, 1);
  assert.equal(translationFailed.counts?.officialStateChanged, 0);
  assert.equal(translationFailed.message, undefined);

  const translationOk = records.find(
    (record) => record.event === "command_intent.translation.completed",
  );
  assert.ok(translationOk);
  assert.equal(translationOk.phase, "orders");
  assert.equal(translationOk.result, "ok");
  assert.equal(typeof translationOk.durationMs, "number");
  assert.equal(translationOk.counts?.modelCalls, 1);
  assert.equal(translationOk.counts?.modelName, "log-success-model");
  assert.equal(translationOk.counts?.candidatePresent, 1);

  const submitOk = records.find(
    (record) =>
      record.event === "runtime.command_intent_submit" &&
      record.result === "ok" &&
      record.counts?.awaiting === 1,
  );
  assert.ok(submitOk);
  assert.equal(submitOk.phase, undefined);
  assert.equal(typeof submitOk.durationMs, "number");
  assert.equal(submitOk.errorCode, undefined);

  const previewOk = records.find(
    (record) => record.event === "runtime.command_preview" && record.result === "ok",
  );
  assert.ok(previewOk);
  assert.equal(previewOk.phase, "preview");
  assert.equal(typeof previewOk.durationMs, "number");
  assert.equal(previewOk.counts?.officialStateChanged, 0);
  assert.equal(typeof previewOk.counts?.airTasks, "number");
  const previewRejected = records.find(
    (record) =>
      record.event === "runtime.command_preview" &&
      record.result === "rejected" &&
      record.errorCode === "PREVIEW_BASELINE_MISMATCH",
  );
  assert.ok(previewRejected);
  assert.equal(previewRejected.counts?.officialStateChanged, 0);

  const confirmRejected = records.find(
    (record) =>
      record.event === "runtime.command_intent_confirm" &&
      record.result === "rejected" &&
      record.errorCode === "UNAUTHORIZED_CONFIRMATION",
  );
  assert.ok(confirmRejected);
  assert.equal(confirmRejected.counts?.officialStateChanged, false);
  const review = records.find((record) => record.event === "runtime.command_intent_review");
  assert.ok(review);
  assert.equal(review.counts?.officialStateChanged, 0);
  const get = records.find((record) => record.event === "runtime.command_intent_get");
  assert.ok(get);
  assert.equal(typeof get.durationMs, "number");
});
