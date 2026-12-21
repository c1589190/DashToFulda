import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { FIXTURE_SEATS as SEAT_IDS } from "./fixture-scenario.js";
import { RECON_RULES, TOKENS, seatToken, setupRuntime } from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

test("交替使用 action 与 intent 接口完成收单、退回、修订、撤销、接任与冻结，重启核对状态与收据", async () => {
  const env = setupRuntime("intent-lifecycle-alternate");
  let service = env.getService();
  let host = service.authenticate(TOKENS.host);
  const ga = service.authenticate(TOKENS.ga);
  const gm = service.authenticate(TOKENS.gm);
  service.grantDelegation(host, {
    operationId: "lifecycle-delegate",
    delegateParticipantId: "ga-1",
    seats: [...SEAT_IDS],
  });
  service.openRound(host, { operationId: "lifecycle-open", reconRules: RECON_RULES });
  let dmBlue = service.authenticate(seatToken("blue:fulda"));

  const submitted = await service.submitCommandIntent(ga, {
    operationId: "lifecycle-blue-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不侦察",
    candidate: { id: "blue-none", kind: "none" },
  });
  assert.equal(submitted.version, 1);
  const intakeId = submitted.intakeId!;
  assert.equal(typeof intakeId, "string");

  // 旧接口退回关联行动，意图同步退回。
  const returned = service.actionReturn(gm, {
    operationId: "lifecycle-old-return",
    intakeId,
    expectedVersion: 1,
    reason: "请补充说明",
  });
  assert.equal(returned.status, "returned");
  let round = service.store.readRound(0)!;
  assert.equal(round.intake[intakeId]?.status, "returned");
  assert.equal(round.commandInterpretations?.[submitted.intentId]?.status, "returned");
  assert.equal(
    round.commandInterpretations?.[submitted.intentId]?.history.at(-1)?.event,
    "returned_via_action",
  );

  // 重启后旧接口修订关联行动，生成新的意图版本并保留原话。
  service = env.restart();
  host = service.authenticate(TOKENS.host);
  dmBlue = service.authenticate(seatToken("blue:fulda"));
  const revised = service.actionRecord(dmBlue, {
    operationId: "lifecycle-old-revise",
    stage: "recon",
    seat: "blue:fulda",
    intakeId,
    expectedVersion: 1,
    candidate: { kind: "none", purpose: "旧接口修订" },
  });
  assert.equal(revised.version, 2);
  round = service.store.readRound(0)!;
  let intent = round.commandInterpretations![submitted.intentId]!;
  assert.equal(intent.status, "awaiting_confirmation");
  assert.equal(intent.currentVersion, 2);
  assert.equal(intent.originalText, "本轮不侦察");
  assert.equal(intent.inputKind, "combined");
  assert.equal(intent.candidateSource, "manual_revision");
  assert.equal(intent.versions.length, 2);
  assert.equal(intent.versions[1]?.basedOnVersion, 1);
  assert.equal(intent.versions[1]?.intakeVersion, 2);
  assert.equal(intent.history.at(-1)?.event, "revised_via_action");

  // 旧接口确认，意图与收单同步确认；重启后核对。
  const confirmed = service.actionConfirm(dmBlue, {
    operationId: "lifecycle-old-confirm",
    intakeId,
    expectedVersion: 2,
    candidateVersion: 2,
    contentDigest: revised.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");
  round = service.store.readRound(0)!;
  intent = round.commandInterpretations![submitted.intentId]!;
  assert.equal(intent.status, "confirmed");
  assert.equal(intent.confirmation?.intentVersion, 2);
  assert.equal(intent.confirmation?.intakeVersion, 2);
  assert.equal(intent.history.at(-1)?.event, "confirmed_via_action");
  service = env.restart();
  host = service.authenticate(TOKENS.host);
  round = service.store.readRound(0)!;
  assert.equal(round.commandInterpretations?.[submitted.intentId]?.status, "confirmed");
  assert.equal(round.intake[intakeId]?.status, "confirmed");
  assert.deepEqual(
    service.getOperationReceipt(host, { operationId: "lifecycle-old-confirm" }).result,
    confirmed,
  );

  // 接任：新 DM 通过意图接口接管确认，旧 DM 立即失效。
  const replacement = service.assignParticipant(host, {
    operationId: "lifecycle-replace-dm",
    participantId: "dm-blue-new",
    displayName: "新蓝方富尔达 DM",
    kind: "human",
    role: "dm",
    seat: "blue:fulda",
    credential: "new-blue-dm-token-0123456789",
  });
  assert.throws(
    () => service.getWorkContext(dmBlue),
    (error: unknown) => assertCode(error, "NO_ACTIVE_APPOINTMENT"),
  );
  const newDm = service.authenticate("new-blue-dm-token-0123456789");
  const takeover = service.confirmCommandIntent(newDm, {
    operationId: "lifecycle-intent-takeover",
    intentId: submitted.intentId,
    expectedVersion: 2,
    intentVersion: 2,
    contentDigest: intent.contentDigest,
  });
  assert.equal(takeover.status, "confirmed");
  round = service.store.readRound(0)!;
  intent = round.commandInterpretations![submitted.intentId]!;
  assert.equal(intent.confirmation?.appointmentId, replacement.appointment?.appointmentId);
  assert.equal(round.intake[intakeId]?.confirmation?.appointmentId, replacement.appointment?.appointmentId);

  // 旧接口撤销后意图同步撤销，再次修订可恢复待审并确认。
  const withdrawn = service.actionWithdraw(newDm, {
    operationId: "lifecycle-old-withdraw",
    intakeId,
    expectedVersion: 2,
    reason: "重新评估",
  });
  assert.equal(withdrawn.status, "withdrawn");
  round = service.store.readRound(0)!;
  assert.equal(round.commandInterpretations?.[submitted.intentId]?.status, "withdrawn");
  assert.equal(round.intake[intakeId]?.confirmation, undefined);
  const revived = service.actionRecord(newDm, {
    operationId: "lifecycle-old-revive",
    stage: "recon",
    seat: "blue:fulda",
    intakeId,
    expectedVersion: 2,
    candidate: { kind: "none", purpose: "撤销后修订" },
  });
  assert.equal(revived.version, 3);
  assert.equal(
    service.store.readRound(0)!.commandInterpretations?.[submitted.intentId]?.currentVersion,
    3,
  );
  service.actionConfirm(newDm, {
    operationId: "lifecycle-old-reconfirm",
    intakeId,
    expectedVersion: 3,
  });

  // 其余席位混合使用新旧接口补齐并冻结。
  for (const [index, seat] of SEAT_IDS.entries()) {
    if (seat === "blue:fulda") continue;
    const dm = service.authenticate(seatToken(seat));
    if (index % 2 === 0) {
      const recorded = service.actionRecord(dm, {
        operationId: `lifecycle-fill-old-${seat}`,
        stage: "recon",
        seat,
        candidate: { id: `light-fill-${seat}`, kind: "none" },
      });
      service.actionConfirm(dm, {
        operationId: `lifecycle-fill-old-confirm-${seat}`,
        intakeId: recorded.intakeId,
        expectedVersion: 1,
      });
    } else {
      const created = await service.submitCommandIntent(dm, {
        operationId: `lifecycle-fill-new-${seat}`,
        stage: "recon",
        seat,
        candidate: { id: `lifecycle-new-${seat}`, kind: "none" },
      });
      service.confirmCommandIntent(dm, {
        operationId: `lifecycle-fill-new-confirm-${seat}`,
        intentId: created.intentId,
        expectedVersion: 1,
      });
    }
  }
  const frozen = service.freezeRecon(host, { operationId: "lifecycle-freeze" });
  assert.equal(frozen.phase, "recon_frozen");
  round = service.store.readRound(0)!;
  assert.equal(round.intake[intakeId]?.status, "frozen");
  assert.equal(round.commandInterpretations?.[submitted.intentId]?.status, "frozen");
  for (const record of Object.values(round.commandInterpretations ?? {})) {
    if (record.stage !== "recon") continue;
    assert.equal(record.status, "frozen");
    assert.equal(record.versions.length >= 1, true);
  }
  const restarted = env.restart();
  const hostAfter = restarted.authenticate(TOKENS.host);
  const finalRound = restarted.store.readRound(0)!;
  assert.equal(finalRound.phase, "recon_frozen");
  assert.equal(finalRound.intake[intakeId]?.status, "frozen");
  const finalIntent = finalRound.commandInterpretations?.[submitted.intentId];
  assert.equal(finalIntent?.status, "frozen");
  assert.equal(finalIntent?.currentVersion, 3);
  assert.deepEqual(
    finalIntent?.versions.map((item) => item.version),
    [1, 2, 3],
  );
  assert.equal(
    finalIntent?.versions.every((item) => typeof item.contentDigest === "string"),
    true,
  );
  assert.deepEqual(
    restarted.getOperationReceipt(hostAfter, { operationId: "lifecycle-blue-submit" }).result,
    submitted,
  );
});

test("并发更新、异步冲突与撤权无部分写入，重复请求与重启重放返回原收据", async () => {
  const env = setupRuntime("intent-lifecycle-conflict");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "conflict-delegate",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "conflict-open", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const dm = service.authenticate(seatToken("blue:fulda"));
  let modelCalls = 0;
  service.setCommandTranslationModel({
    name: "conflict-model",
    translate() {
      modelCalls += 1;
      return { candidate: { kind: "none", purpose: "并发翻译" } };
    },
  });
  const created = await service.submitCommandIntent(ga, {
    operationId: "conflict-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "PRIVATE_CONFLICT_TEXT 本轮不侦察",
    candidate: { id: "conflict-candidate", kind: "none" },
  });
  const beforeReplay = readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8");
  const replay = await service.submitCommandIntent(ga, {
    operationId: "conflict-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "PRIVATE_CONFLICT_TEXT 本轮不侦察",
    candidate: { id: "conflict-candidate", kind: "none" },
  });
  assert.deepEqual(replay, created);
  assert.equal(modelCalls, 0);
  assert.equal(
    readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8"),
    beforeReplay,
  );
  const restarted = env.restart();
  const replayAfterRestart = await restarted.submitCommandIntent(
    restarted.authenticate(TOKENS.ga),
    {
      operationId: "conflict-submit",
      stage: "recon",
      seat: "blue:fulda",
      originalText: "PRIVATE_CONFLICT_TEXT 本轮不侦察",
      candidate: { id: "conflict-candidate", kind: "none" },
    },
  );
  assert.deepEqual(replayAfterRestart, created);
  assert.equal(
    readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8"),
    beforeReplay,
  );

  const results = await Promise.allSettled([
    restarted.updateCommandIntent(restarted.authenticate(TOKENS.ga), {
      operationId: "conflict-update-a",
      intentId: created.intentId,
      expectedVersion: 1,
      candidate: { kind: "none", purpose: "PRIVATE_CONFLICT_A" },
    }),
    restarted.updateCommandIntent(restarted.authenticate(TOKENS.ga), {
      operationId: "conflict-update-b",
      intentId: created.intentId,
      expectedVersion: 1,
      candidate: { kind: "none", purpose: "PRIVATE_CONFLICT_B" },
    }),
  ]);
  const fulfilled = results.filter((item) => item.status === "fulfilled");
  const rejected = results.filter((item) => item.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(
    assertCode((rejected[0] as PromiseRejectedResult).reason, "VERSION_CONFLICT"),
    true,
  );
  let round = restarted.store.readRound(0)!;
  const intent = round.commandInterpretations![created.intentId]!;
  assert.equal(intent.currentVersion, 2);
  assert.equal(intent.versions.length, 2);
  assert.equal(round.intake[intent.intakeId!]?.currentVersion, 2);
  assert.equal(
    Object.hasOwn(round.receipts, "conflict-update-a") ||
      Object.hasOwn(round.receipts, "conflict-update-b"),
    true,
  );
  assert.equal(
    Object.keys(round.receipts).filter((key) => key.startsWith("conflict-update-")).length,
    1,
  );

  // 异步文本写回遇到并发版本推进：旧请求失败且不产生部分写入。
  const second = await restarted.submitCommandIntent(restarted.authenticate(TOKENS.ga), {
    operationId: "async-base-submit",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "async-base", kind: "none" },
  });
  let resolveTranslation: ((value: { candidate: Record<string, unknown> }) => void) | undefined;
  restarted.setCommandTranslationModel({
    name: "async-model",
    translate() {
      modelCalls += 1;
      return new Promise((resolve) => {
        resolveTranslation = resolve;
      });
    },
  });
  const pendingTextUpdate = restarted.updateCommandIntent(restarted.authenticate(TOKENS.ga), {
    operationId: "async-text-update",
    intentId: second.intentId,
    expectedVersion: 1,
    originalText: "PRIVATE_ASYNC_ORIGINAL 明确不侦察",
  });
  while (!resolveTranslation) await new Promise((resolve) => setImmediate(resolve));
  const concurrentUpdate = await restarted.updateCommandIntent(restarted.authenticate(TOKENS.ga), {
    operationId: "async-concurrent-update",
    intentId: second.intentId,
    expectedVersion: 1,
    candidate: { kind: "none", purpose: "并发先行候选" },
  });
  assert.equal(concurrentUpdate.version, 2);
  const afterConcurrent = readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8");
  resolveTranslation!({ candidate: { kind: "none", purpose: "迟到候选" } });
  await assert.rejects(
    () => pendingTextUpdate,
    (error: unknown) =>
      error instanceof RuntimeError &&
      error.code === "VERSION_CONFLICT" &&
      error.details?.currentVersion === 2,
  );
  assert.equal(
    readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8"),
    afterConcurrent,
  );
  round = restarted.store.readRound(0)!;
  assert.equal(round.commandInterpretations![second.intentId]?.currentVersion, 2);
  assert.equal(
    round.commandInterpretations![second.intentId]?.candidate?.purpose,
    "并发先行候选",
  );
  assert.equal(Object.hasOwn(round.receipts, "async-text-update"), false);

  // 模型等待期间撤销委托：异步写回被拒且不产生任何写入。
  const third = await restarted.submitCommandIntent(restarted.authenticate(TOKENS.ga), {
    operationId: "async-revoke-base",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "async-revoke-base", kind: "none" },
  });
  const delegationId = restarted.store
    .readCampaign()!
    .delegations.find((item) => item.delegateParticipantId === "ga-1")!.delegationId;
  let resolveRevoke: ((value: { candidate: Record<string, unknown> }) => void) | undefined;
  restarted.setCommandTranslationModel({
    name: "revoke-model",
    translate() {
      return new Promise((resolve) => {
        resolveRevoke = resolve;
      });
    },
  });
  const pendingRevokeUpdate = restarted.updateCommandIntent(restarted.authenticate(TOKENS.ga), {
    operationId: "async-revoked-update",
    intentId: third.intentId,
    expectedVersion: 1,
    originalText: "PRIVATE_REVOKED_ORIGINAL 明确不侦察",
  });
  while (!resolveRevoke) await new Promise((resolve) => setImmediate(resolve));
  restarted.revokeDelegation(restarted.authenticate(TOKENS.host), {
    operationId: "async-revoke-delegation",
    delegationId,
  });
  const beforeResolve = readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8");
  resolveRevoke!({ candidate: { kind: "none", purpose: "撤权后迟到候选" } });
  await assert.rejects(
    () => pendingRevokeUpdate,
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.equal(
    readFileSync(join(env.saveDir, "work", "rounds", "H000.json"), "utf8"),
    beforeResolve,
  );
  round = restarted.store.readRound(0)!;
  assert.equal(round.commandInterpretations![third.intentId]?.currentVersion, 1);
  assert.equal(round.commandInterpretations![third.intentId]?.originalText, null);
  assert.equal(Object.hasOwn(round.receipts, "async-revoked-update"), false);
  assert.equal(JSON.stringify(env.sink.records).includes("PRIVATE_"), false);
});

test("待澄清使旧行动失效且旧确认不可冻结，澄清重提可恢复；篡改关联恢复时禁止冻结", async () => {
  const env = setupRuntime("intent-lifecycle-clarify");
  let service = env.getService();
  let host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "clarify-delegate",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "clarify-open", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const dmBlue = service.authenticate(seatToken("blue:fulda"));
  const created = await service.submitCommandIntent(ga, {
    operationId: "clarify-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "PRIVATE_CLARIFY_TEXT 本轮不侦察",
    candidate: { id: "clarify-candidate", kind: "none", purpose: "PRIVATE_CLARIFY_CANDIDATE" },
  });
  assert.equal(created.status, "awaiting_confirmation");
  const intakeId = created.intakeId!;
  const confirmed = service.confirmCommandIntent(dmBlue, {
    operationId: "clarify-confirm-1",
    intentId: created.intentId,
    expectedVersion: 1,
    intentVersion: 1,
    contentDigest: created.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");
  const clarified = await service.updateCommandIntent(ga, {
    operationId: "clarify-needs",
    intentId: created.intentId,
    expectedVersion: 1,
    originalText: "看情况行动",
  });
  assert.equal(clarified.status, "needs_clarification");
  assert.equal(clarified.version, 2);
  let round = service.store.readRound(0)!;
  assert.equal(round.intake[intakeId]?.status, "returned");
  assert.equal(round.intake[intakeId]?.confirmation, undefined);
  assert.equal(round.commandInterpretations?.[created.intentId]?.confirmation, undefined);
  assert.throws(
    () =>
      service.confirmCommandIntent(dmBlue, {
        operationId: "clarify-old-confirm",
        intentId: created.intentId,
        expectedVersion: 1,
        intentVersion: 1,
        contentDigest: created.contentDigest,
      }),
    (error: unknown) => assertCode(error, "VERSION_CONFLICT"),
  );
  assert.throws(
    () =>
      service.actionConfirm(dmBlue, {
        operationId: "clarify-old-action-confirm",
        intakeId,
        expectedVersion: 1,
        candidateVersion: 1,
        contentDigest: created.intakeContentDigest,
      }),
    (error: unknown) =>
      error instanceof RuntimeError &&
      ["STALE_CONFIRMATION", "INVALID_INTAKE_STATE"].includes(error.code),
  );

  // 补齐其余五席后，待澄清席仍阻止冻结。
  for (const seat of SEAT_IDS) {
    if (seat === "blue:fulda") continue;
    const dm = service.authenticate(seatToken(seat));
    const recorded = service.actionRecord(dm, {
      operationId: `clarify-fill-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `clarify-fill-${seat}`, kind: "none" },
    });
    service.actionConfirm(dm, {
      operationId: `clarify-fill-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
    });
  }
  assert.throws(
    () => service.freezeRecon(host, { operationId: "clarify-freeze-blocked" }),
    (error: unknown) =>
      error instanceof RuntimeError &&
      ["INTAKE_NOT_CONFIRMED", "INTENT_INTAKE_CONFLICT"].includes(error.code),
  );
  round = service.store.readRound(0)!;
  assert.equal(round.phase, "recon_intake");
  assert.equal(round.frozenRecon, undefined);

  // 澄清重提并确认后可以正常冻结。
  const resubmitted = await service.updateCommandIntent(ga, {
    operationId: "clarify-resubmit",
    intentId: created.intentId,
    expectedVersion: 2,
    candidate: { kind: "none", purpose: "PRIVATE_CLARIFY_FIXED" },
  });
  assert.equal(resubmitted.version, 3);
  assert.equal(resubmitted.status, "awaiting_confirmation");
  assert.equal(resubmitted.originalText, "看情况行动");
  assert.equal(resubmitted.intakeVersion, 2);
  service.confirmCommandIntent(dmBlue, {
    operationId: "clarify-confirm-3",
    intentId: created.intentId,
    expectedVersion: 3,
  });
  service.freezeRecon(host, { operationId: "clarify-freeze-ok" });
  round = service.store.readRound(0)!;
  assert.equal(round.phase, "recon_frozen");
  assert.equal(round.intake[intakeId]?.status, "frozen");
  assert.equal(round.commandInterpretations?.[created.intentId]?.status, "frozen");
  assert.deepEqual(
    round.commandInterpretations?.[created.intentId]?.versions.map((item) => item.version),
    [1, 2, 3],
  );
  const logText = JSON.stringify(env.sink.records);
  for (const secret of [
    "PRIVATE_CLARIFY_TEXT",
    "PRIVATE_CLARIFY_CANDIDATE",
    "PRIVATE_CLARIFY_FIXED",
    TOKENS.host,
    TOKENS.ga,
    seatToken("blue:fulda"),
  ]) {
    assert.equal(logText.includes(secret), false, `日志泄露 ${secret}`);
  }

  // 恢复时发现关联冲突：展示冲突状态并禁止冻结。
  const tamperEnv = setupRuntime("intent-lifecycle-tamper");
  const tamperService = tamperEnv.getService();
  const tamperHost = tamperService.authenticate(TOKENS.host);
  tamperService.grantDelegation(tamperHost, {
    operationId: "tamper-delegate",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  tamperService.openRound(tamperHost, { operationId: "tamper-open", reconRules: RECON_RULES });
  const tamperGa = tamperService.authenticate(TOKENS.ga);
  const tamperDm = tamperService.authenticate(seatToken("blue:fulda"));
  const tamperIntent = await tamperService.submitCommandIntent(tamperGa, {
    operationId: "tamper-submit",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "tamper-candidate", kind: "none" },
  });
  tamperService.confirmCommandIntent(tamperDm, {
    operationId: "tamper-confirm",
    intentId: tamperIntent.intentId,
    expectedVersion: 1,
  });
  for (const seat of SEAT_IDS) {
    if (seat === "blue:fulda") continue;
    const dm = tamperService.authenticate(seatToken(seat));
    const recorded = tamperService.actionRecord(dm, {
      operationId: `tamper-fill-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `tamper-fill-${seat}`, kind: "none" },
    });
    tamperService.actionConfirm(dm, {
      operationId: `tamper-fill-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
    });
  }
  const roundPath = join(tamperEnv.saveDir, "work", "rounds", "H000.json");
  const raw = JSON.parse(readFileSync(roundPath, "utf8")) as {
    commandInterpretations: Record<string, { status: string }>;
  };
  raw.commandInterpretations[tamperIntent.intentId]!.status = "needs_clarification";
  writeFileSync(roundPath, JSON.stringify(raw));
  const restarted = tamperEnv.restart();
  const restartedHost = restarted.authenticate(TOKENS.host);
  const review = restarted.reviewCommandIntents(restartedHost, { includePreview: false });
  const conflicting = review.intents.find((item) => item.intentId === tamperIntent.intentId);
  assert.equal(conflicting?.intakeLinkState, "conflict");
  assert.equal(typeof conflicting?.intakeLinkConflict, "string");
  assert.throws(
    () => restarted.freezeRecon(restartedHost, { operationId: "tamper-freeze" }),
    (error: unknown) => assertCode(error, "INTENT_INTAKE_CONFLICT"),
  );
  assert.equal(restarted.store.readRound(0)?.phase, "recon_intake");
  assert.equal(restarted.store.readRound(0)?.frozenRecon, undefined);
});
