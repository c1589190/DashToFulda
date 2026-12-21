import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { CommandPreviewCache } from "../src/runtime/command-preview-cache.js";
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { hashFiles } from "./helpers.js";
import {
  RECON_RULES,
  TOKENS,
  openOrdersStage,
  setupRuntime,
} from "./runtime-helpers.js";

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

function moveCandidate(unitId: string, to: { lon: number; lat: number }, type = "move") {
  return {
    id: `preview-${type}-${unitId}`,
    kind: "command",
    publicIntent: "redeploy",
    units: [unitId],
    actions: [
      {
        actionId: "move-1",
        type,
        targetUnitIds: [unitId],
        parameters: {
          to,
          route: [{ lon: 9.64, lat: 50.56 }, to],
          baseSpeedKmPerHour: 40,
          terrain: "paved",
        },
      },
    ],
    text: "预演测试命令",
  };
}

test("只读预演投影单位前后位置、航空任务、接触区域与差异，不写正式状态", async () => {
  const env = setupRuntime("command-preview-readonly");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const ground = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-ground-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动到新位置",
    candidate: moveCandidate("blue-11acr", { lon: 9.71, lat: 50.61 }),
  });
  assert.equal(ground.status, "awaiting_confirmation");
  const air = await service.submitCommandIntent(dmHq, {
    operationId: "preview-air-submit",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部出动四架次制空任务",
    candidate: {
      id: "preview-blue-air",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "p-blue-cap",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 4,
        },
      ],
    },
  });
  assert.equal(air.status, "awaiting_confirmation");
  const beforeHash = hashFiles(env.saveDir);
  const beforeHour = loadPublishedCampaign(env.saveDir, { log: false }).state.hour;

  // 受限 DM 视角看不到未识别敌军，不产生接触区或相关警告。
  const restricted = service.previewCommand(dmBlue, {
    intentId: ground.intentId,
    intentVersion: 1,
  });
  assert.equal(restricted.status, "ready");
  assert.equal(restricted.unitPositions.length, 1);
  assert.equal(restricted.unitPositions[0]!.moved, true);
  assert.equal(restricted.contactAreas.length, 0);
  assert.equal(
    restricted.warnings.some((item) => item.code === "POSSIBLE_CONTACT"),
    false,
  );
  assert.equal(restricted.counts.officialStateChanged, 0);

  // 主推完整视角投影前后位置、接触区域与差异。
  const preview = service.previewCommand(host, {
    intentId: ground.intentId,
    intentVersion: 1,
  });
  assert.equal(preview.mode, "unpublished_preview");
  assert.equal(preview.label, "未发布预演");
  assert.equal(preview.previewOnly, true);
  assert.equal(preview.published, false);
  assert.equal(preview.status, "ready");
  assert.equal(preview.intentId, ground.intentId);
  assert.equal(preview.intentVersion, 1);
  assert.equal(preview.contentDigest, ground.contentDigest);
  assert.equal(preview.rulesVersion, "R1");
  assert.equal(typeof preview.baselineDigest, "string");
  assert.notEqual(preview.baselineDigest, restricted.baselineDigest);
  assert.equal(preview.unitPositions.length, 1);
  const moved = preview.unitPositions[0]!;
  assert.equal(moved.unitId, "blue-11acr");
  assert.equal(moved.moved, true);
  assert.equal(moved.status, "projected");
  assert.notDeepEqual(moved.before, moved.after);
  assert.ok(moved.distanceKm > 1);
  assert.ok(moved.route.length >= 2);
  assert.ok(preview.contactAreas.length > 0);
  assert.equal(preview.contactAreas[0]!.atHour, 4);
  assert.ok(preview.warnings.some((item) => item.code === "POSSIBLE_CONTACT"));
  assert.equal(preview.diff.changed, true);
  assert.equal(preview.diff.counts.unitMoves, 1);
  assert.equal(preview.diff.counts.contactAreas, preview.contactAreas.length);
  assert.equal(preview.counts.officialStateChanged, 0);
  assert.match(preview.summary, /未发布预演/);

  const airPreview = service.previewCommand(dmHq, { intentId: air.intentId });
  assert.equal(airPreview.status, "ready");
  assert.equal(airPreview.airTasks.length, 1);
  assert.equal(airPreview.airTasks[0]!.shareId, "p-blue-cap");
  assert.equal(airPreview.airTasks[0]!.baseLocation?.lon !== undefined, true);

  // 重复查询命中缓存，结果一致；重启后按同一绑定重算结果一致。
  const cached = service.previewCommand(host, {
    intentId: ground.intentId,
    intentVersion: 1,
  });
  assert.deepEqual(cached, preview);
  const duplicateLog = env.sink.records.find(
    (record) => record.event === "runtime.command_preview" && record.result === "duplicate",
  );
  assert.ok(duplicateLog);
  assert.equal(duplicateLog.counts?.cached, 1);
  const restarted = new DecisionRuntimeService({
    saveDir: env.saveDir,
    logger: env.logger,
    now: env.now,
  });
  const afterRestart = restarted.previewCommand(restarted.authenticate(TOKENS.host), {
    intentId: ground.intentId,
    intentVersion: 1,
  });
  assert.deepEqual(afterRestart, preview);
  assert.deepEqual(hashFiles(env.saveDir), beforeHash);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, beforeHour);
  assert.equal(service.store.readRound(0)!.trials.length, 0);
});

test("复杂行动、未结构化终点与侦察预演标记待裁判，缓存有界且失败不污染正式状态", async () => {
  const env = setupRuntime("command-preview-pending");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const pendingTarget = await service.submitCommandIntent(dmBlue, {
    operationId: "pending-target-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团保持待命并准备防御",
    candidate: {
      id: "pending-target",
      kind: "command",
      publicIntent: "delay",
      units: ["blue-11acr"],
      text: "组织防御",
    },
  });
  const pending = service.previewCommand(dmBlue, { intentId: pendingTarget.intentId });
  assert.equal(pending.status, "pending_ruling");
  assert.ok(pending.warnings.some((item) => item.code === "MOVE_TARGET_UNRESOLVED" && item.blocking));
  assert.equal(pending.unitPositions[0]?.status, "pending_ruling");
  assert.equal(pending.unitPositions[0]?.moved, false);

  const complex = await service.submitCommandIntent(dmBlue, {
    operationId: "complex-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向敌军发起攻击",
    candidate: moveCandidate("blue-11acr", { lon: 9.8, lat: 50.58 }, "attack"),
  });
  const complexPreview = service.previewCommand(dmBlue, { intentId: complex.intentId });
  assert.equal(complexPreview.status, "pending_ruling");
  assert.ok(
    complexPreview.warnings.some(
      (item) => item.code === "COMPLEX_ACTION_PENDING_RULING" && item.blocking,
    ),
  );

  // 侦察阶段：不侦察可直接预演，主动侦察需 GM 裁定。
  const reconEnv = setupRuntime("command-preview-recon");
  const reconService = reconEnv.getService();
  const reconHost = reconService.authenticate(TOKENS.host);
  reconService.openRound(reconHost, {
    operationId: "recon-preview-open",
    reconRules: RECON_RULES,
  });
  const reconDm = reconService.authenticate(reconEnv.tokens["blue:fulda"]!);
  const none = await reconService.submitCommandIntent(reconDm, {
    operationId: "recon-preview-none",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "不侦察",
    candidate: { kind: "none" },
  });
  const nonePreview = reconService.previewCommand(reconHost, { intentId: none.intentId });
  assert.equal(nonePreview.status, "ready");
  const recon = await reconService.submitCommandIntent(reconDm, {
    operationId: "recon-preview-active",
    stage: "recon",
    seat: "blue:fulda",
    originalText: "派第11装甲骑兵团侦察富尔达东侧",
    candidate: {
      id: "recon-preview-active",
      kind: "recon",
      purpose: "观察富尔达东侧",
      area: { kind: "point", point: { lon: 9.99, lat: 50.52 } },
      method: "ground-recon",
      force: { unitIds: ["blue-11acr"] },
      constraints: { startHour: 0, endHour: 1, returnRequired: false },
      feedbackScope: ["blue:fulda"],
    },
  });
  assert.equal(recon.status, "awaiting_confirmation");
  const reconPreview = reconService.previewCommand(reconHost, { intentId: recon.intentId });
  assert.equal(reconPreview.status, "pending_ruling");
  assert.ok(reconPreview.warnings.some((item) => item.code === "RECON_PENDING_RULING"));
  assert.equal(reconPreview.unitPositions[0]?.status, "pending_ruling");

  // 有界缓存：超过上限清理最旧条目。
  const cache = new CommandPreviewCache(2);
  const sample = (id: string) => ({ ...complexPreview, previewId: id });
  cache.set("a", sample("a"));
  cache.set("b", sample("b"));
  assert.ok(cache.get("a"));
  cache.set("c", sample("c"));
  assert.ok(cache.get("a"));
  assert.equal(cache.get("b"), undefined);
  assert.ok(cache.get("c"));
  assert.equal(cache.size, 2);
});
