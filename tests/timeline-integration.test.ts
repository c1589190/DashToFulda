import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleRuntimeApi } from "../src/runtime/http-api.js";
import { listenMcpHttpServer } from "../src/mcp/http.js";
import { listenViewerServer } from "../src/viewer/server.js";
import {
  readTimelineView,
} from "../src/timeline/store.js";
import { loadPublishedChain } from "../src/storage/campaign-store.js";
import {
  forkFromOpening,
  setupTimelineRuntime,
  upgradeEnv,
} from "./timeline-helpers.js";

async function listenRuntimeApi(service: import("../src/runtime/service.js").DecisionRuntimeService) {
  const web = createServer((req, res) => {
    void handleRuntimeApi(req, res, service);
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const address = web.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((done) => {
        web.closeAllConnections?.();
        web.close(() => done());
      }),
  };
}

test("时间线 5.1/5.2：HTTP、MCP 与授权隔离、幂等、错误码和诊断脱敏", async (t) => {
  const env = setupTimelineRuntime("timeline-integration");
  const service = env.getService();
  const web = await listenRuntimeApi(service);
  t.after(async () => {
    await web.close();
  });
  const call = async (
    method: string,
    path: string,
    token?: string,
    body?: unknown,
  ) => {
    const response = await fetch(`${web.url}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const payload = (await response.json()) as {
      ok: boolean;
      result?: unknown;
      errorCode?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
    return { status: response.status, payload };
  };

  // 未认证、普通席位、GM、GA 均无法访问主持分支资料；无 token 的只读回退不适用。
  assert.equal((await call("GET", "/api/runtime/timeline/nodes")).status, 401);
  for (const role of ["red:fulda", "gm", "ga"] as const) {
    const denied = await call(
      "GET",
      "/api/runtime/timeline/nodes",
      env.tokens[role],
    );
    assert.equal(denied.status, 403, role);
    assert.equal(denied.payload.errorCode, "PERMISSION_DENIED");
  }
  assert.equal(
    (
      await call("POST", "/api/runtime/timeline/upgrade", env.tokens["red:fulda"], {
        operationId: "dm-forbidden",
      })
    ).status,
    403,
  );
  // 撤权主推身份同样被拒绝。
  const secondHost = service.assignParticipant(env.host, {
    operationId: "assign-host-2",
    participantId: "host-2",
    displayName: "副主推",
    kind: "human",
    role: "host",
    credential: "host-2-token-0123456789",
  });
  assert.ok(secondHost.credential);
  service.revokeParticipant(env.host, {
    operationId: "revoke-host-2",
    participantId: "host-2",
    reason: "撤权测试",
  });
  const revoked = await call(
    "GET",
    "/api/runtime/timeline/nodes",
    "host-2-token-0123456789",
  );
  assert.equal(revoked.status, 401);
  assert.ok(
    ["INVALID_CREDENTIAL", "PARTICIPANT_REVOKED", "NO_ACTIVE_APPOINTMENT"].includes(
      revoked.payload.errorCode ?? "",
    ),
  );

  const listed = await call(
    "GET",
    "/api/runtime/timeline/nodes",
    env.tokens.host,
  );
  assert.equal(listed.status, 200);
  const initial = listed.payload.result as {
    storageFormat: string;
    upgradeRequired: boolean;
    nodes: Array<{ nodeId: string; hour: number; kind: string }>;
  };
  assert.equal(initial.storageFormat, "legacy-v1");
  assert.equal(initial.upgradeRequired, true);
  const upgraded = await call(
    "POST",
    "/api/runtime/timeline/upgrade",
    env.tokens.host,
    { operationId: "http-upgrade" },
  );
  assert.equal(upgraded.status, 200);
  const upgradeReplay = await call(
    "POST",
    "/api/runtime/call",
    env.tokens.host,
    { method: "timeline_upgrade", input: { operationId: "http-upgrade" } },
  );
  assert.deepEqual(upgradeReplay.payload.result, upgraded.payload.result);
  const openingNode = (
    await call("GET", "/api/runtime/timeline/nodes?kind=opening", env.tokens.host)
  ).payload.result as { nodes: Array<{ nodeId: string }> };
  const openingId = openingNode.nodes[0]!.nodeId;
  const fork = await call(
    "POST",
    "/api/runtime/timeline/fork",
    env.tokens.host,
    {
      operationId: "http-fork",
      sourceNodeId: openingId,
      name: "PRIVATE_SECRET_BRANCH_NAME",
    },
  );
  assert.equal(fork.status, 200);
  const branch = (fork.payload.result as { branch: { branchId: string; revision: number } })
    .branch;
  // 版本冲突、非法 ID、未知对象与操作号冲突返回稳定错误码。
  const versionConflict = await call(
    "POST",
    "/api/runtime/call",
    env.tokens.host,
    {
      method: "timeline_fork",
      input: {
        operationId: "http-fork-version",
        sourceNodeId: openingId,
        sourceBranchId: branch.branchId,
        expectedVersion: 99,
      },
    },
  );
  assert.equal(versionConflict.status, 409);
  assert.equal(versionConflict.payload.errorCode, "VERSION_CONFLICT");
  const badId = await call(
    "POST",
    "/api/runtime/call",
    env.tokens.host,
    { method: "timeline_get_node", input: { nodeId: "../escape" } },
  );
  assert.equal(badId.status, 400);
  assert.equal(badId.payload.errorCode, "INVALID_RUNTIME_INPUT");
  const unknownBranch = await call(
    "POST",
    "/api/runtime/call",
    env.tokens.host,
    { method: "timeline_list_nodes", input: { branchId: "branch-missing" } },
  );
  assert.equal(unknownBranch.status, 404);
  assert.equal(unknownBranch.payload.errorCode, "UNKNOWN_BRANCH");
  const operationConflict = await call(
    "POST",
    "/api/runtime/timeline/fork",
    env.tokens.host,
    { operationId: "http-fork", sourceNodeId: openingId, name: "不同请求" },
  );
  assert.equal(operationConflict.status, 409);
  assert.equal(operationConflict.payload.errorCode, "OPERATION_CONFLICT");

  // HTTP 完成更正、重推、比较与切换。
  const changes = [
    {
      target: { kind: "unit.morale", unitId: "red-1st-armor" },
      expectedValue: "high",
      newValue: "low",
    },
  ];
  const preview = await call(
    "POST",
    "/api/runtime/timeline/corrections/preview",
    env.tokens.host,
    { branchId: branch.branchId, changes, reason: "HTTP 更正", effectiveHour: 16 },
  );
  assert.equal(preview.status, 200);
  const previewResult = preview.payload.result as { previewDigest: string; valid: boolean };
  assert.equal(previewResult.valid, true);
  const apply = await call(
    "POST",
    "/api/runtime/timeline/corrections/apply",
    env.tokens.host,
    {
      operationId: "http-apply-correction",
      branchId: branch.branchId,
      changes,
      reason: "HTTP 更正",
      effectiveHour: 16,
      previewDigest: previewResult.previewDigest,
    },
  );
  assert.equal(apply.status, 200);
  const applyRetry = await call(
    "POST",
    "/api/runtime/timeline/corrections/apply",
    env.tokens.host,
    {
      operationId: "http-apply-correction",
      branchId: branch.branchId,
      changes,
      reason: "HTTP 更正",
      effectiveHour: 16,
      previewDigest: previewResult.previewDigest,
    },
  );
  assert.deepEqual(applyRetry.payload.result, apply.payload.result);
  const targetNode = (
    await call(
      "GET",
      "/api/runtime/timeline/nodes?branchId=main&kind=round",
      env.tokens.host,
    )
  ).payload.result as { nodes: Array<{ nodeId: string; hour: number }> };
  const target = targetNode.nodes.find((node) => node.hour === 24)!;
  const started = await call(
    "POST",
    "/api/runtime/timeline/replays/start",
    env.tokens.host,
    { operationId: "http-replay", branchId: branch.branchId, targetNodeId: target.nodeId },
  );
  assert.equal(started.status, 200);
  let replay = started.payload.result as {
    replayId: string;
    version: number;
    status: string;
    pendingItems: Array<{
      kind: string;
      trialId?: string;
      resultDigest?: string;
    }>;
  };
  assert.equal(replay.status, "paused");
  for (let index = 0; index < 4 && replay.status === "paused"; index += 1) {
    const pending = replay.pendingItems[0]!;
    assert.equal(pending.kind, "signature_required");
    const resumed = await call(
      "POST",
      `/api/runtime/timeline/replays/${replay.replayId}/resume`,
      env.tokens.host,
      {
        operationId: `http-sign-${index}`,
        expectedVersion: replay.version,
        resolution: {
          action: "sign",
          trialId: pending.trialId,
          resultDigest: pending.resultDigest,
        },
      },
    );
    assert.equal(resumed.status, 200);
    replay = resumed.payload.result as typeof replay;
  }
  assert.equal(replay.status, "completed");
  const replayGet = await call(
    "GET",
    `/api/runtime/timeline/replays/${replay.replayId}`,
    env.tokens.host,
  );
  assert.equal(replayGet.status, 200);
  const branchHead = (
    await call(
      "GET",
      `/api/runtime/timeline/nodes?branchId=${branch.branchId}`,
      env.tokens.host,
    )
  ).payload.result as { formal: { headNodeId: string }; nodes: Array<{ nodeId: string; hour: number }> };
  const headId = branchHead.nodes.find((node) => node.hour === 24)!.nodeId;
  const compare = await call(
    "GET",
    `/api/runtime/timeline/compare?fromNodeId=${target.nodeId}&toNodeId=${headId}&limit=5`,
    env.tokens.host,
  );
  assert.equal(compare.status, 200);
  const comparison = compare.payload.result as {
    comparisonDigest: string;
    items: Array<{ field?: string }>;
  };
  assert.equal(comparison.items.some((item) => item.field === "morale"), true);

  // 只读复盘不能读取分支资料，正式投影不暴露分支或私令。
  const viewer = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir: resolve("assets/terrain"),
    scenarioDir: resolve("assets/scenario"),
    viewerAssetsDir: resolve("assets/viewer"),
    port: 0,
    runtime: service,
  });
  t.after(async () => {
    viewer.server.closeAllConnections?.();
    await viewer.close();
  });
  const projectionText = await fetch(`${viewer.url}api/projection`).then((res) => res.text());
  assert.equal(projectionText.includes("PRIVATE_TIMELINE_ORDER"), false);
  assert.equal(projectionText.includes("PRIVATE_GUIDANCE"), false);
  assert.equal(projectionText.includes("PRIVATE_SECRET_BRANCH_NAME"), false);
  assert.equal(projectionText.includes(branch.branchId), false);
  const viewerDenied = await fetch(`${viewer.url}api/runtime/timeline/nodes`);
  assert.equal(viewerDenied.status, 401);
  const viewerDeniedDm = await fetch(`${viewer.url}api/runtime/timeline/nodes`, {
    headers: { Authorization: `Bearer ${env.tokens["red:fulda"]}` },
  });
  assert.equal(viewerDeniedDm.status, 403);
  // 未切换前正式状态不变。
  assert.equal(loadPublishedChain(env.saveDir).pointer.hour, 24);
  assert.equal(
    loadPublishedChain(env.saveDir).rounds[1]!.history.signature.signerId,
    "gm-1",
  );

  const activated = await call(
    "POST",
    "/api/runtime/timeline/activate",
    env.tokens.host,
    {
      operationId: "http-activate",
      branchId: branch.branchId,
      nodeId: headId,
      expectedFormalHeadNodeId: target.nodeId,
      expectedTargetRevision: 4,
      approval: {
        reason: "HTTP 核对后切换",
        comparisonDigest: comparison.comparisonDigest,
      },
    },
  );
  assert.equal(activated.status, 200);
  assert.equal(
    (activated.payload.result as { formalNodeId: string }).formalNodeId,
    headId,
  );
  assert.equal(loadPublishedChain(env.saveDir).pointer.hour, 24);

  // MCP：主持人工具可用，普通席位调用被拒。
  const mcp = await listenMcpHttpServer({ service, port: 0 });
  t.after(async () => {
    mcp.server.closeAllConnections?.();
    await mcp.close();
  });
  const hostClient = new Client({ name: "timeline-host", version: "1" });
  t.after(async () => {
    await hostClient.close();
  });
  await hostClient.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${env.tokens.host}` } },
    }),
  );
  const names = (await hostClient.listTools()).tools.map((tool) => tool.name);
  for (const name of [
    "timeline_upgrade",
    "timeline_list_nodes",
    "timeline_get_node",
    "timeline_fork",
    "timeline_preview_correction",
    "timeline_apply_correction",
    "timeline_start_replay",
    "timeline_get_replay",
    "timeline_resume_replay",
    "timeline_cancel_replay",
    "timeline_compare",
    "timeline_activate",
  ]) {
    assert.equal(names.includes(name), true, name);
  }
  const mcpResult = await hostClient.callTool({
    name: "timeline_get_node",
    arguments: { nodeId: headId, includeState: true },
  });
  assert.ok(!mcpResult.isError, JSON.stringify(mcpResult.content));
  const nodePayload = JSON.parse((mcpResult.content as { text: string }[])[0]!.text) as {
    node: { nodeId: string };
    state: { units: Record<string, { morale?: string }> };
  };
  assert.equal(nodePayload.node.nodeId, headId);
  assert.equal(nodePayload.state.units["red-1st-armor"]?.morale, "low");
  const dmClient = new Client({ name: "timeline-dm", version: "1" });
  t.after(async () => {
    await dmClient.close();
  });
  await dmClient.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${env.tokens["red:fulda"]}` } },
    }),
  );
  const deniedTool = await dmClient.callTool({
    name: "timeline_list_nodes",
    arguments: {},
  });
  assert.equal(deniedTool.isError, true);
  const deniedPayload = JSON.parse(
    (deniedTool.content as { text: string }[])[0]!.text,
  ) as { errorCode: string };
  assert.equal(deniedPayload.errorCode, "PERMISSION_DENIED");

  // 日志白名单与脱敏：记录分支、节点、重推、耗时，不写入原令/私令/凭据。
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_TIMELINE_ORDER"), false);
  assert.equal(logText.includes("PRIVATE_GUIDANCE"), false);
  assert.equal(logText.includes("PRIVATE_SECRET_BRANCH_NAME"), false);
  assert.equal(logText.includes(env.tokens.host!), false);
  assert.equal(logText.includes(env.tokens["red:fulda"]!), false);
  const timelineLogs = env.sink.records.filter((record) =>
    record.event.startsWith("timeline."),
  );
  assert.equal(timelineLogs.length > 0, true);
  assert.equal(timelineLogs.some((record) => typeof record.branchId === "string"), true);
  assert.equal(timelineLogs.some((record) => typeof record.nodeId === "string"), true);
  assert.equal(
    timelineLogs.some((record) => typeof record.replayId === "string"),
    true,
  );
  assert.equal(
    timelineLogs.every((record) => typeof record.durationMs === "number"),
    true,
  );
  assert.equal(
    timelineLogs.some((record) => typeof record.errorCode === "string"),
    true,
  );
});

test("时间线 5.2：日志写入失败不影响时间线操作、收据、幂等与重复提交保护", () => {
  const env = setupTimelineRuntime("timeline-log-failure");
  const service = env.getService();
  upgradeEnv(env, "log-failure-upgrade");
  const branch = forkFromOpening(env, "log-failure-fork");
  env.sink.failAll = true;
  const preview = service.previewTimelineCorrection(env.host, {
    branchId: branch.branchId,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "日志故障下更正",
    effectiveHour: 16,
  });
  assert.equal(preview.valid, true);
  const applied = service.applyTimelineCorrection(env.host, {
    operationId: "log-failure-apply",
    branchId: branch.branchId,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "日志故障下更正",
    effectiveHour: 16,
    previewDigest: preview.previewDigest,
  });
  assert.equal(applied.branchVersion, 2);
  const nodesBefore = service.listTimelineNodes(env.host, {}).nodes.length;
  const retried = service.applyTimelineCorrection(env.host, {
    operationId: "log-failure-apply",
    branchId: branch.branchId,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "日志故障下更正",
    effectiveHour: 16,
    previewDigest: preview.previewDigest,
  });
  assert.deepEqual(retried, applied);
  assert.equal(service.listTimelineNodes(env.host, {}).nodes.length, nodesBefore);
  assert.throws(
    () =>
      service.applyTimelineCorrection(env.host, {
        operationId: "log-failure-apply",
        branchId: branch.branchId,
        changes: [
          {
            target: { kind: "unit.morale", unitId: "red-1st-armor" },
            expectedValue: "low",
            newValue: "high",
          },
        ],
        reason: "不同请求复用操作号",
        effectiveHour: 16,
      }),
    { code: "OPERATION_CONFLICT" },
  );
  const restarted = env.restart();
  const host = restarted.authenticate(env.tokens.host!);
  const receiptBranch = restarted
    .listTimelineNodes(host, { branchId: branch.branchId })
    .branches.find((item) => item.branchId === branch.branchId)!;
  assert.equal(receiptBranch.revision, 2);
  assert.equal(
    restarted.getTimelineNode(host, { nodeId: applied.node.nodeId, includeState: true }).state
      ?.units["red-1st-armor"]?.morale,
    "low",
  );
  void readTimelineView;
});
