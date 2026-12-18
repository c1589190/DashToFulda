import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { setupRuntime, prepareFrozenRound0, TOKENS } from "./runtime-helpers.js";

test("GM 分工、工作稿版本、试算差异、审签发布与战报送达", () => {
  const env = setupRuntime("dm-gm-adjudication");
  const prepared = prepareFrozenRound0(env, { withAction: true });
  let service = env.getService();
  let host = service.authenticate(TOKENS.host);

  // 主推按阶段分派任务；非负责 GM 不能读取或修改该任务工作稿。
  const task = service.assignTask(host, {
    operationId: "assign-task-3a",
    assigneeParticipantId: "gm-1",
    phase: "3B",
    theater: "fulda",
    relatedActionIds: ["A01"],
    openQuestions: ["确认近援效果"],
  });
  assert.equal(task.status, "open");
  const gm1 = service.authenticate(TOKENS.gm);
  const gm2 = service.authenticate(TOKENS.gm2);
  assert.throws(
    () =>
      service.saveAdjudicationDraft(gm2, {
        operationId: "gm2-draft",
        taskId: task.taskId,
        refereeInput: prepared.referee as never,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "TASK_NOT_ASSIGNED",
  );

  const draft1 = service.saveAdjudicationDraft(gm1, {
    operationId: "draft-1",
    taskId: task.taskId,
    refereeInput: prepared.referee as never,
    notes: "PRIVATE_ADJUDICATION_NOTES",
    openQuestions: ["确认近援效果"],
    revisionReason: "初稿",
  });
  assert.equal(draft1.version, 1);
  assert.equal(draft1.hasRefereeInput, true);
  assert.deepEqual(draft1.actionIds, ["A01"]);

  // 修改工作稿需预期版本，版本变更保留历史。
  assert.throws(
    () =>
      service.saveAdjudicationDraft(gm1, {
        operationId: "draft-stale",
        draftId: draft1.draftId,
        expectedVersion: 9,
        notes: "stale",
      }),
    (error: unknown) =>
      error instanceof RuntimeError && (error.details?.currentVersion as number) === 1,
  );
  const draft2 = service.saveAdjudicationDraft(gm1, {
    operationId: "draft-2",
    draftId: draft1.draftId,
    expectedVersion: 1,
    openQuestions: [],
    revisionReason: "补充裁定后修订",
  });
  assert.equal(draft2.version, 2);
  assert.equal(draft2.hasRefereeInput, true);

  // 第一次试算。
  const first = service.runTrial(gm1, {
    operationId: "trial-run-1",
    taskId: task.taskId,
    draftId: draft1.draftId,
    draftVersion: 1,
  });
  assert.equal(first.status, "completed");
  if (first.status !== "completed") return;
  assert.equal(typeof first.resultDigest, "string");
  assert.equal(first.diff, undefined);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 0);

  // 改动裁判输入后第二次试算，并对比差异；正式状态不变。
  const changedReferee = structuredClone(prepared.referee);
  const firstMove = changedReferee.ground.movements[0]!;
  firstMove.to = { lon: firstMove.to.lon + 0.02, lat: firstMove.to.lat + 0.01 };
  const draft3 = service.saveAdjudicationDraft(gm1, {
    operationId: "draft-3",
    draftId: draft1.draftId,
    expectedVersion: 2,
    refereeInput: changedReferee as never,
    notes: "PRIVATE_ALTERNATE_NOTES",
    revisionReason: "调整机动终点",
  });
  assert.equal(draft3.version, 3);
  const second = service.runTrial(gm1, {
    operationId: "trial-run-2",
    taskId: task.taskId,
    draftId: draft1.draftId,
    draftVersion: 3,
  });
  assert.equal(second.status, "completed");
  if (second.status !== "completed") return;
  assert.ok(second.diff);
  assert.equal(second.diff?.previousTrialId, first.trialId);
  assert.equal(second.diff?.digestChanged, true);
  assert.equal((second.diff?.unitChanges.length ?? 0) > 0 || (second.diff?.phaseChanges.length ?? 0) > 0, true);

  const diff = service.trialDiff(host, {
    trialId: second.trialId,
    previousTrialId: first.trialId,
  });
  assert.equal(diff.previousTrialId, first.trialId);
  assert.equal(diff.currentTrialId, second.trialId);
  assert.equal(diff.review.unhandledActionIds.includes("A01"), true);
  assert.equal(diff.review.openTasks.some((item) => item.taskId === task.taskId), true);

  // 完成并关闭任务，修正未决问题。
  const ctxForTask = service.getWorkContext(host);
  const currentTask = ctxForTask.tasks?.find((item) => item.taskId === task.taskId) as
    | { version: number }
    | undefined;
  assert.ok(currentTask);
  service.updateTask(host, {
    operationId: "task-complete",
    taskId: task.taskId,
    expectedVersion: currentTask.version,
    status: "completed",
    openQuestions: [],
  });
  const reviewAfter = service.trialDiff(host, { trialId: second.trialId }).review;
  assert.equal(reviewAfter.openTasks.length, 0);
  assert.equal(reviewAfter.openQuestions.length, 0);

  // 越权/演示默认签署被拒；撤权 GM 不能签署；重新试算后由授权 GM 签署。
  assert.throws(
    () =>
      service.signTrial(service.authenticate(env.tokens["blue:fulda"]!), {
        operationId: "dm-sign",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
  const synthetic = service.assignParticipant(host, {
    operationId: "assign-synthetic",
    participantId: "gm-synthetic",
    displayName: "演示签署人",
    kind: "agent",
    role: "gm",
    credential: "synthetic-token-123",
  });
  assert.equal(synthetic.participant.id, "gm-synthetic");
  assert.throws(
    () =>
      service.signTrial(service.authenticate("synthetic-token-123"), {
        operationId: "synthetic-sign",
      }),
    (error: unknown) =>
      error instanceof RuntimeError && error.code === "SYNTHETIC_SIGNER_FORBIDDEN",
  );

  // 撤销 gm-1 后不能签署，改由 gm-2 签同一已完成试算。
  service.revokeParticipant(host, {
    operationId: "revoke-gm1",
    participantId: "gm-1",
    reason: "轮换裁判",
  });
  assert.throws(
    () => service.authenticate(TOKENS.gm),
    (error: unknown) => error instanceof RuntimeError,
  );
  const signed = service.signTrial(gm2, {
    operationId: "trial-sign",
    trialId: second.trialId,
  });
  assert.equal(signed.phase, "signed");
  assert.equal(signed.signerId, "gm-2");
  assert.equal(signed.digest, second.resultDigest);

  // 重启后仍可看到已签状态；重复签署或不同操作需重新试算。
  service = env.restart();
  host = service.authenticate(TOKENS.host);
  const status = service.getRoundStatus(host);
  assert.equal(status.phase, "signed");

  const published = service.publishRound(host, {
    operationId: "round-publish",
    expectedVersion: status.version ?? undefined,
  });
  assert.equal(published.phase, "published");
  assert.equal(published.status, "committed");
  assert.equal(published.closingHour, 4);
  const chain = loadPublishedChain(env.saveDir);
  assert.equal(chain.rounds.length, 1);
  assert.equal(chain.pointer.hour, 4);
  assert.equal(chain.rounds[0]!.history.frozenOrders.reconDigest, prepared.published.publicationDigest);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 4);

  // 重试同操作只返回原收据；不同操作拒绝覆盖，不重复推进。
  const replay = service.publishRound(host, {
    operationId: "round-publish",
    expectedVersion: status.version ?? undefined,
  });
  assert.deepEqual(replay, published);
  assert.throws(
    () => service.publishRound(host, { operationId: "round-publish-again" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "ROUND_ALREADY_PUBLISHED",
  );
  assert.equal(loadPublishedChain(env.saveDir).rounds.length, 1);

  // 战报送达登记：校验接收人与重复送达；导出只含本席投影。
  assert.throws(
    () =>
      service.deliverReport(host, {
        operationId: "deliver-wrong",
        seat: "blue:fulda",
        reportId: "report-blue-fulda",
        recipientParticipantId: "dm-blue-hq",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNAUTHORIZED_RECIPIENT",
  );
  const delivery = service.deliverReport(host, {
    operationId: "deliver-blue",
    seat: "blue:fulda",
    reportId: "report-blue-fulda",
    channel: "ga-relay",
  });
  assert.equal(delivery.seat, "blue:fulda");
  assert.equal(delivery.recipientParticipantId, "dm-blue-fulda");
  assert.throws(
    () =>
      service.deliverReport(host, {
        operationId: "deliver-blue-again",
        seat: "blue:fulda",
        reportId: "report-blue-fulda",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "REPORT_ALREADY_DELIVERED",
  );
  const exported = service.exportReport(service.authenticate(env.tokens["blue:fulda"]!), {
    seat: "blue:fulda",
  });
  assert.equal(exported.seat, "blue:fulda");
  assert.equal(exported.deliveries.length, 1);
  const exportText = JSON.stringify(exported);
  assert.equal(exportText.includes("PRIVATE_ORDER"), false);
  assert.equal(exportText.includes("PRIVATE_GUIDANCE_R0"), false);
  assert.equal(exportText.includes("PRIVATE_ADJUDICATION_NOTES"), false);
  assert.throws(
    () =>
      service.exportReport(service.authenticate(env.tokens["red:fulda"]!), {
        seat: "blue:fulda",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );

  // 下一轮可在 H+4 开启，旧回合工作记录仍保留。
  const next = service.openRound(host, { operationId: "open-next-round" });
  assert.equal(next.openingHour, 4);
  const oldRound = service.getWorkContext(host, { openingHour: 0 });
  assert.equal(oldRound.round?.phase, "published");
  assert.equal(oldRound.round?.openingHour, 0);
  assert.equal(readFileSync(join(env.saveDir, "current.json"), "utf8").includes('"hour": 4'), true);

  // 日志不得包含私令、裁判私有说明、工作稿意见或凭据。
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_ADJUDICATION_NOTES"), false);
  assert.equal(logText.includes("PRIVATE_ALTERNATE_NOTES"), false);
  assert.equal(logText.includes("PRIVATE_GUIDANCE_R0"), false);
  assert.equal(logText.includes("PRIVATE_ORDER"), false);
  assert.equal(logText.includes(TOKENS.gm), false);
  assert.equal(logText.includes(TOKENS.host), false);
});
