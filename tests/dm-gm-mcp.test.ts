import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { listenMcpHttpServer, type RunningMcpHttp } from "../src/mcp/http.js";
import { setupRuntime, TOKENS, seatToken } from "./runtime-helpers.js";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
};

function textOf(result: unknown): Record<string, unknown> {
  const tool = result as ToolResult;
  const raw = tool.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(raw) as Record<string, unknown>;
}

async function connectHttp(url: string, token?: string) {
  const client = new Client({ name: "dsh-or-pi-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    ...(token
      ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
      : {}),
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
    call: async (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }),
  };
}

async function stopHttp(running: RunningMcpHttp): Promise<void> {
  running.server.closeAllConnections?.();
  await running.close();
}

test("共享 MCP HTTP：DSH 代录后重启服务，Pi 恢复同一版本与待办，权限与幂等生效", async () => {
  const env = setupRuntime("mcp-runtime");
  env.service.openRound(env.host, {
    operationId: "mcp-open-round",
    reconDeadlineHour: 1,
  });
  let running = await listenMcpHttpServer({ service: env.getService(), port: 0 });

  // 未认证连接被拒绝。
  const unauth = await fetch(running.url, { method: "POST", body: "{}" });
  assert.equal(unauth.status, 401);

  const hostClient = await connectHttp(running.url, TOKENS.host);
  const tools = await hostClient.client.listTools();
  const names = tools.tools.map((tool) => tool.name);
  for (const expected of [
    "get_work_context",
    "round_status",
    "participant_assign",
    "action_record",
    "action_confirm",
    "action_return",
    "inquiry_record",
    "response_record",
    "recon_freeze",
    "recon_publish",
    "round_freeze",
    "task_assign",
    "adjudication_save_draft",
    "trial_run",
    "trial_diff",
    "trial_sign",
    "round_publish",
    "report_export",
    "intelligence_query",
  ]) {
    assert.equal(names.includes(expected), true, `缺少工具 ${expected}`);
  }
  const granted = textOf(
    await hostClient.call("delegation_grant", {
      operationId: "mcp-delegate-ga",
      delegateParticipantId: "ga-1",
      seats: ["blue:fulda"],
    }),
  );
  assert.equal(typeof (granted.delegation as Record<string, unknown>).delegationId, "string");

  // DSH：GA 代录一条草稿。
  const gaClient = await connectHttp(running.url, TOKENS.ga);
  const draftArgs = {
    operationId: "mcp-ga-record",
    stage: "recon",
    seat: "blue:fulda",
    candidate: {
      id: "mcp-blue-draft",
      kind: "none",
      purpose: "PRIVATE_MCP_DRAFT_TEXT",
    },
  };
  const recorded = textOf(await gaClient.call("action_record", draftArgs));
  assert.equal(recorded.status, "awaiting_confirmation");
  assert.equal(recorded.version, 1);
  await gaClient.close();
  await hostClient.close();
  await stopHttp(running);

  // 重启战役服务与 MCP 服务；Pi 使用主推凭据接续同一进度。
  const restarted = new DecisionRuntimeService({ saveDir: env.saveDir, logger: env.logger, now: env.now });
  running = await listenMcpHttpServer({ service: restarted, port: 0 });
  const pi = await connectHttp(running.url, TOKENS.host);
  const context = textOf(await pi.call("get_work_context"));
  assert.equal((context.round as Record<string, unknown>).phase, "recon_intake");
  const seats = context.seats as Array<Record<string, unknown>>;
  const blue = seats.find((item) => item.seat === "blue:fulda")!;
  const records = (blue.recon as { records: Array<Record<string, unknown>> }).records;
  assert.equal(records[0]?.version, 1);
  assert.equal(records[0]?.contentDigest, recorded.contentDigest);
  assert.equal(
    (context.todos as Array<Record<string, unknown>>).some(
      (todo) => todo.id === recorded.intakeId,
    ),
    true,
  );
  const fetched = textOf(await pi.call("action_get", { intakeId: recorded.intakeId }));
  assert.equal(
    ((fetched.currentCandidate as Record<string, unknown>).purpose as string),
    "PRIVATE_MCP_DRAFT_TEXT",
  );

  // Pi 上重试同一操作编号只取回原收据；改内容产生冲突。
  const gaRetry = await connectHttp(running.url, TOKENS.ga);
  const replay = textOf(await gaRetry.call("action_record", draftArgs));
  assert.deepEqual(replay, recorded);
  const conflict = await gaRetry.call("action_record", {
    ...draftArgs,
    candidate: { id: "mcp-blue-draft", kind: "none", purpose: "changed" },
  });
  assert.equal((conflict as ToolResult).isError, true);
  assert.equal(textOf(conflict).errorCode, "OPERATION_CONFLICT");
  await gaRetry.close();

  // 无权连接（其他席位 DM）读不到草稿，不能通过参数声明角色越权。
  const red = await connectHttp(running.url, seatToken("red:fulda"));
  const deniedGet = await red.call("action_get", { intakeId: recorded.intakeId });
  assert.equal((deniedGet as ToolResult).isError, true);
  assert.equal(textOf(deniedGet).errorCode, "PERMISSION_DENIED");
  const redContext = textOf(await red.call("get_work_context"));
  assert.equal(JSON.stringify(redContext).includes("mcp-blue-draft"), false);
  assert.equal(JSON.stringify(redContext).includes("PRIVATE_MCP_DRAFT_TEXT"), false);
  const forged = await red.call("action_record", {
    operationId: "forged-record",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { kind: "none" },
  });
  assert.equal((forged as ToolResult).isError, true);
  assert.equal(textOf(forged).errorCode, "PERMISSION_DENIED");
  await red.close();
  await pi.close();
  await stopHttp(running);

  // 日志不包含私令正文和凭据。
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_MCP_DRAFT_TEXT"), false);
  assert.equal(logText.includes(TOKENS.host), false);
  assert.equal(logText.includes(TOKENS.ga), false);
});

test("共享 MCP stdio：同一存档读取进度并拒绝无权席位", async () => {
  const env = setupRuntime("mcp-stdio");
  env.service.openRound(env.host, { operationId: "stdio-open" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      resolve("dist/src/mcp/serve.js"),
      "--stdio",
      "--save",
      env.saveDir,
    ],
    env: {
      ...process.env,
      DASHTOFULDA_TOKEN: TOKENS.host,
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "pi-stdio-test", version: "0.1.0" });
  await client.connect(transport);
  const context = textOf(await client.callTool({ name: "round_status", arguments: {} }));
  assert.equal(context.phase, "recon_intake");
  assert.equal(Array.isArray(context.seats), true);
  await transport.close();
  await client.close().catch(() => undefined);
});
