import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeError } from "../src/runtime/errors.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

test("命令意图幂等、版本冲突、退回与旧确认失效", async () => {
  const env = setupRuntime("intent-model-version");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-version", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const dm = service.authenticate(env.tokens["blue:fulda"]!);
  const gm = service.authenticate(TOKENS.gm);
  const submitInput = {
    operationId: "version-submit",
    stage: "recon" as const,
    seat: "blue:fulda" as const,
    originalText: "不侦察",
    candidate: { kind: "none" },
  };
  const created = await service.submitCommandIntent(ga, submitInput);
  assert.equal(created.status, "awaiting_confirmation");
  assert.deepEqual(await service.submitCommandIntent(ga, submitInput), created);
  await assert.rejects(
    () =>
      service.submitCommandIntent(ga, {
        ...submitInput,
        originalText: "不同内容",
      }),
    (error: unknown) => assertCode(error, "OPERATION_CONFLICT"),
  );

  const confirmed = service.confirmCommandIntent(dm, {
    operationId: "version-confirm-1",
    intentId: created.intentId,
    expectedVersion: 1,
    intentVersion: 1,
    contentDigest: created.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.confirmedBy, "dm-blue-fulda");

  await assert.rejects(
    () =>
      service.updateCommandIntent(ga, {
        operationId: "version-update-conflict",
        intentId: created.intentId,
        expectedVersion: 99,
        originalText: "修订",
      }),
    (error: unknown) =>
      error instanceof RuntimeError &&
      error.code === "VERSION_CONFLICT" &&
      (error.details?.currentVersion as number) === 1,
  );
  const updated = await service.updateCommandIntent(ga, {
    operationId: "version-update-1",
    intentId: created.intentId,
    expectedVersion: 1,
    originalText: "改为明确不侦察并保持戒备",
    candidate: { kind: "none" },
  });
  assert.equal(updated.version, 2);
  assert.equal(updated.status, "awaiting_confirmation");
  const afterUpdate = service.getCommandIntent(host, { intentId: created.intentId });
  assert.equal(afterUpdate.confirmation, undefined);
  assert.throws(
    () =>
      service.confirmCommandIntent(dm, {
        operationId: "version-confirm-stale",
        intentId: created.intentId,
        expectedVersion: 2,
        intentVersion: 1,
        contentDigest: created.contentDigest,
      }),
    (error: unknown) => assertCode(error, "STALE_CONFIRMATION"),
  );
  service.confirmCommandIntent(dm, {
    operationId: "version-confirm-2",
    intentId: created.intentId,
    expectedVersion: 2,
    intentVersion: 2,
    contentDigest: updated.contentDigest,
  });
  const returned = service.returnCommandIntent(gm, {
    operationId: "version-return",
    intentId: created.intentId,
    expectedVersion: 2,
    reason: "请补充说明",
  });
  assert.equal(returned.status, "returned");
  assert.equal(
    service.store.readRound(0)!.intake[created.intakeId!]?.status,
    "returned",
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(dm, {
        operationId: "version-confirm-returned",
        intentId: created.intentId,
        expectedVersion: 2,
      }),
    (error: unknown) => assertCode(error, "INVALID_INTENT_STATE"),
  );
  const revised = await service.updateCommandIntent(ga, {
    operationId: "version-update-2",
    intentId: created.intentId,
    expectedVersion: 2,
    originalText: "明确不侦察，补充说明已核对",
    candidate: { kind: "none" },
  });
  assert.equal(revised.version, 3);
  assert.equal(revised.status, "awaiting_confirmation");
  assert.equal(revised.intakeVersion, 3);
  const replay = await service.updateCommandIntent(ga, {
    operationId: "version-update-2",
    intentId: created.intentId,
    expectedVersion: 2,
    originalText: "明确不侦察，补充说明已核对",
    candidate: { kind: "none" },
  });
  assert.deepEqual(replay, revised);
});

test("GM Agent/GA 代录可提交但不能确认，目标席位在任 DM 才能确认", async () => {
  const env = setupRuntime("intent-model-permissions");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-perm", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const gm = service.authenticate(TOKENS.gm);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);

  await assert.rejects(
    () =>
      service.submitCommandIntent(ga, {
        operationId: "ga-wrong-seat",
        stage: "recon",
        seat: "red:fulda",
        originalText: "不侦察",
        candidate: { kind: "none" },
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  const fromGa = await service.submitCommandIntent(ga, {
    operationId: "perm-ga-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "不侦察",
    candidate: { kind: "none" },
  });
  assert.equal(fromGa.source, "ga");
  assert.throws(
    () =>
      service.confirmCommandIntent(ga, {
        operationId: "perm-ga-confirm",
        intentId: fromGa.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "GA_CANNOT_CONFIRM"),
  );
  const fromGm = await service.submitCommandIntent(gm, {
    operationId: "perm-gm-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "按 DM 口述，不主动侦察",
    candidate: { kind: "none" },
  });
  assert.equal(fromGm.source, "gm_agent");
  assert.equal(fromGm.submittedBy.participantId, "gm-1");
  assert.equal(fromGm.submittedBy.snapshot.role, "gm");
  assert.equal(fromGm.submittedBy.snapshot.sourceParticipantId, "dm-blue-fulda");
  assert.equal(
    (fromGm.candidate?.preparedBy as { role?: string; id?: string } | undefined)?.role,
    "ga",
  );
  assert.equal(
    (fromGm.candidate?.preparedBy as { id?: string } | undefined)?.id,
    "gm-1",
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(gm, {
        operationId: "perm-gm-confirm",
        intentId: fromGm.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "UNAUTHORIZED_CONFIRMATION"),
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(dmRed, {
        operationId: "perm-red-confirm",
        intentId: fromGm.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "UNAUTHORIZED_CONFIRMATION"),
  );
  const confirmed = service.confirmCommandIntent(dmBlue, {
    operationId: "perm-dm-confirm",
    intentId: fromGm.intentId,
    expectedVersion: 1,
    intentVersion: 1,
    contentDigest: fromGm.contentDigest,
  });
  assert.equal(confirmed.status, "confirmed");
  const stored = service.store.readRound(0)!;
  assert.equal(stored.commandInterpretations?.[fromGm.intentId]?.status, "confirmed");
  assert.equal(stored.commandInterpretations?.[fromGa.intentId]?.status, "awaiting_confirmation");
});
