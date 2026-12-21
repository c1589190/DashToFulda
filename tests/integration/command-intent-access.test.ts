import { FIXTURE_SEATS } from "../fixture-scenario.js";
import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer } from "../../src/mcp/http.js";
import { listenViewerServer } from "../../src/viewer/server.js";
import { RuntimeError } from "../../src/runtime/errors.js";
import { hashFiles } from "../helpers.js";
import { RECON_RULES, TOKENS, setupRuntime } from "../runtime-helpers.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");
const WRITE_TOKEN = "ga-write-only-token-0123456789";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };
function textOf(result: unknown): Record<string, unknown> {
  const tool = result as ToolResult;
  return JSON.parse(tool.content.find((item) => item.type === "text")?.text ?? "{}") as Record<
    string,
    unknown
  >;
}

async function connectMcp(url: string, token: string) {
  const client = new Client({ name: "command-intent-access-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    call: (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }) as Promise<ToolResult>,
    close: async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}

test("GA 读写委托分离：只读不能代录/修订，仅写返回最小收据且不能读取；三入口一致", async () => {
  const env = setupRuntime("command-intent-access-split");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "grant-read-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  });
  service.assignParticipant(host, {
    operationId: "assign-ga-write",
    participantId: "ga-write",
    displayName: "GA 仅写",
    kind: "agent",
    role: "ga",
    credential: WRITE_TOKEN,
  });
  const grantedWrite = service.grantDelegation(host, {
    operationId: "grant-write-blue",
    delegateParticipantId: "ga-write",
    seats: ["blue:fulda"],
    permissions: ["action.record"],
  }).delegation;
  service.openRound(host, { operationId: "access-open", reconRules: RECON_RULES });
  const readGa = service.authenticate(TOKENS.ga);
  const writeGa = service.authenticate(WRITE_TOKEN);

  let modelCalls = 0;
  service.setCommandTranslationModel({
    name: "access-count-model",
    translate() {
      modelCalls += 1;
      return { candidate: { kind: "none", purpose: "按原话不主动侦察" } };
    },
  });

  // 只读者尝试提交/修订：拒绝、零模型调用、无写入。
  const beforeReadonly = hashFiles(env.saveDir);
  await assert.rejects(
    () =>
      service.submitCommandIntent(readGa, {
        operationId: "readonly-submit-text",
        stage: "recon",
        seat: "blue:fulda",
        originalText: "本轮不主动侦察",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.equal(modelCalls, 0);
  assert.deepEqual(hashFiles(env.saveDir), beforeReadonly);
  const hostIntent = await service.submitCommandIntent(host, {
    operationId: "host-seed-intent",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不主动侦察",
    candidate: { kind: "none" },
  });
  const beforeUpdate = hashFiles(env.saveDir);
  await assert.rejects(
    () =>
      service.updateCommandIntent(readGa, {
        operationId: "readonly-update-text",
        intentId: hostIntent.intentId,
        expectedVersion: 1,
        originalText: "改为明确不侦察",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.equal(modelCalls, 0);
  assert.deepEqual(hashFiles(env.saveDir), beforeUpdate);
  assert.equal(
    service.getCommandIntent(readGa, { intentId: hostIntent.intentId }).currentVersion,
    1,
  );

  // 仅写委托：结构化直交成功但只返回最小收据；不能读取/审阅/预演。
  const afterRead = hashFiles(env.saveDir);
  const writeResult = await service.submitCommandIntent(writeGa, {
    operationId: "writeonly-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: undefined,
    candidate: { id: "write-only-candidate", kind: "none" },
  } as never);
  assert.equal(writeResult.status, "awaiting_confirmation");
  assert.equal(writeResult.receiptOnly, true);
  assert.equal("originalText" in writeResult, false);
  assert.equal("candidate" in writeResult, false);
  assert.equal("openQuestions" in writeResult, false);
  assert.equal("submittedBy" in writeResult, false);
  assert.equal(modelCalls, 0);
  const stored = service.getCommandIntent(host, { intentId: writeResult.intentId });
  assert.equal(stored.originalText, null);
  assert.equal(stored.inputKind, "structured");
  assert.equal(stored.inputCandidate?.id, "write-only-candidate");
  assert.equal(stored.candidate?.kind, "none");
  assert.equal((stored.candidate?.preparedBy as { id?: string }).id, "ga-write");
  assert.equal(stored.decisionSource.source, "unknown");
  assert.equal(stored.decisionSource.verified, false);
  assert.notDeepEqual(hashFiles(env.saveDir), afterRead);

  assert.throws(
    () => service.getCommandIntent(writeGa, { intentId: writeResult.intentId }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.throws(
    () => service.previewCommand(writeGa, { intentId: writeResult.intentId }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  const writeReview = service.reviewCommandIntents(writeGa, { includePreview: false });
  assert.deepEqual(writeReview.availableSeats, []);
  assert.equal(writeReview.intents.length, 0);

  // 仅写者用文本提交仍可调用模型并返回最小收据。
  const translated = await service.submitCommandIntent(writeGa, {
    operationId: "writeonly-submit-text",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "本轮不主动侦察",
  });
  assert.equal(translated.status, "awaiting_confirmation");
  assert.equal(translated.receiptOnly, true);
  assert.equal(modelCalls, 1);
  assert.equal("originalText" in translated, false);

  // HTTP 与 MCP 同样拒绝只读代录，零模型调用、无写入。
  const beforeHttp = hashFiles(env.saveDir);
  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
    runtime: service,
  });
  let mcpRunning: Awaited<ReturnType<typeof listenMcpHttpServer>> | undefined;
  const clients: Array<{ close: () => Promise<void> }> = [];
  try {
    const response = await fetch(`${running.url.replace(/\/$/, "")}/api/runtime/call`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKENS.ga}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: "command_intent_submit",
        input: {
          operationId: "http-readonly-submit",
          stage: "recon",
          seat: "blue:fulda",
          originalText: "HTTP 只读尝试",
        },
      }),
    });
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { errorCode: string }).errorCode, "PERMISSION_DENIED");
    const updateResponse = await fetch(`${running.url.replace(/\/$/, "")}/api/runtime/call`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKENS.ga}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: "command_intent_update",
        input: {
          operationId: "http-readonly-update",
          intentId: hostIntent.intentId,
          expectedVersion: 1,
          originalText: "HTTP 只读修订",
        },
      }),
    });
    assert.equal(updateResponse.status, 403);
    assert.equal(
      ((await updateResponse.json()) as { errorCode: string }).errorCode,
      "PERMISSION_DENIED",
    );
    const writeOnlyGet = await fetch(
      `${running.url.replace(/\/$/, "")}/api/runtime/command?intentId=${encodeURIComponent(hostIntent.intentId)}`,
      { headers: { Authorization: `Bearer ${WRITE_TOKEN}` } },
    );
    assert.equal(writeOnlyGet.status, 403);
    const writeOnlyPreview = await fetch(
      `${running.url.replace(/\/$/, "")}/api/runtime/command-preview?intentId=${encodeURIComponent(hostIntent.intentId)}`,
      { headers: { Authorization: `Bearer ${WRITE_TOKEN}` } },
    );
    assert.equal(writeOnlyPreview.status, 403);

    mcpRunning = await listenMcpHttpServer({ service, port: 0 });
    const gaClient = await connectMcp(mcpRunning.url, TOKENS.ga);
    clients.push(gaClient);
    const deniedMcp = await gaClient.call("command_intent_submit", {
      operationId: "mcp-readonly-submit",
      stage: "recon",
      seat: "blue:fulda",
      originalText: "MCP 只读尝试",
    });
    assert.equal(deniedMcp.isError, true);
    assert.equal(textOf(deniedMcp).errorCode, "PERMISSION_DENIED");
    const deniedMcpUpdate = await gaClient.call("command_intent_update", {
      operationId: "mcp-readonly-update",
      intentId: hostIntent.intentId,
      expectedVersion: 1,
      originalText: "MCP 只读修订",
    });
    assert.equal(deniedMcpUpdate.isError, true);
    assert.equal(textOf(deniedMcpUpdate).errorCode, "PERMISSION_DENIED");
    const writeClient = await connectMcp(mcpRunning.url, WRITE_TOKEN);
    clients.push(writeClient);
    const deniedMcpGet = await writeClient.call("command_intent_get", {
      intentId: hostIntent.intentId,
    });
    assert.equal(deniedMcpGet.isError, true);
    assert.equal(textOf(deniedMcpGet).errorCode, "PERMISSION_DENIED");
    const deniedMcpPreview = await writeClient.call("command_preview", {
      intentId: hostIntent.intentId,
    });
    assert.equal(deniedMcpPreview.isError, true);
    assert.equal(textOf(deniedMcpPreview).errorCode, "PERMISSION_DENIED");
    assert.equal(modelCalls, 1);
    assert.deepEqual(hashFiles(env.saveDir), beforeHttp);
  } finally {
    for (const client of clients) await client.close();
    if (mcpRunning) {
      mcpRunning.server.closeAllConnections?.();
      await mcpRunning.close();
    }
    await running.close();
  }

  // 委托撤销后旧凭据立即失去代录与读取权限。
  service.revokeDelegation(host, {
    operationId: "revoke-write-blue",
    delegationId: grantedWrite.delegationId,
  });
  const beforeRevoked = hashFiles(env.saveDir);
  await assert.rejects(
    () =>
      service.submitCommandIntent(writeGa, {
        operationId: "revoked-delegation-submit",
        stage: "recon",
        seat: "blue:fulda",
        candidate: { kind: "none" },
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.equal(modelCalls, 1);
  assert.deepEqual(hashFiles(env.saveDir), beforeRevoked);
});

test("跨席、代理、在任 DM 与撤权边界：代录来源可核实但确认只归目标在任 DM", async () => {
  const env = setupRuntime("command-intent-access-roles");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const gm = service.authenticate(TOKENS.gm);
  service.grantDelegation(host, {
    operationId: "grant-blue-read",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  });
  service.openRound(host, { operationId: "roles-open", reconRules: RECON_RULES });
  const ga = service.authenticate(TOKENS.ga);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);

  await assert.rejects(
    () =>
      service.submitCommandIntent(ga, {
        operationId: "cross-seat-submit",
        stage: "recon",
        seat: "red:fulda",
        candidate: { kind: "none" },
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  const gmIntent = await service.submitCommandIntent(gm, {
    operationId: "gm-proxy-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "GM 按口述代录：不侦察",
    candidate: { kind: "none" },
  });
  assert.equal(gmIntent.source, "gm_agent");
  assert.equal(gmIntent.inputKind, "combined");
  assert.equal(gmIntent.decisionSource.source, "unknown");
  assert.equal(gmIntent.decisionSource.verified, false);
  assert.equal(gmIntent.submittedBy.snapshot.role, "gm");
  assert.equal(gmIntent.submittedBy.snapshot.sourceParticipantId, "dm-blue-fulda");
  assert.throws(
    () =>
      service.confirmCommandIntent(gm, {
        operationId: "gm-confirm-denied",
        intentId: gmIntent.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "UNAUTHORIZED_CONFIRMATION"),
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(dmRed, {
        operationId: "red-confirm-denied",
        intentId: gmIntent.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "UNAUTHORIZED_CONFIRMATION"),
  );
  assert.throws(
    () =>
      service.confirmCommandIntent(ga, {
        operationId: "ga-confirm-denied",
        intentId: gmIntent.intentId,
        expectedVersion: 1,
      }),
    (error: unknown) => assertCode(error, "GA_CANNOT_CONFIRM"),
  );
  const hostIntent = await service.submitCommandIntent(host, {
    operationId: "host-proxy-submit",
    stage: "recon",
    seat: "red:fulda",
    candidate: { id: "host-red-none", kind: "none" },
  });
  assert.equal(hostIntent.source, "host");
  assert.equal(hostIntent.originalText, null);
  assert.equal(hostIntent.inputKind, "structured");
  assert.equal(hostIntent.decisionSource.verified, false);
  service.confirmCommandIntent(dmBlue, {
    operationId: "dm-confirm-gm-intent",
    intentId: gmIntent.intentId,
    expectedVersion: 1,
    intentVersion: 1,
    contentDigest: gmIntent.contentDigest,
  });
  const hostResult = service.confirmCommandIntent(
    service.authenticate(env.tokens["red:fulda"]!),
    {
      operationId: "dm-confirm-host-intent",
      intentId: hostIntent.intentId,
      expectedVersion: 1,
    },
  );
  assert.equal(hostResult.status, "confirmed");

  // DM 本人提交记录 dm，DM Agent 记录 dm_agent 且决策来源可核实。
  const own = await service.submitCommandIntent(dmBlue, {
    operationId: "dm-own-submit",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "不侦察",
    candidate: { id: "dm-blue-none", kind: "none" },
  });
  assert.equal(own.source, "dm");
  assert.equal(own.decisionSource.source, "dm");
  assert.equal(own.decisionSource.verified, true);
  assert.equal(own.decisionSource.participantId, own.submittedBy.participantId);

  // 只读 GA 可读授权席位并得到受限可用席位列表；越权席位被拒。
  const review = service.reviewCommandIntents(ga, { includePreview: false });
  assert.deepEqual(review.availableSeats, ["blue:fulda"]);
  assert.deepEqual(review.seats, ["blue:fulda"]);
  assert.equal(review.intents.every((item) => item.seat === "blue:fulda"), true);
  const filtered = service.reviewCommandIntents(ga, {
    seat: "blue:fulda",
    includePreview: false,
  });
  assert.deepEqual(filtered.availableSeats, ["blue:fulda"]);
  assert.deepEqual(filtered.seats, ["blue:fulda"]);
  assert.throws(
    () =>
      service.reviewCommandIntents(ga, {
        seat: "red:fulda",
        includePreview: false,
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  const hostReview = service.reviewCommandIntents(host, { includePreview: false });
  assert.equal(hostReview.availableSeats.length, FIXTURE_SEATS.length);
  assert.equal(hostReview.seats.length, FIXTURE_SEATS.length);

  // 撤权后旧凭据立即失效。
  service.revokeParticipant(host, {
    operationId: "revoke-ga",
    participantId: "ga-1",
    reason: "结束代录",
  });
  assert.throws(
    () => service.reviewCommandIntents(service.authenticate(TOKENS.ga), {}),
    (error: unknown) =>
      error instanceof RuntimeError &&
      ["INVALID_CREDENTIAL", "PARTICIPANT_REVOKED", "NO_ACTIVE_APPOINTMENT"].includes(error.code),
  );
});
