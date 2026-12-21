import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { hashFiles } from "./helpers.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

function moveCandidate(unitId: string, to: { lon: number; lat: number }, type = "move") {
  return {
    id: `preview-${type}-${unitId}`,
    kind: "command",
    publicIntent: "redeploy",
    units: [unitId],
    actions: [
      {
        actionId: "move-1",
        type,
        targetUnitIds: [unitId],
        parameters: { to },
      },
    ],
    text: "预演测试命令",
  };
}

test("预演绑定版本、基线与规则，拒绝过期版本、未授权与无效/缺失候选", async () => {
  const env = setupRuntime("command-preview-errors");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);
  const host = service.authenticate(TOKENS.host);
  const created = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-errors-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团机动",
    candidate: moveCandidate("blue-11acr", { lon: 9.75, lat: 50.6 }),
  });
  const updated = await service.updateCommandIntent(dmBlue, {
    operationId: "preview-errors-update",
    intentId: created.intentId,
    expectedVersion: 1,
    originalText: "第11装甲骑兵团机动到修正位置",
    candidate: moveCandidate("blue-11acr", { lon: 9.78, lat: 50.6 }),
  });
  assert.equal(updated.version, 2);
  assert.throws(
    () =>
      service.previewCommand(host, {
        intentId: created.intentId,
        intentVersion: 1,
      }),
    (error: unknown) =>
      error instanceof RuntimeError &&
      error.code === "STALE_PREVIEW_VERSION" &&
      error.details?.currentVersion === 2,
  );
  assert.throws(
    () =>
      service.previewCommand(host, {
        intentId: created.intentId,
        baselineDigest: "deadbeef",
      }),
    (error: unknown) => assertCode(error, "PREVIEW_BASELINE_MISMATCH"),
  );
  assert.throws(
    () =>
      service.previewCommand(host, {
        intentId: created.intentId,
        rulesVersion: "R2",
      }),
    (error: unknown) => assertCode(error, "PREVIEW_RULES_MISMATCH"),
  );
  assert.throws(
    () => service.previewCommand(dmRed, { intentId: created.intentId }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );

  // 无效候选（未知单位）：意图保留原话，预演返回可定位错误。
  const invalid = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-invalid-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "让不存在的单位前进",
    candidate: moveCandidate("no-such-unit", { lon: 9.7, lat: 50.6 }),
  });
  assert.equal(invalid.status, "needs_clarification");
  assert.equal(typeof invalid.validationErrorCode, "string");
  const invalidPreview = service.previewCommand(dmBlue, { intentId: invalid.intentId });
  assert.equal(invalidPreview.status, "invalid");
  assert.ok(invalidPreview.errors.length > 0);
  assert.equal(invalidPreview.errors[0]!.code, invalid.validationErrorCode);
  assert.equal(invalidPreview.previewOnly, true);
  assert.equal(invalidPreview.published, false);

  // 缺失单位：编制内可指挥但正式盘面未部署。
  const missingEnv = setupRuntime("command-preview-missing-unit");
  const openingPath = join(missingEnv.saveDir, "opening.json");
  const snapshot = JSON.parse(readFileSync(openingPath, "utf8")) as {
    state: { units: Record<string, unknown> };
  };
  delete snapshot.state.units["blue-3ad"];
  writeFileSync(openingPath, JSON.stringify(snapshot));
  const { service: missingService } = openOrdersStage(missingEnv);
  const missingDm = missingService.authenticate(missingEnv.tokens["blue:fulda"]!);
  const missing = await missingService.submitCommandIntent(missingDm, {
    operationId: "preview-missing-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第3装甲师移动到新位置",
    candidate: moveCandidate("blue-3ad", { lon: 9.7, lat: 50.6 }),
  });
  const missingPreview = missingService.previewCommand(missingDm, {
    intentId: missing.intentId,
  });
  assert.equal(missingPreview.status, "invalid");
  assert.equal(missingPreview.errors.some((item) => item.code === "MISSING_UNIT"), true);
  assert.equal(missingPreview.errors[0]?.unitId, "blue-3ad");
  const beforeOfficial = hashFiles(missingEnv.saveDir);
  missingService.previewCommand(missingDm, { intentId: missing.intentId });
  assert.deepEqual(hashFiles(missingEnv.saveDir), beforeOfficial);
});
