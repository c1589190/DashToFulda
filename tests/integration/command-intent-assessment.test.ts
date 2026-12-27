import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { listenViewerServer } from "../../src/viewer/server.js";
import { RuntimeError } from "../../src/runtime/errors.js";
import { hashFiles } from "../helpers.js";
import { TOKENS, openOrdersStage, setupRuntime } from "../runtime-helpers.js";

test('外部 GA：纯原话不启动翻译，建议不改目标，异议、采纳及逐版本复审', async()=>{
  const env=setupRuntime('external-review'), {service:s,host}=openOrdersStage(env);
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:true});
  const seat='blue:fulda', dm=s.authenticate(env.tokens[seat]!),ga=s.authenticate(TOKENS.ga);
  s.grantDelegation(host,{operationId:'grant',delegateParticipantId:'ga-1',seats:[seat]});
  let calls=0;
  s.setCommandTranslationModel({translate(){calls++;throw Error()}});
  const original=await s.submitCommandIntent(dm,{operationId:'original',seat,stage:'orders',originalText:'待命'});
  assert.equal(calls,0);
  const base={intentId:original.intentId,expectedVersion:1,contentDigest:original.contentDigest};
  const proposed={...base,operationId:'propose',decision:'question' as const,questions:['确认待命？'],
    suggestedCandidate:{kind:'hold',units:[]},reasons:[{actionId:'intent',reason:'保持当前位置'}]};
  assert.throws(()=>s.submitCommandAssessment(dm,proposed));
  const a=s.submitCommandAssessment(ga,proposed);
  assert.equal(a.findings.length,2);
  const adopt={...base,assessmentId:a.assessmentId,operationId:'adopt'};
  assert.throws(()=>s.adoptCommandIntent(ga,adopt));
  await s.adoptCommandIntent(dm,adopt);
  const i=s.store.readRound(0)!.commandInterpretations![original.intentId]!;
  assert.equal(i.currentVersion,2);
  const current={intentId:i.intentId,expectedVersion:2,intentVersion:2,contentDigest:i.contentDigest};
  const confirm={...current,operationId:'confirm'};
  assert.throws(()=>s.confirmCommandIntent(dm,confirm));
  const review={...current,operationId:'approve',decision:'approve' as const,reasons:proposed.reasons};
  assert.throws(()=>s.submitCommandAssessment(ga,{...review,suggestedCandidate:{kind:'command'}}));
  s.submitCommandAssessment(ga,review);
  assert.throws(()=>s.confirmCommandIntent(ga,confirm));
  assert.equal(s.confirmCommandIntent(dm,confirm).status,'confirmed');
  assert.equal(calls,0);
});

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

function moveCandidate(to = { lon: 9.71, lat: 50.61 }, id = "assess-blue-move") {
  return {
    id,
    kind: "command",
    publicIntent: "redeploy",
    units: ["blue-11acr"],
    actions: [
      {
        actionId: "move-1",
        type: "move",
        targetUnitIds: ["blue-11acr"],
        parameters: { to },
      },
    ],
    text: "第11装甲骑兵团撤退",
  };
}

test("语义审核按版本保存且不改确认/摘要；无原话与审核失败可恢复，采纳仅对有效改动建新版", async () => {
  const env = setupRuntime("intent-assessment");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  const guest = service.grantDelegation(host, {
    operationId: "assessment-ga-grant",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  }).delegation;
  const ga = service.authenticate(TOKENS.ga);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);

  // 结构化直交没有原话：离线审核明确无法判断原意。
  const structured = await service.submitCommandIntent(dmBlue, {
    operationId: "assessment-structured",
    stage: "orders",
    seat: "blue:fulda",
    candidate: { id: "structured-hold", kind: "hold", units: [] },
  });
  const noText = await service.assessCommandIntent(ga, {
    operationId: "assessment-no-text",
    intentId: structured.intentId,
    expectedVersion: 1,
    contentDigest: structured.contentDigest,
  });
  assert.equal(noText.status, "completed");
  assert.equal(noText.findings[0]?.code, "NO_ORIGINAL_TEXT");
  assert.equal(noText.findings[0]?.category, "missing_original_text");
  assert.equal(noText.reviewer.participantId, "ga-1");
  assert.equal(noText.reviewer.source, "ga");
  const afterNoText = service.getCommandIntent(host, { intentId: structured.intentId });
  assert.equal(afterNoText.currentVersion, 1);
  assert.equal(afterNoText.contentDigest, structured.contentDigest);
  assert.equal(afterNoText.assessments?.length, 1);
  assert.equal(afterNoText.confirmation, undefined);

  // 原话要求留营掩护而候选全团撤退：意见含依据与行动引用，审核前后确认和摘要不变。
  const created = await service.submitCommandIntent(dmBlue, {
    operationId: "assessment-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团撤退，留一个营掩护",
    candidate: moveCandidate(),
  });
  assert.equal(created.status, "awaiting_confirmation");
  const confirmed = service.confirmCommandIntent(dmBlue, {
    operationId: "assessment-confirm",
    intentId: created.intentId,
    expectedVersion: 1,
    intentVersion: 1,
    contentDigest: created.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");
  const beforeAssess = service.getCommandIntent(host, { intentId: created.intentId });
  const beforeFiles = hashFiles(env.saveDir);
  const suggestion = {
    ...moveCandidate({ lon: 9.72, lat: 50.6 }, "assess-blue-move"),
    actions: [
      {
        actionId: "move-1",
        type: "move",
        targetUnitIds: ["blue-11acr"],
        parameters: { to: { lon: 9.72, lat: 50.6 } },
        conditions: [{ type: "leave-battalion-cover" }],
      },
    ],
  };
  let reviewerCalls = 0;
  service.setCommandAssessmentModel({
    name: "capture-assessment-model",
    assess(context) {
      reviewerCalls += 1;
      assert.equal(context.originalText, "第11装甲骑兵团撤退，留一个营掩护");
      return {
        findings: [
          {
            code: "MISSING_COVER_CONDITION",
            category: "missing_condition",
            message: "原话要求留一个营掩护，候选未体现掩护条件",
            actionId: "move-1",
            basis: "原话保留条件与动作列表对比",
          },
        ],
        suggestedCandidate: suggestion,
        // 模型自报认证/审核者/确认字段必须被忽略。
        reviewer: { participantId: "host-1", role: "host" },
        confirmed: true,
        status: "confirmed",
      } as never;
    },
  });
  const assessed = await service.assessCommandIntent(ga, {
    operationId: "assessment-missing-condition",
    intentId: created.intentId,
    expectedVersion: 1,
    contentDigest: created.contentDigest,
  });
  assert.equal(reviewerCalls, 1);
  assert.equal(assessed.status, "completed");
  assert.equal(assessed.findings.length, 1);
  assert.equal(assessed.findings[0]?.category, "missing_condition");
  assert.equal(assessed.findings[0]?.actionId, "move-1");
  assert.equal(assessed.reviewer.participantId, "ga-1");
  assert.equal(assessed.reviewer.role, "ga");
  assert.equal("confirmed" in assessed, false);
  const afterAssess = service.getCommandIntent(host, { intentId: created.intentId });
  assert.equal(afterAssess.currentVersion, 1);
  assert.equal(afterAssess.contentDigest, created.contentDigest);
  assert.deepEqual(afterAssess.confirmation, beforeAssess.confirmation);
  assert.equal(afterAssess.status, "confirmed");
  assert.deepEqual(afterAssess.assessments, [assessed]);
  const review = service.reviewCommandIntents(host, { includePreview: false });
  const reviewed = review.intents.find((item) => item.intentId === created.intentId) as Record<string, unknown>;
  assert.equal((reviewed.assessments as unknown[]).length, 1);
  const dirty = hashFiles(env.saveDir);
  assert.equal(dirty["current.json"], beforeFiles["current.json"]);
  assert.equal(dirty["opening.json"], beforeFiles["opening.json"]);

  // 重启恢复审核记录。
  const restarted = env.restart();
  const host2 = restarted.authenticate(TOKENS.host);
  const recovered = restarted.getCommandIntent(host2, { intentId: created.intentId });
  assert.equal(recovered.assessments?.length, 1);
  assert.equal(recovered.assessments?.[0]?.assessmentId, assessed.assessmentId);

  // HTTP 对应操作与 MCP 共享服务一致：采纳有效改动生成新版并清除旧确认。
  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
    runtime: restarted,
  });
  let adopted: Record<string, unknown>;
  try {
    const response = await fetch(`${running.url.replace(/\/$/, "")}/api/runtime/call`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKENS.ga}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: "command_intent_adopt",
        input: {
          operationId: "assessment-adopt",
          openingHour: 0,
          intentId: created.intentId,
          expectedVersion: 1,
          contentDigest: created.contentDigest,
          assessmentId: assessed.assessmentId,
        },
      }),
    });
    assert.equal(response.status, 200);
    const payload = (await response.json()) as { ok: boolean; result: Record<string, unknown> };
    assert.equal(payload.ok, true);
    adopted = payload.result;
  } finally {
    await running.close();
  }
  assert.equal(adopted.adopted, true);
  assert.equal(adopted.changed, true);
  assert.equal(adopted.version, 2);
  assert.equal(adopted.status, "awaiting_confirmation");
  const afterAdopt = restarted.getCommandIntent(host2, { intentId: created.intentId });
  assert.equal(afterAdopt.currentVersion, 2);
  assert.equal(afterAdopt.confirmation, undefined);
  assert.equal(afterAdopt.assessments?.length, 0);
  const intake = restarted.store.readRound(0)!.intake[created.intakeId!]!;
  assert.equal(intake.status, "awaiting_confirmation");
  assert.equal(intake.confirmation, undefined);
  assert.equal(intake.currentVersion, 2);

  // 重复采纳同一操作只执行一次；旧版本/旧意见被拒绝。
  const replay = restarted.adoptCommandIntent(ga, {
    operationId: "assessment-adopt",
    openingHour: 0,
    intentId: created.intentId,
    expectedVersion: 1,
    contentDigest: created.contentDigest,
    assessmentId: assessed.assessmentId,
  });
  assert.deepEqual(replay, adopted);
  assert.equal(restarted.getCommandIntent(host2, { intentId: created.intentId }).currentVersion, 2);
  assert.throws(
    () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-stale-version",
        intentId: created.intentId,
        expectedVersion: 1,
        contentDigest: created.contentDigest,
        assessmentId: assessed.assessmentId,
      }),
    (error: unknown) => assertCode(error, "VERSION_CONFLICT"),
  );
  assert.throws(
    () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-stale-content",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: created.contentDigest,
        assessmentId: assessed.assessmentId,
      }),
    (error: unknown) => assertCode(error, "STALE_ASSESSMENT"),
  );

  // 无改动建议不产生新版本；无建议、失败审核与无效建议均被拒绝且不写新版本。
  restarted.setCommandAssessmentModel({
    name: "same-candidate-model",
    assess() {
      return { findings: [], suggestedCandidate: suggestion };
    },
  });
  const current2 = restarted.getCommandIntent(host2, { intentId: created.intentId });
  const same = await restarted.assessCommandIntent(ga, {
    operationId: "assessment-same",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current2.contentDigest,
  });
  const noChange = restarted.adoptCommandIntent(ga, {
    operationId: "assessment-adopt-nochange",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current2.contentDigest,
    assessmentId: same.assessmentId,
  });
  assert.equal(noChange.adopted, false);
  assert.equal(noChange.changed, false);
  assert.equal(noChange.version, 2);
  assert.equal(restarted.getCommandIntent(host2, { intentId: created.intentId }).currentVersion, 2);

  restarted.setCommandAssessmentModel({
    name: "no-suggestion-model",
    assess() {
      return { findings: [{ code: "NOTE", message: "仅提示" }] };
    },
  });
  const note = await restarted.assessCommandIntent(ga, {
    operationId: "assessment-note",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current2.contentDigest,
  });
  assert.throws(
    () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-no-suggestion",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: current2.contentDigest,
        assessmentId: note.assessmentId,
      }),
    (error: unknown) => assertCode(error, "ASSESSMENT_NO_SUGGESTION"),
  );

  restarted.setCommandAssessmentModel({
    name: "failing-model",
    assess() {
      throw new RuntimeError("AGENT_MODEL_FAILED", "PRIVATE_ASSESS_FAILURE_TOKEN");
    },
  });
  const failed = await restarted.assessCommandIntent(ga, {
    operationId: "assessment-failed",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current2.contentDigest,
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "AGENT_MODEL_FAILED");
  assert.equal(failed.findings.length, 0);
  assert.throws(
    () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-failed",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: current2.contentDigest,
        assessmentId: failed.assessmentId,
      }),
    (error: unknown) => assertCode(error, "ASSESSMENT_NOT_COMPLETED"),
  );

  restarted.setCommandAssessmentModel({
    name: "invalid-suggestion-model",
    assess() {
      return {
        findings: [{ code: "SUGGEST", message: "建议改为不存在的单位" }],
        suggestedCandidate: {
          id: "assess-blue-move",
          kind: "command",
          units: ["no-such-unit"],
          actions: [],
        },
      };
    },
  });
  const invalid = await restarted.assessCommandIntent(ga, {
    operationId: "assessment-invalid-suggestion",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current2.contentDigest,
  });
  const beforeInvalidAdopt = hashFiles(env.saveDir);
  assert.throws(
    () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-invalid",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: current2.contentDigest,
        assessmentId: invalid.assessmentId,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code.length > 0,
  );
  assert.deepEqual(hashFiles(env.saveDir), beforeInvalidAdopt);
  assert.equal(restarted.getCommandIntent(host2, { intentId: created.intentId }).currentVersion, 2);

  // 纯读用户只能查看获准意见，不能发起审核；仅写委托也不能读取。
  const readOnly = restarted.assignParticipant(host2, {
    operationId: "assessment-assign-read",
    participantId: "ga-read-only",
    displayName: "GA 只读",
    kind: "agent",
    role: "ga",
    credential: "ga-read-only-token-0123456789",
  });
  assert.ok(readOnly.credential);
  restarted.grantDelegation(host2, {
    operationId: "assessment-grant-read",
    delegateParticipantId: "ga-read-only",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  });
  const reader = restarted.authenticate("ga-read-only-token-0123456789");
  const viewed = restarted.getCommandIntent(reader, { intentId: created.intentId });
  assert.equal((viewed.assessments?.length ?? 0) >= 1, true);
  assert.equal(viewed.assessments?.some((item) => item.assessmentId === failed.assessmentId), true);
  await assert.rejects(
    async () =>
      restarted.assessCommandIntent(reader, {
        operationId: "assessment-reader-denied",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: viewed.contentDigest,
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );

  // 撤权后的旧委托不能采纳；重新获权后可采纳并产生新版本。
  const current3Source = restarted.setCommandAssessmentModel({
    name: "final-suggestion-model",
    assess() {
      return {
        findings: [{ code: "ADJUST", category: "adjustment", message: "建议微调终点", actionId: "move-1" }],
        suggestedCandidate: {
          ...moveCandidate({ lon: 9.73, lat: 50.59 }, "assess-blue-move"),
          actions: [
            {
              actionId: "move-1",
              type: "move",
              targetUnitIds: ["blue-11acr"],
              parameters: { to: { lon: 9.73, lat: 50.59 } },
              conditions: [{ type: "leave-battalion-cover" }],
            },
          ],
        },
      };
    },
  });
  void current3Source;
  const current3 = restarted.getCommandIntent(host2, { intentId: created.intentId });
  const finalAssess = await restarted.assessCommandIntent(ga, {
    operationId: "assessment-final",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current3.contentDigest,
  });
  restarted.revokeDelegation(host2, {
    operationId: "assessment-revoke-ga",
    delegationId: guest.delegationId,
  });
  const beforeRevokedAdopt = hashFiles(env.saveDir);
  await assert.rejects(
    async () =>
      restarted.adoptCommandIntent(ga, {
        operationId: "assessment-adopt-revoked",
        intentId: created.intentId,
        expectedVersion: 2,
        contentDigest: current3.contentDigest,
        assessmentId: finalAssess.assessmentId,
      }),
    (error: unknown) => error instanceof RuntimeError && ["PERMISSION_DENIED", "INVALID_CREDENTIAL", "PARTICIPANT_REVOKED", "NO_ACTIVE_APPOINTMENT"].includes(error.code),
  );
  assert.deepEqual(hashFiles(env.saveDir), beforeRevokedAdopt);
  // DM 本席有更新权限，可采纳仍匹配当前版本的审核建议。
  const dmAdopted = restarted.adoptCommandIntent(dmBlue, {
    operationId: "assessment-adopt-dm",
    intentId: created.intentId,
    expectedVersion: 2,
    contentDigest: current3.contentDigest,
    assessmentId: finalAssess.assessmentId,
  });
  assert.equal(dmAdopted.adopted, true);
  assert.equal(dmAdopted.version, 3);
  assert.equal(dmAdopted.status, "awaiting_confirmation");
  const finalIntent = restarted.getCommandIntent(host2, { intentId: created.intentId });
  assert.equal(finalIntent.currentVersion, 3);
  assert.equal(finalIntent.confirmation, undefined);
  assert.equal(finalIntent.assessments?.length, 0);
  assert.equal(JSON.stringify(restarted.reviewCommandIntents(host2, { includePreview: false })).includes("PRIVATE_ASSESS_FAILURE_TOKEN"), false);
});
