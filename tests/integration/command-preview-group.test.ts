import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer } from "../../src/mcp/http.js";
import { listenViewerServer } from "../../src/viewer/server.js";
import { RuntimeError } from "../../src/runtime/errors.js";
import { DecisionRuntimeService } from "../../src/runtime/service.js";
import { FIXTURE_SEATS as SEAT_IDS } from "../fixture-scenario.js";
import { hashFiles } from "../helpers.js";
import {
  RECON_RULES,
  TOKENS,
  allNoneReconReferee,
  seatToken,
  setupRuntime,
} from "../runtime-helpers.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

async function openOrdersWithSorties(
  prefix: string,
  availableSorties?: { red?: number; blue?: number },
) {
  const env = setupRuntime(prefix);
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, {
    operationId: `${prefix}-open`,
    reconRules: RECON_RULES,
    ...(availableSorties ? { availableSorties } : {}),
  });
  for (const seat of SEAT_IDS) {
    const dm = service.authenticate(env.tokens[seat]!);
    const recorded = service.actionRecord(dm, {
      operationId: `${prefix}-recon-${seat}`,
      stage: "recon",
      seat,
      candidate: { kind: "none" },
    });
    service.actionConfirm(dm, {
      operationId: `${prefix}-recon-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
    });
  }
  service.freezeRecon(host, { operationId: `${prefix}-freeze-recon` });
  service.publishRecon(host, {
    operationId: `${prefix}-publish-recon`,
    referee: allNoneReconReferee(0),
  });
  return { env, service, host };
}

let seq = 0;
function moveCandidate(to = { lon: 9.71, lat: 50.61 }) {
  seq += 1;
  return {
    id: `group-move-${seq}`,
    kind: "command",
    publicIntent: "redeploy",
    units: ["blue-11acr"],
    actions: [
      {
        actionId: `move-${seq}`,
        type: "move",
        targetUnitIds: ["blue-11acr"],
        parameters: {
          to,
          route: [{ lon: 9.64, lat: 50.56 }, to],
          baseSpeedKmPerHour: 40,
          terrain: "paved",
        },
      },
    ],
    text: "PRIVATE_GROUP_MOVE_TEXT",
  };
}

test("联合预演按范围选择成员/排除待澄清项，拒绝陈旧选择与越权范围，并接入只读 HTTP/MCP", async () => {
  const { env, service, host } = await openOrdersWithSorties("preview-group-scope");
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);
  service.grantDelegation(host, {
    operationId: "group-scope-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  });
  const ga = service.authenticate(TOKENS.ga);
  const blueMove = await service.submitCommandIntent(dmBlue, {
    operationId: "group-scope-blue-move",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate(),
  });
  const hqHold = await service.submitCommandIntent(dmHq, {
    operationId: "group-scope-hq-hold",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部出动制空任务",
    candidate: {
      id: "group-hq-hold",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "group-cap",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 2,
        },
      ],
    },
  });
  const redHold = await service.submitCommandIntent(dmRed, {
    operationId: "group-scope-red-hold",
    stage: "orders",
    seat: "red:fulda",
    originalText: "红方富尔达维持现状",
    candidate: { id: "group-red-hold", kind: "hold", units: [] },
  });
  const unclear = await service.submitCommandIntent(dmBlue, {
    operationId: "group-scope-unclear",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "蓝方富尔达待澄清命令",
    candidate: { id: "group-unclear", kind: "command", units: ["no-such-unit"], actions: [] },
  });
  assert.equal(unclear.status, "needs_clarification");
  const returned = await service.submitCommandIntent(dmBlue, {
    operationId: "group-scope-return-target",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "蓝方富尔达将被退回",
    candidate: { id: "group-returned", kind: "hold", units: [] },
  });
  service.returnCommandIntent(host, {
    operationId: "group-scope-return",
    intentId: returned.intentId,
    expectedVersion: 1,
  });

  const campaign = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "campaign",
  });
  assert.equal(campaign.mode, "unpublished_preview");
  assert.equal(campaign.label, "未发布预演");
  assert.equal(campaign.previewOnly, true);
  assert.equal(campaign.published, false);
  assert.equal(campaign.level, "joint");
  assert.equal(campaign.scope, "campaign");
  assert.equal(campaign.openingHour, 0);
  assert.equal(campaign.targetHour, 4);
  assert.equal(campaign.status, "pending_ruling");
  assert.deepEqual(
    campaign.members.map((item) => item.intentId),
    [blueMove.intentId, hqHold.intentId, redHold.intentId].sort((a, b) => {
      const seatA = a.includes("blue-fulda") ? "blue:fulda" : a.includes("blue-hq") ? "blue:hq" : "red:fulda";
      const seatB = b.includes("blue-fulda") ? "blue:fulda" : b.includes("blue-hq") ? "blue:hq" : "red:fulda";
      return seatA.localeCompare(seatB) || a.localeCompare(b);
    }),
  );
  assert.equal(campaign.members.every((item) => item.intentVersion === 1 && item.contentDigest.length > 0), true);
  assert.equal(
    campaign.excluded.some((item) => item.intentId === unclear.intentId && item.reason === "NEEDS_CLARIFICATION"),
    true,
  );
  assert.equal(
    campaign.excluded.some((item) => item.intentId === returned.intentId && item.reason === "RETURNED"),
    true,
  );
  assert.equal(campaign.missing.includes("refereeInput"), true);
  assert.equal(
    campaign.warnings.some((item) => item.code === "ADJUDICATION_INPUT_MISSING" && item.blocking),
    true,
  );
  assert.equal(typeof campaign.selectionDigest, "string");
  assert.equal(campaign.members.some((item) => item.intentId === unclear.intentId), false);
  assert.equal(campaign.diff.counts.unitPositions >= 1, true);
  assert.equal(campaign.counts.members, 3);
  assert.equal(campaign.counts.excluded, 2);
  assert.equal(campaign.counts.officialStateChanged, 0);
  assert.match(campaign.summary, /未发布联合预演/);

  const repeat = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "campaign",
  });
  assert.deepEqual(repeat, campaign);
  assert.equal(
    env.sink.records.some(
      (record) =>
        record.event === "runtime.command_preview_group" &&
        record.result === "duplicate" &&
        record.counts?.cached === 1,
    ),
    true,
  );
  assert.throws(
    () =>
      service.previewCommandGroup(host, {
        openingHour: 0,
        stage: "orders",
        scope: "campaign",
        selectionDigest: "stale-selection",
      }),
    (error: unknown) => assertCode(error, "STALE_PREVIEW_SELECTION"),
  );

  // 阵营/席位范围选择与权限：DM 仅本席，GA 仅委托席位，阵营/全局仅 GM/主推。
  const sideBlue = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "side",
    side: "blue",
  });
  assert.deepEqual(
    sideBlue.members.map((item) => item.intentId),
    [blueMove.intentId, hqHold.intentId].sort(
      (a, b) =>
        (a.includes("blue-fulda") ? "blue:fulda" : "blue:hq").localeCompare(
          b.includes("blue-fulda") ? "blue:fulda" : "blue:hq",
        ) || a.localeCompare(b),
    ),
  );
  const dmScope = service.previewCommandGroup(dmBlue, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.equal(dmScope.members.some((item) => item.intentId === blueMove.intentId), true);
  assert.equal(JSON.stringify(dmScope).includes(redHold.intentId), false);
  assert.equal(JSON.stringify(dmScope).includes("red-1st-armor"), false);
  assert.equal(JSON.stringify(dmScope).includes(redHold.intentId), false);
  assert.throws(
    () =>
      service.previewCommandGroup(dmBlue, {
        openingHour: 0,
        stage: "orders",
        scope: "campaign",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.throws(
    () =>
      service.previewCommandGroup(dmBlue, {
        openingHour: 0,
        stage: "orders",
        scope: "side",
        side: "red",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  const gaSeat = service.previewCommandGroup(ga, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.equal(JSON.stringify(gaSeat).includes(redHold.intentId), false);
  assert.throws(
    () =>
      service.previewCommandGroup(ga, {
        openingHour: 0,
        stage: "orders",
        scope: "seat",
        seat: "blue:hq",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.throws(
    () =>
      service.previewCommandGroup(host, {
        openingHour: 0,
        stage: "orders",
        scope: "seat",
        seat: "no-such-seat" as never,
      }),
    (error: unknown) => assertCode(error, "INVALID_RUNTIME_INPUT"),
  );

  // HTTP 只读 GET 与 MCP 共享工具：本机 loopback 可信任 GM，非本机必须显式认证。
  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
    runtime: service,
  });
  const publicServer = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    host: "0.0.0.0",
    port: 0,
    runtime: service,
  });
  let mcp: Awaited<ReturnType<typeof listenMcpHttpServer>> | undefined;
  const close: Array<() => Promise<void>> = [];
  try {
    const base = running.url.replace(/\/$/, "");
    const query = "openingHour=0&stage=orders&scope=seat&seat=blue:fulda";
    const hostSeat = service.previewCommandGroup(host, {
      openingHour: 0,
      stage: "orders",
      scope: "seat",
      seat: "blue:fulda",
    });
    const withToken = await fetch(`${base}/api/runtime/command-preview-group?${query}`, {
      headers: { Authorization: `Bearer ${TOKENS.host}` },
    });
    assert.equal(withToken.status, 200);
    const payload = (await withToken.json()) as { ok: boolean; result: Record<string, unknown> };
    assert.equal(payload.ok, true);
    assert.equal(payload.result.selectionDigest, hostSeat.selectionDigest);
    const localGm = await fetch(`${base}/api/runtime/command-preview-group?${query}`);
    assert.equal(localGm.status, 200);
    const publicBase = `http://127.0.0.1:${publicServer.port}`;
    const anonymous = await fetch(`${publicBase}/api/runtime/command-preview-group?${query}`);
    assert.equal(anonymous.status, 401);
    const explicit = await fetch(`${publicBase}/api/runtime/command-preview-group?${query}`, {
      headers: { Authorization: `Bearer ${TOKENS.host}` },
    });
    assert.equal(explicit.status, 200);

    mcp = await listenMcpHttpServer({ service, port: 0 });
    const client = new Client({ name: "group-preview-mcp", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${TOKENS.host}` } },
    });
    await client.connect(transport);
    close.push(async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    });
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.equal(names.includes("command_preview_group"), true);
    const mcpResult = (await client.callTool({
      name: "command_preview_group",
      arguments: { openingHour: 0, stage: "orders", scope: "seat", seat: "blue:fulda" },
    })) as { content: Array<{ text?: string }> };
    const parsed = JSON.parse(mcpResult.content[0]?.text ?? "{}") as Record<string, unknown>;
    assert.equal(parsed.selectionDigest, hostSeat.selectionDigest);
  } finally {
    for (const fn of close) await fn();
    if (mcp) {
      mcp.server.closeAllConnections?.();
      await mcp.close();
    }
    await publicServer.close();
    await running.close();
  }
  void seatToken;
  void dmRed;
});

test("联合预演在隔离副本上报告地面重复命令、航空共享份额/架次超限与缺裁判输入", async () => {
  const { env, service, host } = await openOrdersWithSorties("preview-group-conflicts", {
    blue: 8,
  });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const first = await service.submitCommandIntent(dmBlue, {
    operationId: "group-conflict-move-1",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate({ lon: 9.71, lat: 50.61 }),
  });
  const second = await service.submitCommandIntent(dmBlue, {
    operationId: "group-conflict-move-2",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向东南机动",
    candidate: moveCandidate({ lon: 9.72, lat: 50.53 }),
  });
  const duplicates = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  const unitConflict = duplicates.conflicts.find((item) => item.code === "UNIT_REUSED");
  assert.ok(unitConflict);
  assert.equal(unitConflict.unitId, "blue-11acr");
  assert.deepEqual(
    [...unitConflict.intentIds].sort(),
    [first.intentId, second.intentId].sort(),
  );
  assert.equal(unitConflict.members.length >= 2, true);
  assert.equal(unitConflict.members.some((item) => item.intentId === first.intentId), true);
  assert.equal(unitConflict.members.some((item) => item.intentId === second.intentId), true);
  assert.equal(unitConflict.members.every((item) => item.seat === "blue:fulda"), true);
  assert.equal(duplicates.unitPositions.filter((item) => item.unitId === "blue-11acr").length, 2);
  assert.equal(duplicates.unitPositions.every((item) => !item.moved), true);
  assert.equal(
    duplicates.unitPositions.every((item) => item.missing?.includes("UNIT_REUSED")),
    true,
  );
  assert.equal(duplicates.counts.members, 2);
  assert.equal(duplicates.counts.conflicts >= 1, true);
  assert.equal(duplicates.status, "pending_ruling");

  // 共享架次超限与重复份额：总部命令按优先级进入预算核算，冲突定位到两条原令。
  const cap = await service.submitCommandIntent(dmHq, {
    operationId: "group-sortie-cap",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部六架次制空",
    candidate: {
      id: "group-sortie-cap",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "group-sortie-cap-share",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 6,
        },
      ],
    },
  });
  const cas = await service.submitCommandIntent(dmHq, {
    operationId: "group-sortie-cas",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部四架次近距支援",
    candidate: {
      id: "group-sortie-cas",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "group-sortie-cas-share",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "close-support",
          sorties: 4,
        },
      ],
    },
  });
  const reusedCap = await service.submitCommandIntent(dmHq, {
    operationId: "group-sortie-reused-cap",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部重复份额",
    candidate: {
      id: "group-sortie-reused",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "group-sortie-cap-share",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 2,
        },
      ],
    },
  });
  const airGroup = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "campaign",
  });
  const overBudget = airGroup.conflicts.find(
    (item) => item.code === "SORTIE_CAPACITY_EXCEEDED",
  );
  assert.ok(overBudget);
  assert.equal(overBudget.resource, "blue:sorties");
  assert.equal(overBudget.available, 8);
  assert.equal(overBudget.required, 12);
  assert.equal(overBudget.intentIds.includes(cap.intentId), true);
  assert.equal(overBudget.intentIds.includes(cas.intentId), true);
  assert.equal(overBudget.intentIds.includes(reusedCap.intentId), true);
  assert.equal(overBudget.members.every((item) => item.seat === "blue:hq"), true);
  const reusedShare = airGroup.conflicts.find((item) => item.code === "SHARE_REUSED");
  assert.ok(reusedShare);
  assert.equal(reusedShare.shareId, "group-sortie-cap-share");
  assert.equal(reusedShare.intentIds.includes(cap.intentId), true);
  assert.equal(reusedShare.intentIds.includes(reusedCap.intentId), true);
  assert.equal(airGroup.airTasks.length, 3);
  assert.equal(
    airGroup.airTasks.every(
      (item) => item.intentId !== undefined && item.intentVersion === 1,
    ),
    true,
  );

  // 空裁判输入只报告缺项，不模拟主推批准，也不写正式 trial/签署。
  assert.equal(airGroup.missing.includes("refereeInput"), true);
  assert.equal(airGroup.missing.includes("air.adjudication"), true);
  assert.equal(airGroup.missing.includes("ground.movements"), true);
  assert.equal(airGroup.status, "pending_ruling");
  const round = service.store.readRound(0)!;
  assert.equal(round.trials.length, 0);
  assert.equal(round.signed, undefined);
  assert.equal(round.published, undefined);

  // 完整裁判输入允许内存试算但不得生成正式 trial、收据、签署或文件变化。
  const completeEnv = await openOrdersWithSorties("preview-group-complete");
  const completeBlue = completeEnv.service.authenticate(completeEnv.env.tokens["blue:fulda"]!);
  await completeEnv.service.submitCommandIntent(completeBlue, {
    operationId: "group-complete-move",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate({ lon: 9.71, lat: 50.61 }),
  });
  const beforeComplete = hashFiles(completeEnv.env.saveDir);
  const completeRoundBefore = completeEnv.service.store.readRound(0)!;
  const refereeInput = structuredClone(completeEnv.env.scenario.rounds[0]!.referee);
  refereeInput.ground.movements = [];
  refereeInput.ground.engagements = [];
  refereeInput.strikes = [];
  refereeInput.air.shares = [];
  const complete = completeEnv.service.previewCommandGroup(completeEnv.host, {
    openingHour: 0,
    stage: "orders",
    scope: "campaign",
    refereeInput,
  });
  assert.equal(complete.missing.includes("refereeInput"), false);
  assert.equal(complete.missing.includes("air.adjudication"), false);
  assert.equal(
    complete.warnings.some((item) => item.code === "ADJUDICATION_INPUT_MISSING"),
    false,
  );
  assert.deepEqual(hashFiles(completeEnv.env.saveDir), beforeComplete);
  const completeRoundAfter = completeEnv.service.store.readRound(0)!;
  assert.equal(completeRoundAfter.trials.length, completeRoundBefore.trials.length);
  assert.equal(completeRoundAfter.signed, undefined);
  assert.equal(completeRoundAfter.published, undefined);
});

test("基线/规则/成员变化、撤权、跨视角与重启不复用错误缓存，历史缺少依据拒绝", async () => {
  const { env, service, host } = await openOrdersWithSorties("preview-group-cache");
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const granted = service.grantDelegation(host, {
    operationId: "group-cache-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  }).delegation;
  const ga = service.authenticate(TOKENS.ga);
  const created = await service.submitCommandIntent(dmBlue, {
    operationId: "group-cache-move",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "PRIVATE_GROUP_CACHE_ORIGINAL 第11装甲骑兵团向西南机动",
    candidate: moveCandidate({ lon: 9.8, lat: 50.58 }),
  });
  const before = hashFiles(env.saveDir);
  const hostResult = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  const dmResult = service.previewCommandGroup(dmBlue, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.notEqual(hostResult.perspective, dmResult.perspective);
  assert.equal(hostResult.contactAreas.length > 0, true);
  assert.equal(dmResult.contactAreas.length, 0);
  assert.equal(JSON.stringify(dmResult).includes("red-1st-armor"), false);
  assert.equal(JSON.stringify(dmResult).includes("red-2nd-mech"), false);
  const dmAgain = service.previewCommandGroup(ga, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.deepEqual(dmAgain, dmResult);
  const hostAgain = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.deepEqual(hostAgain, hostResult);
  assert.deepEqual(hashFiles(env.saveDir), before);
  assert.equal(service.store.readRound(0)!.trials.length, 0);
  assert.equal(service.store.readRound(0)!.signed, undefined);
  assert.equal(service.store.readRound(0)!.published, undefined);
  const logs = JSON.stringify(env.sink.records);
  for (const secret of [
    "PRIVATE_GROUP_CACHE_ORIGINAL",
    "PRIVATE_GROUP_MOVE_TEXT",
    TOKENS.host,
    TOKENS.ga,
    env.tokens["blue:fulda"]!,
  ]) {
    assert.equal(logs.includes(secret), false, `日志泄露 ${secret}`);
  }
  const previewLog = env.sink.records.find(
    (record) =>
      record.event === "runtime.command_preview_group" &&
      record.result === "ok" &&
      record.phase === "preview",
  );
  assert.ok(previewLog);
  assert.equal(previewLog.counts?.officialStateChanged, 0);
  assert.equal(typeof previewLog.durationMs, "number");

  // 撤权后即使缓存命中仍先重新鉴权。
  service.revokeDelegation(host, {
    operationId: "group-cache-revoke",
    delegationId: granted.delegationId,
  });
  const afterRevoke = hashFiles(env.saveDir);
  assert.throws(
    () =>
      service.previewCommandGroup(ga, {
        openingHour: 0,
        stage: "orders",
        scope: "seat",
        seat: "blue:fulda",
      }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
  assert.deepEqual(hashFiles(env.saveDir), afterRevoke);

  // 规则摘要变化改变缓存键与结果。
  const openingPath = join(env.saveDir, "opening.json");
  const snapshot = JSON.parse(readFileSync(openingPath, "utf8")) as {
    state: { r1?: Record<string, unknown> };
  };
  snapshot.state.r1 = { ...(snapshot.state.r1 ?? {}), schemaVersion: 1, rulesVersion: "R1", rulesDigest: "changed-rules-digest" };
  writeFileSync(openingPath, JSON.stringify(snapshot));
  const ruled = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.equal(ruled.rulesDigest, "changed-rules-digest");
  assert.notEqual(ruled.previewId, hostResult.previewId);

  // 成员版本变化改变 selectionDigest，旧选择摘要被拒绝。
  const existing = service.getCommandIntent(host, { intentId: created.intentId });
  const existingCandidate = structuredClone(existing.candidate!) as Record<string, unknown>;
  const existingActions = existingCandidate.actions as Array<Record<string, unknown>>;
  const nextTarget = { lon: 9.7, lat: 50.61 };
  existingActions[0]!.parameters = {
    to: nextTarget,
    route: [{ lon: 9.64, lat: 50.56 }, nextTarget],
    baseSpeedKmPerHour: 40,
    terrain: "paved",
  };
  const updated = await service.updateCommandIntent(dmBlue, {
    operationId: "group-cache-update",
    intentId: created.intentId,
    expectedVersion: 1,
    originalText: "PRIVATE_GROUP_CACHE_V2 第11装甲骑兵团向西南机动",
    candidate: existingCandidate,
  });
  assert.equal(updated.version, 2);
  const afterMember = service.previewCommandGroup(host, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.equal(afterMember.members[0]?.intentVersion, 2);
  assert.notEqual(afterMember.selectionDigest, ruled.selectionDigest);
  assert.throws(
    () =>
      service.previewCommandGroup(host, {
        openingHour: 0,
        stage: "orders",
        scope: "seat",
        seat: "blue:fulda",
        selectionDigest: ruled.selectionDigest,
      }),
    (error: unknown) => assertCode(error, "STALE_PREVIEW_SELECTION"),
  );

  // 重启后使用相同依据重算一致结果，不依赖旧缓存。
  const restarted = new DecisionRuntimeService({
    saveDir: env.saveDir,
    logger: env.logger,
    now: env.now,
  });
  const restartedHost = restarted.authenticate(TOKENS.host);
  const restartedResult = restarted.previewCommandGroup(restartedHost, {
    openingHour: 0,
    stage: "orders",
    scope: "seat",
    seat: "blue:fulda",
  });
  assert.deepEqual(restartedResult, afterMember);

  // 历史回合缺少可验证期初节点时拒绝实时重算，不套用当前盘面。
  const round = restarted.store.readRound(0)!;
  const historical = structuredClone(round);
  historical.openingHour = 4;
  historical.targetHour = 8;
  historical.phase = "orders_intake";
  restarted.store.writeRound(historical);
  const beforeHistory = hashFiles(env.saveDir);
  assert.throws(
    () =>
      restarted.previewCommandGroup(restartedHost, {
        openingHour: 4,
        stage: "orders",
        scope: "campaign",
      }),
    (error: unknown) => assertCode(error, "PREVIEW_BASELINE_UNAVAILABLE"),
  );
  assert.deepEqual(hashFiles(env.saveDir), beforeHistory);
});
