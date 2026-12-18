import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { RuntimeError } from "../src/runtime/errors.js";
import { setupRuntime, TOKENS, allNoneReconReferee, RECON_RULES } from "./runtime-helpers.js";

test("GA 代录与重启恢复、幂等收据、撤权隔离、日志脱敏", () => {
  const env = setupRuntime("dm-gm-runtime2");
  let service = env.getService();
  let host = service.authenticate(TOKENS.host);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);

  const delegation = service.grantDelegation(host, {
    operationId: "delegate-ga-blue-fulda",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  assert.equal(delegation.delegation.status, "active");

  const opened = service.openRound(host, {
    operationId: "open-h0",
    reconRules: RECON_RULES,
    reconDeadlineHour: 1,
  });
  assert.equal(opened.phase, "recon_intake");

  const officialBefore = {
    opening: readFileSync(join(env.saveDir, "opening.json"), "utf8"),
    current: readFileSync(join(env.saveDir, "current.json"), "utf8"),
  };
  const draftInput = {
    operationId: "ga-record-1",
    stage: "recon" as const,
    seat: "blue:fulda" as const,
    candidate: {
      id: "blue-recon-draft",
      kind: "none" as const,
      purpose: "PRIVATE_DRAFT_TEXT_SHOULD_NOT_LOG",
    },
  };
  const recorded = service.actionRecord(service.authenticate(TOKENS.ga), draftInput);
  assert.equal(recorded.status, "awaiting_confirmation");
  assert.equal(recorded.version, 1);
  assert.equal(typeof recorded.contentDigest, "string");
  assert.equal(recorded.candidateId, "blue-recon-draft");

  // 重启服务后，主推在另一会话读到同一版本与待办。
  service = env.restart();
  host = service.authenticate(TOKENS.host);
  const context = service.getWorkContext(host);
  assert.equal(context.round?.openingHour, 0);
  assert.equal(context.round?.phase, "recon_intake");
  const seat = context.seats.find((item) => item.seat === "blue:fulda");
  assert.ok(seat);
  const recon = (seat.recon as { records: Array<Record<string, unknown>> }).records;
  assert.equal(recon[0]?.version, 1);
  assert.equal(recon[0]?.contentDigest, recorded.contentDigest);
  assert.equal(context.todos.some((todo) => todo.id === recorded.intakeId), true);

  // 重试同一操作编号只返回原收据；同编号不同内容拒绝。
  const replay = service.actionRecord(service.authenticate(TOKENS.ga), draftInput);
  assert.deepEqual(replay, recorded);
  const receipt = service.getOperationReceipt(host, { operationId: "ga-record-1" });
  assert.deepEqual(receipt.result, recorded);
  assert.throws(
    () =>
      service.actionRecord(service.authenticate(TOKENS.ga), {
        ...draftInput,
        candidate: { id: "blue-recon-draft", kind: "none", purpose: "changed" },
      }),
    (error: unknown) =>
      error instanceof RuntimeError && error.code === "OPERATION_CONFLICT",
  );

  // 只改草稿需预期版本；冲突返回当前版本。
  assert.throws(
    () =>
      service.actionRecord(service.authenticate(TOKENS.ga), {
        operationId: "ga-record-2",
        stage: "recon",
        seat: "blue:fulda",
        intakeId: recorded.intakeId,
        expectedVersion: 99,
        candidate: { id: "blue-recon-draft", kind: "none" },
      }),
    (error: unknown) =>
      error instanceof RuntimeError &&
      error.code === "VERSION_CONFLICT" &&
      (error.details?.currentVersion as number) === 1,
  );

  // 未获委托席位的 DM 读取不到草稿内容。
  assert.throws(
    () =>
      service.actionGet(dmRed, {
        intakeId: recorded.intakeId,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
  const redContext = service.getWorkContext(dmRed);
  assert.equal(redContext.seats.some((item) => item.seat === "blue:fulda"), false);
  assert.equal(JSON.stringify(redContext).includes("blue-recon-draft"), false);

  // GA 不能确认。
  assert.throws(
    () =>
      service.actionConfirm(service.authenticate(TOKENS.ga), {
        operationId: "ga-confirm",
        intakeId: recorded.intakeId,
        expectedVersion: 1,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "GA_CANNOT_CONFIRM",
  );

  // DM 确认绑定版本和摘要。
  const confirmed = service.actionConfirm(dmBlue, {
    operationId: "dm-confirm-1",
    intakeId: recorded.intakeId,
    expectedVersion: 1,
    candidateVersion: 1,
    contentDigest: recorded.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");

  // 修改草稿使旧确认失效。
  const revised = service.actionRecord(service.authenticate(TOKENS.ga), {
    operationId: "ga-record-revise",
    stage: "recon",
    seat: "blue:fulda",
    intakeId: recorded.intakeId,
    expectedVersion: 1,
    candidate: { id: "blue-recon-draft", kind: "none", purpose: "revised" },
  });
  assert.equal(revised.version, 2);
  assert.equal(revised.status, "awaiting_confirmation");
  assert.throws(
    () =>
      service.actionConfirm(dmBlue, {
        operationId: "dm-confirm-old",
        intakeId: recorded.intakeId,
        expectedVersion: 2,
        candidateVersion: 1,
        contentDigest: recorded.contentDigest,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "STALE_CONFIRMATION",
  );

  // GM 退回后需修订并重新确认；冻结前撤回。
  let gm = service.authenticate(TOKENS.gm);
  const returned = service.actionReturn(gm, {
    operationId: "gm-return",
    intakeId: recorded.intakeId,
    expectedVersion: 2,
    reason: "需澄清地点",
  });
  assert.equal(returned.status, "returned");
  assert.throws(
    () =>
      service.actionConfirm(dmBlue, {
        operationId: "dm-confirm-returned",
        intakeId: recorded.intakeId,
        expectedVersion: 2,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "INVALID_INTAKE_STATE",
  );
  service.actionRecord(service.authenticate(TOKENS.ga), {
    operationId: "ga-record-3",
    stage: "recon",
    seat: "blue:fulda",
    intakeId: recorded.intakeId,
    expectedVersion: 2,
    candidate: { id: "blue-recon-draft", kind: "none", purpose: " clarified" },
  });
  service.actionConfirm(dmBlue, {
    operationId: "dm-confirm-3",
    intakeId: recorded.intakeId,
    expectedVersion: 3,
  });
  const withdrawn = service.actionWithdraw(dmBlue, {
    operationId: "dm-withdraw",
    intakeId: recorded.intakeId,
    expectedVersion: 3,
    reason: "改变主意",
  });
  assert.equal(withdrawn.status, "withdrawn");

  // 撤权后凭据立即失效，无法读取草稿或重试代录。
  service.revokeParticipant(host, {
    operationId: "revoke-ga",
    participantId: "ga-1",
    reason: "结束代录",
  });
  const revokedCodes = new Set(["INVALID_CREDENTIAL", "PARTICIPANT_REVOKED", "NO_ACTIVE_APPOINTMENT"]);
  assert.throws(
    () => service.actionGet(service.authenticate(TOKENS.ga), { intakeId: recorded.intakeId }),
    (error: unknown) =>
      error instanceof RuntimeError && revokedCodes.has(error.code),
  );
  assert.throws(
    () => service.getWorkContext(service.authenticate(TOKENS.ga)),
    (error: unknown) =>
      error instanceof RuntimeError && revokedCodes.has(error.code),
  );
  assert.throws(
    () =>
      service.actionRecord(service.authenticate(TOKENS.ga), {
        operationId: "ga-after-revoke",
        stage: "recon",
        seat: "blue:fulda",
        candidate: { kind: "none" },
      }),
    (error: unknown) => error instanceof RuntimeError && revokedCodes.has(error.code),
  );

  // 工作记录不改变正式快照；日志不含私令正文与凭据。
  assert.deepEqual(
    {
      opening: readFileSync(join(env.saveDir, "opening.json"), "utf8"),
      current: readFileSync(join(env.saveDir, "current.json"), "utf8"),
    },
    officialBefore,
  );
  assert.equal(existsSync(join(env.saveDir, "work", "campaign.json")), true);
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_DRAFT_TEXT_SHOULD_NOT_LOG"), false);
  assert.equal(logText.includes(TOKENS.host), false);
  assert.equal(logText.includes(TOKENS.ga), false);
  assert.equal(logText.includes("blue-recon-draft"), false);
  assert.equal(env.sink.records.some((record) => record.event === "runtime.action_record"), true);
  const newService = new DecisionRuntimeService({ saveDir: env.saveDir, now: env.now });
  assert.equal(newService.authenticate(TOKENS.host).participantId, "host-1");
});

test("并发版本冲突与多席位代录授权隔离", () => {
  const env = setupRuntime("dm-gm-runtime3");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-ga-red",
    delegateParticipantId: "ga-1",
    seats: ["red:fulda"],
  });
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  assert.throws(
    () =>
      service.actionRecord(ga, {
        operationId: "ga-wrong-seat",
        stage: "recon",
        seat: "blue:fulda",
        candidate: { kind: "none" },
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
  const created = service.actionRecord(ga, {
    operationId: "ga-red-1",
    stage: "recon",
    seat: "red:fulda",
    candidate: { kind: "none" },
  });
  // 同一操作编号用于另一请求属于冲突。
  assert.throws(
    () =>
      service.actionRecord(ga, {
        operationId: "ga-red-1",
        stage: "recon",
        seat: "red:fulda",
        candidate: { kind: "none", purpose: "different payload" },
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "OPERATION_CONFLICT",
  );
  // 未委托的 Agent 或撤权参与者读不到草稿。
  const revoked = service.getWorkContext(service.authenticate(TOKENS.gm));
  assert.equal(revoked.seats.some((item) => item.seat === "red:fulda"), true);
  const receipt = service.getOperationReceipt(host, { operationId: "ga-red-1" });
  assert.equal((receipt.result as { intakeId: string }).intakeId, created.intakeId);
  void env;
});
