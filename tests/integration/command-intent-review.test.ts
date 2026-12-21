import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { listenViewerServer } from "../../src/viewer/server.js";
import { RuntimeError } from "../../src/runtime/errors.js";
import { hashFiles } from "../helpers.js";
import { RECON_RULES, TOKENS, openOrdersStage, seatToken, setupRuntime } from "../runtime-helpers.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

test("本机 GM viewer 无需浏览器令牌即可审阅；公开绑定仍要求授权", async () => {
  const env = setupRuntime("command-intent-review");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "review-delegate-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const blueIntent = await service.submitCommandIntent(dmBlue, {
    operationId: "review-blue-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "PRIVATE_BLUE_ORIGINAL 第11装甲骑兵团向西南机动",
    candidate: {
      id: "review-blue-candidate",
      kind: "command",
      publicIntent: "redeploy",
      units: ["blue-11acr"],
      actions: [
        {
          actionId: "move-blue",
          type: "move",
          targetUnitIds: ["blue-11acr"],
          parameters: {
            to: { lon: 9.71, lat: 50.61 },
            route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.71, lat: 50.61 }],
            baseSpeedKmPerHour: 40,
            terrain: "paved",
          },
        },
      ],
    },
  });
  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
    runtime: service,
  });
  try {
    const initialHash = hashFiles(env.saveDir);
    const base = running.url.replace(/\/$/, "");
    const get = (path: string, token?: string) =>
      fetch(`${base}${path}`, {
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      });
    const post = (method: string, input: unknown, token: string) =>
      fetch(`${base}/api/runtime/call`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ method, input }),
      });

    // 本机 GM viewer 的服务端身份可读取命令审阅；公开地图投影仍不含命令内容。
    const projectionText = await (await get("/api/projection")).text();
    for (const secret of [
      "PRIVATE_BLUE_ORIGINAL",
      "review-blue-candidate",
      "未发布预演",
      "commandInterpretations",
    ]) {
      assert.equal(projectionText.includes(secret), false);
    }
    const unauth = await get("/api/runtime/commands");
    assert.equal(unauth.status, 200);
    const localReview = await unauth.text();
    assert.equal(localReview.includes("PRIVATE_BLUE_ORIGINAL"), true);

    const publicBinding = await listenViewerServer({
      saveDir: env.saveDir,
      terrainDir,
      scenarioDir,
      host: "0.0.0.0",
      port: 0,
      runtime: service,
    });
    try {
      const remoteBase = `http://127.0.0.1:${publicBinding.port}`;
      const remoteUnauth = await fetch(`${remoteBase}/api/runtime/commands`);
      assert.equal(remoteUnauth.status, 401);
      assert.equal((await remoteUnauth.text()).includes("PRIVATE_BLUE_ORIGINAL"), false);
    } finally {
      await publicBinding.close();
    }

    // 主推/GM 授权接口同样可读全量审阅、版本、未决问题、确认状态与预览。
    const hostResponse = await get("/api/runtime/commands", TOKENS.host);
    assert.equal(hostResponse.status, 200);
    const hostBody = (await hostResponse.json()) as {
      ok: boolean;
      result: {
        round: { openingHour: number; phase: string };
        intents: Array<Record<string, unknown>>;
        trials: unknown[];
        counts: Record<string, number>;
      };
    };
    assert.equal(hostBody.ok, true);
    assert.equal(hostBody.result.round.openingHour, 0);
    assert.equal(hostBody.result.intents.length, 1);
    const view = hostBody.result.intents[0]!;
    assert.equal(view.originalText, "PRIVATE_BLUE_ORIGINAL 第11装甲骑兵团向西南机动");
    assert.equal((view.currentCandidate as Record<string, unknown>).units instanceof Array, true);
    assert.deepEqual(view.openQuestions, []);
    assert.equal(view.source, "dm");
    assert.equal(view.status, "awaiting_confirmation");
    assert.equal(Array.isArray(view.versions), true);
    const preview = view.preview as Record<string, unknown>;
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.published, false);
    assert.equal(preview.label, "未发布预演");
    assert.equal((preview.unitPositions as unknown[]).length, 1);
    assert.equal(Array.isArray(hostBody.result.trials), true);
    assert.ok(hostBody.result.counts.intents >= 1);
    const gmResponse = await get("/api/runtime/commands", TOKENS.gm);
    assert.equal(gmResponse.status, 200);
    assert.equal(
      ((await gmResponse.json()) as { result: { intents: unknown[] } }).result.intents.length,
      1,
    );

    // HTTP 提交/更新/确认映射；GA 在授权席位可读、不能确认也不能越权读敌席。
    const submittedRed = await post(
      "command_intent_submit",
      {
        operationId: "http-red-submit",
        openingHour: 0,
        stage: "orders",
        seat: "red:fulda",
        originalText: "PRIVATE_RED_ORIGINAL 红方维持待命",
        candidate: { kind: "hold", units: [] },
      },
      TOKENS.host,
    );
    assert.equal(submittedRed.status, 200);
    const redPayload = (await submittedRed.json()) as {
      result: { intentId: string; version: number };
    };
    assert.equal(redPayload.result.version, 1);
    const updatedRed = await post(
      "command_intent_update",
      {
        operationId: "http-red-update",
        openingHour: 0,
        intentId: redPayload.result.intentId,
        expectedVersion: 1,
        originalText: "PRIVATE_RED_UPDATED 红方明确维持待命",
        candidate: { kind: "hold", units: [] },
      },
      TOKENS.host,
    );
    assert.equal(updatedRed.status, 200);
    const confirmRed = await post(
      "command_intent_confirm",
      {
        operationId: "http-red-confirm",
        openingHour: 0,
        intentId: redPayload.result.intentId,
        expectedVersion: 2,
      },
      seatToken("red:fulda"),
    );
    assert.equal(confirmRed.status, 200);
    const beforeReadOnly = hashFiles(env.saveDir);
    assert.equal(beforeReadOnly["current.json"], initialHash["current.json"]);
    assert.equal(beforeReadOnly["opening.json"], initialHash["opening.json"]);

    const gaResponse = await get("/api/runtime/commands", TOKENS.ga);
    const gaText = await gaResponse.text();
    assert.equal(gaText.includes("PRIVATE_BLUE_ORIGINAL"), true);
    assert.equal(gaText.includes("PRIVATE_RED_UPDATED"), false);
    const gaDenied = await get("/api/runtime/commands?seat=red:fulda", TOKENS.ga);
    assert.equal(gaDenied.status, 403);
    assert.equal((await gaDenied.json()).errorCode, "PERMISSION_DENIED");
    const gaConfirm = await post(
      "command_intent_confirm",
      {
        operationId: "http-ga-confirm",
        intentId: blueIntent.intentId,
        expectedVersion: 1,
      },
      TOKENS.ga,
    );
    assert.equal(gaConfirm.status, 403);
    assert.equal((await gaConfirm.json()).errorCode, "GA_CANNOT_CONFIRM");

    const blueReview = (await (await get("/api/runtime/commands", env.tokens["blue:fulda"]!)).json()) as {
      result: { intents: Array<{ seat: string }> };
    };
    assert.deepEqual(
      blueReview.result.intents.map((item) => item.seat),
      ["blue:fulda"],
    );
    const redReview = (await (await get("/api/runtime/commands", env.tokens["red:fulda"]!)).json()) as {
      result: { intents: Array<{ seat: string; status: string; confirmation?: unknown }> };
    };
    assert.deepEqual(
      redReview.result.intents.map((item) => item.seat),
      ["red:fulda"],
    );
    assert.equal(redReview.result.intents[0]?.status, "confirmed");
    assert.ok(redReview.result.intents[0]?.confirmation);
    const redCross = await get(
      `/api/runtime/command?intentId=${encodeURIComponent(blueIntent.intentId)}`,
      env.tokens["red:fulda"]!,
    );
    assert.equal(redCross.status, 403);
    const redCrossText = await redCross.text();
    assert.equal(redCrossText.includes("PRIVATE_BLUE_ORIGINAL"), false);
    const redReviewCross = await get("/api/runtime/commands?seat=blue:fulda", env.tokens["red:fulda"]!);
    assert.equal(redReviewCross.status, 403);

    // HTTP 预演查询与 POST 方法映射；GET 审阅/预演均不改变工作存档或正式状态。
    const previewResponse = await get(
      `/api/runtime/command-preview?intentId=${encodeURIComponent(blueIntent.intentId)}&intentVersion=1&rulesVersion=R1`,
      TOKENS.host,
    );
    assert.equal(previewResponse.status, 200);
    const previewBody = (await previewResponse.json()) as {
      ok: boolean;
      result: { previewOnly: boolean; published: boolean; status: string };
    };
    assert.equal(previewBody.result.previewOnly, true);
    assert.equal(previewBody.result.published, false);
    assert.equal(previewBody.result.status, "ready");
    const previewViaCall = await post(
      "command_preview",
      { intentId: blueIntent.intentId, intentVersion: 1 },
      TOKENS.host,
    );
    assert.equal(previewViaCall.status, 200);
    const reviewViaCall = await post(
      "command_intent_review",
      { openingHour: 0, seat: "blue:fulda", includePreview: false },
      TOKENS.host,
    );
    assert.equal(reviewViaCall.status, 200);
    const viaCallBody = (await reviewViaCall.json()) as {
      result: { intents: Array<Record<string, unknown>> };
    };
    assert.equal(viaCallBody.result.intents.length, 1);
    assert.equal("preview" in viaCallBody.result.intents[0]!, false);
    const getOne = await get(
      `/api/runtime/command?intentId=${encodeURIComponent(blueIntent.intentId)}&version=1`,
      TOKENS.ga,
    );
    assert.equal(getOne.status, 200);
    assert.equal(((await getOne.json()) as { result: { originalText: string } }).result.originalText, "PRIVATE_BLUE_ORIGINAL 第11装甲骑兵团向西南机动");

    assert.deepEqual(hashFiles(env.saveDir), beforeReadOnly);
  } finally {
    await running.close();
  }
});

test("服务层命令审阅与预演权限拒绝返回稳定错误码，未知意图与版本有明确错误", () => {
  const env = setupRuntime("command-intent-review-errors");
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "review-errors-open", reconRules: RECON_RULES });
  assert.throws(
    () => service.getCommandIntent(host, { intentId: "missing" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNKNOWN_INTENT",
  );
  assert.throws(
    () => service.previewCommand(host, { intentId: "missing" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNKNOWN_INTENT",
  );
  assert.throws(
    () => service.getCommandIntent(host, { intentId: "missing" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNKNOWN_INTENT",
  );
});
