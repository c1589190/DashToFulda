import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer } from "../src/mcp/http.js";
import { RuntimeError } from "../src/runtime/errors.js";
import { RECON_RULES, TOKENS, seatToken, setupRuntime } from "./runtime-helpers.js";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
};

function textOf(result: unknown): Record<string, unknown> {
  const tool = result as ToolResult;
  const raw = tool.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(raw) as Record<string, unknown>;
}

async function connectHttp(url: string, token: string) {
  const client = new Client({ name: "command-intent-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }) as Promise<ToolResult>,
    close: async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}

test("MCP 注册命令意图工具并验证认证、代录权限、幂等、撤权与稳定错误码", async () => {
  const env = setupRuntime("command-intent-mcp");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "delegate-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-mcp-intent", reconRules: RECON_RULES });
  const running = await listenMcpHttpServer({ service, port: 0 });
  const clients: Array<{ close: () => Promise<void> }> = [];
  try {
    const hostClient = await connectHttp(running.url, TOKENS.host);
    clients.push(hostClient);
    const names = (await hostClient.client.listTools()).tools.map((tool) => tool.name);
    for (const expected of [
      "command_intent_submit",
      "command_intent_update",
      "command_intent_get",
      "command_intent_confirm",
      "command_intent_return",
      "command_intent_review",
      "command_preview",
    ]) {
      assert.equal(names.includes(expected), true, `缺少工具 ${expected}`);
    }

    const gaClient = await connectHttp(running.url, TOKENS.ga);
    clients.push(gaClient);
    const submitArgs = {
      operationId: "mcp-intent-submit",
      stage: "recon",
      seat: "blue:fulda",
      originalText: "PRIVATE_MCP_INTENT_ORIGINAL 不侦察",
      candidate: { kind: "none" },
    };
    const submitted = await gaClient.call("command_intent_submit", submitArgs);
    assert.notEqual(submitted.isError, true);
    const intent = textOf(submitted);
    assert.equal(intent.status, "awaiting_confirmation");
    assert.equal(intent.source, "ga");
    assert.equal(typeof intent.intentId, "string");
    assert.equal(intent.originalText, "PRIVATE_MCP_INTENT_ORIGINAL 不侦察");
    const replay = await gaClient.call("command_intent_submit", submitArgs);
    assert.deepEqual(textOf(replay), intent);
    const conflict = await gaClient.call("command_intent_submit", {
      ...submitArgs,
      originalText: "PRIVATE_MCP_INTENT_ORIGINAL 改变内容",
    });
    assert.equal(conflict.isError, true);
    assert.equal(textOf(conflict).errorCode, "OPERATION_CONFLICT");

    const gaConfirm = await gaClient.call("command_intent_confirm", {
      operationId: "mcp-ga-confirm",
      intentId: intent.intentId,
      expectedVersion: 1,
    });
    assert.equal(gaConfirm.isError, true);
    assert.equal(textOf(gaConfirm).errorCode, "GA_CANNOT_CONFIRM");

    const gmClient = await connectHttp(running.url, TOKENS.gm);
    clients.push(gmClient);
    const gmSubmit = textOf(
      await gmClient.call("command_intent_submit", {
        operationId: "mcp-gm-submit",
        openingHour: 0,
        stage: "recon",
        seat: "blue:fulda",
        originalText: "GM Agent 按口述代录：不主动侦察",
        candidate: { kind: "none" },
      }),
    );
    assert.equal(gmSubmit.source, "gm_agent");
    const gmConfirm = await gmClient.call("command_intent_confirm", {
      operationId: "mcp-gm-confirm",
      intentId: gmSubmit.intentId,
      expectedVersion: 1,
    });
    assert.equal(gmConfirm.isError, true);
    assert.equal(textOf(gmConfirm).errorCode, "UNAUTHORIZED_CONFIRMATION");

    const dmClient = await connectHttp(running.url, seatToken("blue:fulda"));
    clients.push(dmClient);
    const updated = textOf(
      await gaClient.call("command_intent_update", {
        operationId: "mcp-intent-update",
        intentId: intent.intentId,
        expectedVersion: 1,
        originalText: "PRIVATE_MCP_INTENT_ORIGINAL 明确不侦察",
        candidate: { kind: "none" },
      }),
    );
    assert.equal(updated.version, 2);
    const staleVersion = await gaClient.call("command_intent_update", {
      operationId: "mcp-intent-update-stale",
      intentId: intent.intentId,
      expectedVersion: 1,
      originalText: "过期版本提交",
    });
    assert.equal(staleVersion.isError, true);
    assert.equal(textOf(staleVersion).errorCode, "VERSION_CONFLICT");
    const confirmed = textOf(
      await dmClient.call("command_intent_confirm", {
        operationId: "mcp-dm-confirm",
        intentId: intent.intentId,
        expectedVersion: 2,
        intentVersion: 2,
        contentDigest: updated.contentDigest,
      }),
    );
    assert.equal(confirmed.status, "confirmed");

    const preview = textOf(
      await hostClient.call("command_preview", {
        intentId: intent.intentId,
        intentVersion: 2,
      }),
    );
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.published, false);
    assert.equal(preview.label, "未发布预演");
    const stalePreview = await hostClient.call("command_preview", {
      intentId: intent.intentId,
      intentVersion: 1,
    });
    assert.equal(stalePreview.isError, true);
    assert.equal(textOf(stalePreview).errorCode, "STALE_PREVIEW_VERSION");

    // 其他席位 DM 无权读取、审阅或预演别席命令意图。
    const redClient = await connectHttp(running.url, seatToken("red:fulda"));
    clients.push(redClient);
    const deniedGet = await redClient.call("command_intent_get", { intentId: intent.intentId });
    assert.equal(deniedGet.isError, true);
    assert.equal(textOf(deniedGet).errorCode, "PERMISSION_DENIED");
    const deniedReview = await redClient.call("command_intent_review", {
      seat: "blue:fulda",
    });
    assert.equal(deniedReview.isError, true);
    assert.equal(textOf(deniedReview).errorCode, "PERMISSION_DENIED");
    const ownReview = textOf(await redClient.call("command_intent_review", {}));
    assert.equal(
      JSON.stringify(ownReview).includes("PRIVATE_MCP_INTENT_ORIGINAL"),
      false,
    );
    assert.equal((ownReview.intents as unknown[]).length, 0);

    // 结构化直交可省略 originalText；仅改候选保留空原话并标注人工修订。
    const structured = textOf(
      await gmClient.call("command_intent_submit", {
        operationId: "mcp-structured-submit",
        openingHour: 0,
        stage: "recon",
        seat: "blue:hq",
        candidate: { id: "mcp-structured-none", kind: "none" },
      }),
    );
    assert.equal(structured.status, "awaiting_confirmation");
    assert.equal(structured.originalText, null);
    assert.equal(structured.inputKind, "structured");
    assert.equal(structured.candidateSource, "submitted");
    const structuredUpdate = textOf(
      await gmClient.call("command_intent_update", {
        operationId: "mcp-structured-update",
        intentId: structured.intentId,
        expectedVersion: 1,
        candidate: { kind: "none", purpose: "人工修订" },
      }),
    );
    assert.equal(structuredUpdate.version, 2);
    assert.equal(structuredUpdate.originalText, null);
    assert.equal(structuredUpdate.inputKind, "structured");
    assert.equal(structuredUpdate.candidateSource, "manual_revision");
    assert.equal((structuredUpdate.translation as { status?: string }).status, "skipped");

    // 撤权后旧凭据立即失效，返回稳定认证错误码。
    service.revokeParticipant(host, {
      operationId: "mcp-revoke-ga",
      participantId: "ga-1",
      reason: "结束代录",
    });
    await assert.rejects(
      () => gaClient.call("command_intent_get", { intentId: intent.intentId }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        return /INVALID_CREDENTIAL|PARTICIPANT_REVOKED|NO_ACTIVE_APPOINTMENT/.test(message);
      },
    );
  } finally {
    for (const client of clients) await client.close();
    running.server.closeAllConnections?.();
    await running.close();
  }
  const officialService = env.getService();
  assert.throws(
    () =>
      officialService.confirmCommandIntent(env.principals["red:fulda"]!, {
        operationId: "unused",
        intentId: "unknown",
        expectedVersion: 1,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNKNOWN_INTENT",
  );
});
