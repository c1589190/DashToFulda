import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  canConfirmCommandIntent,
  canReadCommandIntent,
  canSubmitCommandIntent,
} from "../src/runtime/command-intent-access.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

test("命令意图文档示例可执行，列出 MCP 工具与工作台边界", async () => {
  const doc = readFileSync(resolve(process.cwd(), "docs/command-intent-preview.md"), "utf8");
  for (const tool of [
    "command_intent_submit",
    "command_intent_update",
    "command_intent_get",
    "command_intent_confirm",
    "command_intent_return",
    "command_intent_review",
    "command_intent_assess",
    "command_intent_adopt",
    "command_preview",
    "command_preview_group",
  ]) {
    assert.equal(doc.includes(tool), true, `文档缺少 ${tool}`);
  }
  for (const phrase of [
    "/api/runtime/commands",
    "/api/runtime/command-preview",
    "/api/runtime/call",
    "未发布预演",
    "GM Agent",
    "DM Agent",
    "STALE_PREVIEW_VERSION",
    "仅 `context.read`",
    "仅 `action.record`",
    "最小收据",
    "inputKind",
    "natural | structured | combined",
    "legacy",
    "manual_revision",
    "availableSeats",
    "INTENT_INTAKE_CONFLICT",
    "整句",
    "command_intent_assess",
    "command_intent_adopt",
    "assessments",
    "assessmentId",
    "/api/runtime/command-preview-group",
    "command_preview_group",
    "selectionDigest",
    "MOVE_ROUTE_MISSING",
    "MOVE_SPEED_MISSING",
    "SORTIE_CAPACITY_EXCEEDED",
    "UNIT_REUSED",
    "PREVIEW_BASELINE_UNAVAILABLE",
    "remainingKm",
    "level",
    "previewUnavailable",
    "受限视角",
  ]) {
    assert.equal(doc.includes(phrase), true, `文档缺少 ${phrase}`);
  }
  const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]!);
  assert.equal(blocks.length, 6);
  const parsed = blocks.map((block) => JSON.parse(block) as Record<string, unknown>);
  const submitInput = parsed[0]!;
  const updateInput = parsed[1]!;
  const confirmInput = parsed[2]!;
  const previewInput = parsed[3]!;
  const assessInput = parsed[4]!;
  const adoptInput = parsed[5]!;

  const env = setupRuntime("command-intent-docs");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "docs-assess-delegate",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  const ga = service.authenticate(TOKENS.ga);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const submitted = await service.submitCommandIntent(host, {
    ...submitInput,
    openingHour: 0,
  } as never);
  assert.equal(submitted.status, "awaiting_confirmation");
  assert.equal(submitted.seat, "blue:fulda");
  const updated = await service.updateCommandIntent(host, {
    ...updateInput,
    openingHour: 0,
    intentId: submitted.intentId,
    expectedVersion: 1,
  } as never);
  assert.equal(updated.version, 2);
  assert.match(updated.originalText ?? "", /保持戒备/);
  const confirmed = service.confirmCommandIntent(dmBlue, {
    ...confirmInput,
    openingHour: 0,
    intentId: submitted.intentId,
    expectedVersion: 2,
    intentVersion: 2,
    contentDigest: updated.contentDigest,
  } as never);
  assert.equal(confirmed.status, "confirmed");
  const firstPreview = service.previewCommand(host, {
    intentId: submitted.intentId,
    intentVersion: 2,
    openingHour: 0,
  });
  assert.equal(firstPreview.previewOnly, true);
  assert.equal(firstPreview.published, false);
  const preview = service.previewCommand(host, {
    ...previewInput,
    openingHour: 0,
    intentId: submitted.intentId,
    intentVersion: 2,
    baselineDigest: firstPreview.baselineDigest,
    rulesVersion: firstPreview.rulesVersion,
  } as never);
  assert.deepEqual(preview, firstPreview);
  assert.equal(preview.status, "ready");

  // 审核与采纳示例可执行；旧 command_intent_review 仍只读且按版本返回意见。
  service.setCommandAssessmentModel({
    name: "docs-assessment-model",
    assess() {
      return {
        findings: [
          {
            code: "MISSING_CONDITION",
            category: "missing_condition",
            message: "原话要求保持戒备，候选未显式写出条件",
            actionId: "move-1",
          },
        ],
        suggestedCandidate: {
          ...(submitInput.candidate as Record<string, unknown>),
          actions: [
            {
              actionId: "move-1",
              type: "move",
              targetUnitIds: ["blue-11acr"],
              parameters: {
                to: { lon: 9.71, lat: 50.615 },
                route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.71, lat: 50.615 }],
                baseSpeedKmPerHour: 40,
                terrain: "paved",
              },
              conditions: [{ type: "stay-alert" }],
            },
          ],
        },
      };
    },
  });
  const assessed = await service.assessCommandIntent(host, {
    ...assessInput,
    openingHour: 0,
    intentId: submitted.intentId,
    expectedVersion: 2,
    contentDigest: updated.contentDigest,
  } as never);
  assert.equal(assessed.status, "completed");
  assert.equal(assessed.findings.length, 1);
  assert.equal(service.getCommandIntent(host, { intentId: submitted.intentId, openingHour: 0 }).assessments?.length, 1);
  const beforeReadonlyReview = readFileSync(`${env.saveDir}/work/rounds/H000.json`, "utf8");
  const reviewReadonly = service.reviewCommandIntents(host, { openingHour: 0, includePreview: false });
  assert.equal(reviewReadonly.intents[0]?.assessments?.length, 1);
  assert.equal(readFileSync(`${env.saveDir}/work/rounds/H000.json`, "utf8"), beforeReadonlyReview);
  const adopted = service.adoptCommandIntent(ga, {
    ...adoptInput,
    openingHour: 0,
    intentId: submitted.intentId,
    expectedVersion: 2,
    contentDigest: updated.contentDigest,
    assessmentId: assessed.assessmentId,
  } as never);
  assert.equal((adopted as Record<string, unknown>).adopted, true);
  assert.equal((adopted as Record<string, unknown>).version, 3);
  assert.equal((adopted as Record<string, unknown>).status, "awaiting_confirmation");
});


test("权限表与委托读写分离实现一致", () => {
  const env = setupRuntime("command-intent-docs-permissions");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const readOnly = service.grantDelegation(host, {
    operationId: "docs-grant-read",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  }).delegation;
  const ga = () => service.authenticateDetail(TOKENS.ga).auth;
  assert.equal(canReadCommandIntent(ga(), "blue:fulda"), true);
  assert.equal(canSubmitCommandIntent(ga(), "blue:fulda"), false);
  assert.equal(canConfirmCommandIntent(ga(), "blue:fulda"), false);
  assert.equal(canSubmitCommandIntent(ga(), "red:fulda"), false);
  service.revokeDelegation(host, {
    operationId: "docs-revoke-read",
    delegationId: readOnly.delegationId,
  });
  const writeOnly = service.grantDelegation(host, {
    operationId: "docs-grant-write",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["action.record"],
  }).delegation;
  assert.equal(canReadCommandIntent(ga(), "blue:fulda"), false);
  assert.equal(canSubmitCommandIntent(ga(), "blue:fulda"), true);
  assert.equal(canConfirmCommandIntent(ga(), "blue:fulda"), false);
  service.revokeDelegation(host, {
    operationId: "docs-revoke-write",
    delegationId: writeOnly.delegationId,
  });
  service.grantDelegation(host, {
    operationId: "docs-grant-both",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  assert.equal(canReadCommandIntent(ga(), "blue:fulda"), true);
  assert.equal(canSubmitCommandIntent(ga(), "blue:fulda"), true);
  assert.equal(canConfirmCommandIntent(ga(), "blue:fulda"), false);
  const gmAuth = service.authenticateDetail(TOKENS.gm).auth;
  assert.equal(canReadCommandIntent(gmAuth, "red:fulda"), true);
  assert.equal(canSubmitCommandIntent(gmAuth, "red:fulda"), true);
  assert.equal(canConfirmCommandIntent(gmAuth, "red:fulda"), false);
  const hostAuth = service.authenticateDetail(TOKENS.host).auth;
  assert.equal(canReadCommandIntent(hostAuth, "red:fulda"), true);
  assert.equal(canSubmitCommandIntent(hostAuth, "red:fulda"), true);
  assert.equal(canConfirmCommandIntent(hostAuth, "red:fulda"), false);
  const dmAuth = service.authenticateDetail(env.tokens["blue:fulda"]!).auth;
  assert.equal(canReadCommandIntent(dmAuth, "blue:fulda"), true);
  assert.equal(canSubmitCommandIntent(dmAuth, "blue:fulda"), true);
  assert.equal(canConfirmCommandIntent(dmAuth, "blue:fulda"), true);
  assert.equal(canReadCommandIntent(dmAuth, "red:fulda"), false);
  assert.equal(canSubmitCommandIntent(dmAuth, "red:fulda"), false);
  assert.equal(canConfirmCommandIntent(dmAuth, "red:fulda"), false);
});
