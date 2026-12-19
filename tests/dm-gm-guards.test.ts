import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readCurrentPointer } from "../src/storage/campaign-store.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { prepareFrozenRound0, RECON_RULES, setupRuntime, TOKENS } from "./runtime-helpers.js";

test("任职凭据仅首次返回，重启后重试和收据均不包含凭据", () => {
  const env = setupRuntime("dm-gm-credentials");
  const input = {
    operationId: "new-ga", displayName: "接待", kind: "agent", role: "ga",
  } as const;
  const assigned = env.service.assignParticipant(env.host, input);
  assert.ok(assigned.credential);
  const json = readFileSync(join(env.saveDir, "work", "campaign.json"), "utf8");
  for (const secret of [...Object.values(env.tokens), assigned.credential]) {
    assert.equal(json.includes(secret), false);
  }
  const service = env.restart();
  assert.equal(service.authenticate(assigned.credential).participantId, assigned.participant.id);
  assert.equal(service.assignParticipant(env.host, input).credential, undefined);
  const receipt = service.getOperationReceipt(env.host, { operationId: input.operationId });
  assert.equal(Object.hasOwn(receipt.result as object, "credential"), false);
  assert.throws(() => service.assignParticipant(env.host, {
    ...input, operationId: "duplicate-token", credential: TOKENS.host,
  }), { code: "INVALID_RUNTIME_INPUT" });
});

test("换任后旧确认阻止冻结，在任 DM 能看到待办并直接重确认", () => {
  const { host, service, tokens, restart } = setupRuntime("dm-gm-reconfirm");
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES });
  const seat = "red:fulda";
  let intakeId = "";
  for (const current of SEAT_IDS) {
    const dm = service.authenticate(tokens[current]!);
    const record = service.actionRecord(dm, {
      operationId: `none-${current}`, stage: "recon", seat: current,
      candidate: { id: `none-${current}`, kind: "none" },
    });
    if (current === seat) intakeId = record.intakeId;
    service.actionConfirm(dm, { operationId: `confirm-${current}`, intakeId: record.intakeId, expectedVersion: 1 });
  }
  const replacement = service.assignParticipant(host, {
    operationId: "replace", displayName: "代理", kind: "human", role: "dm", seat,
  });
  const resumed = restart();
  const dm = resumed.authenticate(replacement.credential!);
  assert.ok(resumed.getWorkContext(dm).todos.some((item) => item.id === intakeId && item.kind === "action_confirm"));
  assert.deepEqual(resumed.getRoundStatus(dm).blockers, [`RECON_UNCONFIRMED:${seat}`]);
  assert.throws(() => resumed.freezeRecon(host, { operationId: "freeze-old" }), { code: "STALE_CONFIRMATION" });
  resumed.actionConfirm(dm, { operationId: "reconfirm", intakeId, expectedVersion: 1 });
  assert.equal(resumed.freezeRecon(host, { operationId: "freeze-new" }).phase, "recon_frozen");
});

test("已分工的 GM 不可修订或试算另一任务的工作稿", () => {
  const env = setupRuntime("dm-gm-task-scope");
  const { referee } = prepareFrozenRound0(env);
  const { service, host } = env;
  const tasks = [1, 2].map((n) => service.assignTask(host, {
    operationId: `task-${n}`, assigneeParticipantId: `gm-${n}`, phase: "3B",
  }));
  const gm = service.authenticate(TOKENS.gm2);
  const { draftId } = service.saveAdjudicationDraft(host, {
    operationId: "draft", taskId: tasks[0]!.taskId, refereeInput: referee,
  });
  assert.throws(() => service.saveAdjudicationDraft(gm, {
    operationId: "edit", draftId, expectedVersion: 1, notes: "修订",
  }), { code: "TASK_NOT_ASSIGNED" });
  assert.throws(() => service.runTrial(gm, {
    operationId: "trial", draftId, taskId: tasks[1]!.taskId,
  }), { code: "TASK_NOT_ASSIGNED" });
});

test("改稿后不能重新签署旧结果，重算后只允许签署当前试算", () => {
  const env = setupRuntime("dm-gm-stale-trial");
  const { referee } = prepareFrozenRound0(env);
  const { service, host } = env;
  const { draftId } = service.saveAdjudicationDraft(host, { operationId: "draft", refereeInput: referee });
  const first = service.runTrial(host, { operationId: "first", draftId });
  assert.equal(first.status, "completed");
  service.signTrial(host, { operationId: "sign" });
  service.saveAdjudicationDraft(host, { operationId: "revise", draftId, expectedVersion: 1, notes: "复查" });
  assert.throws(() => service.signTrial(host, { operationId: "stale" }), { code: "VERSION_CONFLICT" });
  const second = service.runTrial(host, { operationId: "second", draftId });
  assert.equal(second.status, "completed");
  assert.throws(() => service.signTrial(host, {
    operationId: "stale-again", trialId: first.trialId,
  }), { code: "VERSION_CONFLICT" });
  assert.equal(service.signTrial(host, { operationId: "latest" }).trialId, second.trialId);
});

test("正式指针已更新但工作收据写入中断，重启后未指定轮次的发布重试只补收据", () => {
  const env = setupRuntime("dm-gm-publish-recovery");
  const { referee } = prepareFrozenRound0(env);
  const { service, host } = env;
  service.runTrial(host, { operationId: "trial", refereeInput: referee });
  service.signTrial(host, { operationId: "sign" });
  const input = { operationId: "publish" };
  service.store.writeRound = () => { throw new Error("simulated interruption"); };
  assert.throws(() => service.publishRound(host, input), { code: "WORK_STORAGE_ERROR" });
  assert.ok(env.sink.records.some((item) => item.event === "runtime.round_publish" &&
    item.result === "failed" && item.counts?.officialStateChanged === true));
  const committed = readCurrentPointer(env.saveDir);
  assert.equal(committed.hour, 4);
  const resumed = env.restart();
  const result = resumed.publishRound(host, input);
  assert.equal(result.phase, "published");
  assert.equal(result.status, "duplicate");
  assert.equal(result.clockAdvanced, false);
  assert.deepEqual(resumed.publishRound(host, input), result);
  assert.deepEqual(readCurrentPointer(env.saveDir), committed);
});
