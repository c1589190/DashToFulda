import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { RuntimeError } from "../../src/runtime/errors.js";
import { DecisionRuntimeService } from "../../src/runtime/service.js";
import { listenViewerServer } from "../../src/viewer/server.js";
import { RECON_RULES, TOKENS, seatToken, setupRuntime } from "../runtime-helpers.js";

test("代理人更换：新 DM 接任、旧授权失效且保留确认历史", () => {
  const env = setupRuntime("dm-gm-replace");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-ga",
    delegateParticipantId: "ga-1",
    seats: ["red:fulda"],
  });
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES });
  const oldDm = service.authenticate(seatToken("red:fulda"));
  const ga = service.authenticate(TOKENS.ga);
  const recorded = service.actionRecord(ga, {
    operationId: "record-red",
    stage: "recon",
    seat: "red:fulda",
    candidate: { id: "red-none", kind: "none" },
  });
  service.actionConfirm(oldDm, {
    operationId: "old-confirm",
    intakeId: recorded.intakeId,
    expectedVersion: 1,
  });
  const replacement = service.assignParticipant(host, {
    operationId: "replace-dm-red",
    participantId: "dm-red-fulda-deputy",
    displayName: "代理师长",
    kind: "human",
    role: "dm",
    seat: "red:fulda",
    credential: "deputy-token-0123456789",
  });
  assert.ok(replacement.replacedAppointmentId);
  assert.equal(replacement.credential, "deputy-token-0123456789");
  assert.throws(
    () => service.getWorkContext(oldDm),
    (error: unknown) => error instanceof RuntimeError && error.code === "NO_ACTIVE_APPOINTMENT",
  );
  const newDm = service.authenticate("deputy-token-0123456789");
  const context = service.getWorkContext(newDm);
  assert.equal(context.seats.some((seat) => seat.seat === "red:fulda"), true);
  const record = service.actionGet(newDm, { intakeId: recorded.intakeId });
  assert.equal(record.status, "confirmed");
  assert.equal(record.confirmation?.participantId, "dm-red-fulda");
  // 新 DM 可撤回旧确认的行动并重新表达。
  const withdrawn = service.actionWithdraw(newDm, {
    operationId: "new-dm-withdraw",
    intakeId: recorded.intakeId,
    expectedVersion: 1,
    reason: "接任后重新评估",
  });
  assert.equal(withdrawn.status, "withdrawn");
});

test("日志写入失败不阻断收单与收据持久化", () => {
  const env = setupRuntime("dm-gm-log-fail");
  env.sink.failAll = true;
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-logfail", reconRules: RECON_RULES });
  const recorded = service.actionRecord(service.authenticate(TOKENS.ga), {
    operationId: "record-logfail",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "logfail-draft", kind: "none" },
  });
  assert.equal(recorded.status, "awaiting_confirmation");
  const restarted = new DecisionRuntimeService({ saveDir: env.saveDir, now: env.now });
  const receipt = restarted.getOperationReceipt(restarted.authenticate(TOKENS.host), {
    operationId: "record-logfail",
  });
  assert.deepEqual(receipt.result, recorded);
});

test("GM 工作台通过同一应用服务读取进度与操作", async () => {
  const env = setupRuntime("dm-gm-workbench");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-wb", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const recorded = service.actionRecord(ga, {
    operationId: "wb-record",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { id: "wb-draft", kind: "none" },
  });
  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir: resolve("assets/terrain"),
    scenarioDir: resolve("assets/scenario"),
    port: 0,
    runtime: service,
  });
  try {
    const unauth = await fetch(`${running.url}api/runtime/context`);
    assert.equal(unauth.status, 401);
    const contextResponse = await fetch(`${running.url}api/runtime/context`, {
      headers: { Authorization: `Bearer ${TOKENS.host}` },
    });
    assert.equal(contextResponse.status, 200);
    const contextBody = (await contextResponse.json()) as {
      ok: boolean;
      result: { round: { phase: string }; todos: Array<{ id: string }> };
    };
    assert.equal(contextBody.ok, true);
    assert.equal(contextBody.result.round.phase, "recon_intake");
    assert.equal(
      contextBody.result.todos.some((todo) => todo.id === recorded.intakeId),
      true,
    );
    const confirmStatus = await fetch(`${running.url}api/runtime/call`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKENS.ga}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: "action_confirm",
        input: {
          operationId: "wb-confirm-ga",
          intakeId: recorded.intakeId,
          expectedVersion: 1,
        },
      }),
    });
    assert.equal(confirmStatus.status, 403);
    const confirmResponse = await fetch(`${running.url}api/runtime/call`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${seatToken("blue:fulda")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: "action_confirm",
        input: {
          operationId: "wb-confirm-dm",
          intakeId: recorded.intakeId,
          expectedVersion: 1,
        },
      }),
    });
    assert.equal(confirmResponse.status, 200);
    const confirmed = (await confirmResponse.json()) as {
      ok: boolean;
      result: { status: string };
    };
    assert.equal(confirmed.result.status, "confirmed");
    // 原有只读路径在启用工作台接口时仍拒绝写方法。
    const readonlyPost = await fetch(`${running.url}api/projection`, { method: "POST" });
    assert.equal(readonlyPost.status, 405);
  } finally {
    await running.close();
  }
});
