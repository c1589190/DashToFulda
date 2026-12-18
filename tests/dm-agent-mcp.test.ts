import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer, type RunningMcpHttp } from "../src/mcp/http.js";
import { TOKENS, RECON_RULES, setupRuntime } from "./runtime-helpers.js";

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };

function textOf(result: unknown): Record<string, unknown> {
  const tool = result as ToolResult;
  return JSON.parse(tool.content.find((item) => item.type === "text")?.text ?? "{}") as Record<string, unknown>;
}

async function connect(url: string, token: string) {
  const client = new Client({ name: "dm-agent-mcp-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }),
    close: async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}

test("共享 MCP 提供简报、回执、研判、席间通信和个人记忆工具", async () => {
  const env = setupRuntime("dm-agent-mcp", { withIntel: true });
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-mcp", reconRules: RECON_RULES });
  let running: RunningMcpHttp = await listenMcpHttpServer({ service, port: 0 });
  try {
    const hostClient = await connect(running.url, TOKENS.host);
    const names = (await hostClient.client.listTools()).tools.map((item) => item.name);
    for (const expected of [
      "seat_briefing",
      "recon_receipt",
      "activity_status",
      "activity_complete",
      "activity_control",
      "communication_contacts",
      "communication_send",
      "communication_reply",
      "communication_inbox",
      "communication_handle",
      "communication_wait",
      "decision_memory_get",
      "decision_memory_update",
    ]) {
      assert.equal(names.includes(expected), true, `缺少工具 ${expected}`);
    }
    const status = textOf(await hostClient.call("activity_status", {}));
    assert.equal((status.seats as unknown[]).length, 6);

    const blue = await connect(running.url, env.tokens["blue:fulda"]!);
    const hq = await connect(running.url, env.tokens["blue:hq"]!);
    const red = await connect(running.url, env.tokens["red:fulda"]!);
    const briefing = textOf(await blue.call("seat_briefing"));
    assert.equal(briefing.seat, "blue:fulda");
    assert.equal(
      (briefing.intelligence as { reports: unknown[] }).reports.length > 0,
      true,
    );
    assert.equal(
      JSON.stringify(briefing).includes("RD-003-0"),
      false,
    );
    const contacts = textOf(await blue.call("communication_contacts"));
    assert.equal(
      (contacts.contacts as Array<{ seat: string }>).some((item) => item.seat === "blue:hq"),
      true,
    );
    const denied = await blue.call("communication_send", {
      operationId: "mcp-cross",
      toSeat: "red:fulda",
      text: "不应送达",
    });
    assert.equal((denied as ToolResult).isError, true);
    assert.equal(textOf(denied).errorCode, "CROSS_SIDE_COMMUNICATION_DENIED");

    const sent = textOf(
      await blue.call("communication_send", {
        operationId: "mcp-send",
        toSeat: "blue:hq",
        kind: "todo",
        requiresReply: true,
        text: "MCP 协同请求",
      }),
    );
    const inbox = textOf(await hq.call("communication_inbox", { status: "pending" }));
    assert.equal((inbox.received as unknown[]).length, 1);
    const redInbox = textOf(await red.call("communication_inbox", { status: "all" }));
    assert.equal(JSON.stringify(redInbox).includes("MCP 协同请求"), false);
    const reply = textOf(
      await hq.call("communication_reply", {
        operationId: "mcp-reply",
        letterId: sent.letterId,
        text: "MCP 回复",
      }),
    );
    assert.equal(reply.replyTo, sent.letterId);
    const wait = textOf(
      await blue.call("communication_wait", { afterSequence: 9999, timeoutMs: 20 }),
    );
    assert.equal(wait.status, "timeout");

    const completed = textOf(
      await blue.call("activity_complete", {
        operationId: "mcp-complete",
        memo: "MCP 研判备忘",
      }),
    );
    assert.equal(completed.status, "completed");
    const paused = textOf(
      await hostClient.call("activity_control", {
        operationId: "mcp-pause",
        action: "pause",
        reason: "检查研判",
      }),
    );
    assert.equal(paused.paused, true);

    const memoryUpdate = textOf(
      await blue.call("decision_memory_update", {
        operationId: "mcp-memory",
        facts: ["MCP 可见事实"],
        openItems: ["MCP 待办"],
      }),
    );
    assert.equal(memoryUpdate.version, 1);
    const memory = textOf(await blue.call("decision_memory_get"));
    assert.deepEqual(memory.facts, ["MCP 可见事实"]);

    // 发布侦察后经 MCP 读取回执，H+0 简报仍独立可用。
    await blue.close();
    await hq.close();
    await red.close();
    await hostClient.close();
  } finally {
    running.server.closeAllConnections?.();
    await running.close();
  }
});
