import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { haversineKm } from "../src/intelligence/contact.js";
import { runMovementPlan } from "../src/simulation/r1-movement.js";
import { R1_RULES_DEFAULTS } from "../src/simulation/r1-rules.js";
import { previewMovementAction } from "../src/runtime/command-preview-movement.js";
import type { MovementInput } from "../src/simulation/types.js";
import { RECON_RULES, TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

let candidateSequence = 0;

function moveCandidate(
  unitId: string,
  to: { lon: number; lat: number },
  parameters: Record<string, unknown> = {},
) {
  candidateSequence += 1;
  return {
    id: `preview-rule-${unitId}-${candidateSequence}`,
    kind: "command",
    publicIntent: "redeploy",
    units: [unitId],
    actions: [
      {
        actionId: "move-1",
        type: "move",
        targetUnitIds: [unitId],
        parameters: { to, ...parameters },
      },
    ],
    text: "规则预演测试",
  };
}

test("单条预演增加目标/轨迹/余程/缺项与层级，旧字段兼容且无参数降级为目标意图", async () => {
  const env = setupRuntime("preview-rule-fields");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const host = service.authenticate(TOKENS.host);
  const oldStyle = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-old-style",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate("blue-11acr", { lon: 9.71, lat: 50.61 }),
  });
  const preview = service.previewCommand(host, { intentId: oldStyle.intentId });
  assert.equal(preview.mode, "unpublished_preview");
  assert.equal(preview.label, "未发布预演");
  assert.equal(preview.previewOnly, true);
  assert.equal(preview.published, false);
  assert.equal(preview.status, "pending_ruling");
  assert.equal(preview.level, "intent");
  assert.equal(preview.unitPositions.length, 1);
  const unit = preview.unitPositions[0]!;
  assert.deepEqual(unit.before, { lon: 9.64, lat: 50.56 });
  assert.deepEqual(unit.after, unit.before);
  assert.equal(unit.moved, false);
  assert.deepEqual(unit.route, [unit.before]);
  assert.equal(unit.status, "pending_ruling");
  assert.equal(unit.level, "intent");
  assert.deepEqual(unit.target, { lon: 9.71, lat: 50.61 });
  assert.equal(unit.remainingKm, null);
  assert.equal(unit.actionId, "move-1");
  assert.equal(unit.missing?.includes("MOVE_ROUTE_MISSING"), true);
  assert.equal(preview.missing?.includes("MOVE_ROUTE_MISSING"), true);
  assert.equal(
    preview.warnings.some((item) => item.code === "MOVE_ROUTE_MISSING" && item.blocking),
    true,
  );
  assert.deepEqual(preview.diff.unitPositionChanges, preview.unitPositions);
  assert.equal(preview.diff.counts.unitMoves, 0);
  assert.equal(preview.counts.officialStateChanged, 0);

  // 有路线但缺速度条件：保留目标与路线，仍不直接落点。
  const noSpeed = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-no-speed",
    stage: "orders",
    seat: "blue:fulda",
    candidate: moveCandidate("blue-11acr", { lon: 9.71, lat: 50.61 }, {
      route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.71, lat: 50.61 }],
      terrain: "paved",
    }),
  });
  const noSpeedPreview = service.previewCommand(dmBlue, { intentId: noSpeed.intentId });
  assert.equal(noSpeedPreview.status, "pending_ruling");
  assert.equal(noSpeedPreview.unitPositions[0]?.moved, false);
  assert.equal(noSpeedPreview.unitPositions[0]?.target?.lon, 9.71);
  assert.equal(noSpeedPreview.unitPositions[0]?.plannedRoute?.length, 2);
  assert.equal(noSpeedPreview.unitPositions[0]?.missing?.includes("MOVE_SPEED_MISSING"), true);

  // 结构化直交（无原话）仍可预演；无移动参数按意图降级。
  const structured = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-structured",
    stage: "orders",
    seat: "blue:fulda",
    candidate: moveCandidate("blue-11acr", { lon: 9.71, lat: 50.61 }),
  });
  assert.equal(structured.originalText, null);
  assert.equal(service.previewCommand(dmBlue, { intentId: structured.intentId }).status, "pending_ruling");
});

test("机动适配复用 runMovementPlan：短途、557 公里超远、速度修正与正式计算一致", async () => {
  const env = setupRuntime("preview-rule-movement");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const host = service.authenticate(TOKENS.host);
  const fixtureState = structuredClone(env.scenario.openingState);
  const before = { ...fixtureState.units["blue-11acr"]!.location };

  // 短途可达：终点、轨迹、余程与直接调用正式机动一致。
  const target = { lon: 9.71, lat: 50.61 };
  const parameters = {
    route: [{ ...before }, { ...target }],
    baseSpeedKmPerHour: 40,
    terrain: "paved",
  };
  const short = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-short",
    stage: "orders",
    seat: "blue:fulda",
    candidate: moveCandidate("blue-11acr", target, parameters),
  });
  const shortPreview = service.previewCommand(host, { intentId: short.intentId });
  assert.equal(shortPreview.status, "ready");
  assert.equal(shortPreview.level, "projected");
  const shortUnit = shortPreview.unitPositions[0]!;
  assert.equal(shortUnit.status, "projected");
  assert.equal(shortUnit.level, "projected");
  assert.equal(shortUnit.moved, true);
  assert.deepEqual(shortUnit.after, target);
  assert.equal(shortUnit.remainingKm, 0);
  assert.deepEqual(shortUnit.target, target);
  assert.deepEqual(shortUnit.plannedRoute, [before, target]);
  const directState = structuredClone(fixtureState);
  const direct = runMovementPlan(
    {
      unitId: "blue-11acr",
      to: target,
      route: [before, target],
      baseSpeedKmPerHour: 40,
      terrain: "paved",
      startHour: 0,
      endHour: 4,
    } as MovementInput,
    "blue-11acr",
    "blue",
    { state: directState, window: { startHour: 0, endHour: 4 }, rules: R1_RULES_DEFAULTS },
  );
  assert.deepEqual(shortUnit.after, direct.movement.to);
  assert.deepEqual(shortUnit.route, direct.movement.actualRoute);

  // 四小时约 557 公里超远目标：本轮只能到达中途，目标保留，不报告抵达。
  const farTarget = { lon: 17.51, lat: 50.56 };
  const farDistance = haversineKm(before, farTarget);
  assert.ok(farDistance > 540 && farDistance < 575, `distance ${farDistance}`);
  const far = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-far",
    stage: "orders",
    seat: "blue:fulda",
    candidate: moveCandidate("blue-11acr", farTarget, {
      route: [{ ...before }, { ...farTarget }],
      baseSpeedKmPerHour: 40,
      terrain: "paved",
    }),
  });
  const farPreview = service.previewCommand(host, { intentId: far.intentId });
  assert.equal(farPreview.status, "ready");
  const farUnit = farPreview.unitPositions[0]!;
  assert.equal(farUnit.moved, true);
  assert.notDeepEqual(farUnit.after, farTarget);
  assert.equal((farUnit.remainingKm ?? 0) > 350, true);
  assert.deepEqual(farUnit.target, farTarget);
  assert.equal(farUnit.route.length >= 2, true);
  const farDirect = runMovementPlan(
    {
      unitId: "blue-11acr",
      to: farTarget,
      route: [before, farTarget],
      baseSpeedKmPerHour: 40,
      terrain: "paved",
      startHour: 0,
      endHour: 4,
    } as MovementInput,
    "blue-11acr",
    "blue",
    {
      state: structuredClone(fixtureState),
      window: { startHour: 0, endHour: 4 },
      rules: R1_RULES_DEFAULTS,
    },
  );
  assert.deepEqual(farUnit.after, farDirect.movement.to);
  assert.equal(farDirect.movement.status, "in-progress");

  // 速度修正：夜战/雨泥使原本可达的 100 公里目标无法在本轮抵达，且与正式计算一致。
  const longTarget = { lon: before.lon + 100 / 70.8, lat: before.lat };
  const modified = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-modified",
    stage: "orders",
    seat: "blue:fulda",
    candidate: moveCandidate("blue-11acr", longTarget, {
      route: [{ ...before }, { ...longTarget }],
      baseSpeedKmPerHour: 40,
      terrain: "paved",
      modifiers: { night: true, rain: true },
    }),
  });
  const modifiedPreview = service.previewCommand(host, { intentId: modified.intentId });
  const modifiedUnit = modifiedPreview.unitPositions[0]!;
  assert.equal(modifiedUnit.moved, true);
  assert.notDeepEqual(modifiedUnit.after, longTarget);
  assert.equal((modifiedUnit.remainingKm ?? 0) > 0, true);
  const modDirect = runMovementPlan(
    {
      unitId: "blue-11acr",
      to: longTarget,
      route: [before, longTarget],
      baseSpeedKmPerHour: 40,
      terrain: "paved",
      modifiers: { night: true, rain: true },
      startHour: 0,
      endHour: 4,
    } as MovementInput,
    "blue-11acr",
    "blue",
    {
      state: structuredClone(fixtureState),
      window: { startHour: 0, endHour: 4 },
      rules: R1_RULES_DEFAULTS,
    },
  );
  assert.deepEqual(modifiedUnit.after, modDirect.movement.to);

  // 跨轮延续：使用期初在途任务的剩余步骤继续计算，与正式续办一致。
  const state = structuredClone(fixtureState);
  const longRoute = [{ ...before }, { lon: before.lon + 150 / 70.8, lat: before.lat }];
  const first = runMovementPlan(
    {
      unitId: "blue-11acr",
      to: longRoute[1]!,
      route: longRoute,
      baseSpeedKmPerHour: 30,
      terrain: "dryDirt",
      startHour: 0,
      endHour: 4,
    } as MovementInput,
    "blue-11acr",
    "blue",
    { state, window: { startHour: 0, endHour: 4 }, rules: R1_RULES_DEFAULTS },
  );
  assert.equal(first.movement.status, "in-progress");
  assert.ok(first.ongoing);
  state.r1 = {
    ...(state.r1 ?? { schemaVersion: 1 }),
    schemaVersion: 1,
    ongoingTasks: [structuredClone(first.ongoing)],
  };
  const nextRound = { openingHour: 4, targetHour: 8, reconConfig: {} } as never;
  const continued = previewMovementAction({
    state,
    round: nextRound,
    action: {
      actionId: "continue-1",
      type: "move",
      targetUnitIds: ["blue-11acr"],
      parameters: { taskId: first.ongoing!.taskId },
    } as never,
    unit: state.units["blue-11acr"]!,
    parameters: { taskId: first.ongoing!.taskId },
  });
  assert.equal(continued.kind, "projected");
  const expectedState = structuredClone(state);
  const expected = runMovementPlan(
    {
      unitId: "blue-11acr",
      to: first.ongoing!.endpoint ?? state.units["blue-11acr"]!.location,
      startHour: 4,
      endHour: 8,
      taskId: first.ongoing!.taskId,
      ongoing: true,
    } as MovementInput,
    "blue-11acr",
    "blue",
    {
      state: expectedState,
      window: { startHour: 4, endHour: 8 },
      rules: R1_RULES_DEFAULTS,
      openingTask: structuredClone(first.ongoing!),
    },
  );
  if (continued.kind === "projected") {
    assert.deepEqual(continued.position.after, expected.movement.to);
    assert.equal(continued.position.actionId, "continue-1");
  }
});

test("非机动坐标动作不移动单位，南德航空不误归富尔达，未裁判侦察不产生结果", async () => {
  const env = setupRuntime("preview-rule-semantics");
  const { service } = openOrdersStage(env);
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const host = service.authenticate(TOKENS.host);

  // 交战动作带坐标：保留目标并标待裁判，不移动单位。
  const attack = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-attack",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向敌军发起攻击",
    candidate: {
      id: "preview-attack",
      kind: "command",
      publicIntent: "contact",
      units: ["blue-11acr"],
      actions: [
        {
          actionId: "attack-1",
          type: "attack",
          targetUnitIds: ["blue-11acr"],
          parameters: {
            to: { lon: 9.8, lat: 50.58 },
            route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.8, lat: 50.58 }],
            baseSpeedKmPerHour: 40,
          },
        },
      ],
    },
  });
  const attackPreview = service.previewCommand(host, { intentId: attack.intentId });
  assert.equal(attackPreview.status, "pending_ruling");
  const attackUnit = attackPreview.unitPositions[0]!;
  assert.equal(attackUnit.moved, false);
  assert.deepEqual(attackUnit.after, attackUnit.before);
  assert.deepEqual(attackUnit.target, { lon: 9.8, lat: 50.58 });
  assert.equal(attackUnit.actionId, "attack-1");
  assert.equal(attackUnit.missing?.includes("COMPLEX_ACTION_PENDING_RULING"), true);
  assert.equal(
    attackPreview.warnings.some((item) => item.code === "COMPLEX_ACTION_PENDING_RULING"),
    true,
  );

  // 申请与转隶语义：不移动、不改变配属。
  const request = await service.submitCommandIntent(dmBlue, {
    operationId: "preview-request",
    stage: "orders",
    seat: "blue:fulda",
    candidate: {
      id: "preview-request",
      kind: "request",
      units: ["blue-11acr"],
      actions: [
        {
          actionId: "req-1",
          type: "support",
          targetUnitIds: ["blue-11acr"],
          parameters: { to: { lon: 9.7, lat: 50.6 } },
        },
      ],
    },
  });
  const requestPreview = service.previewCommand(host, { intentId: request.intentId });
  assert.equal(requestPreview.status, "pending_ruling");
  assert.equal(requestPreview.unitPositions[0]?.moved, false);
  assert.equal(
    requestPreview.warnings.some((item) => item.code === "REQUEST_PENDING_RULING"),
    true,
  );
  const transfer = await service.submitCommandIntent(dmHq, {
    operationId: "preview-transfer",
    stage: "orders",
    seat: "blue:hq",
    candidate: {
      id: "preview-transfer",
      kind: "transfer",
      units: [],
      transfer: { nodeId: "blue-11acr", toSeat: "blue:northag" },
    },
  });
  const transferPreview = service.previewCommand(host, { intentId: transfer.intentId });
  assert.equal(transferPreview.status, "pending_ruling");
  assert.equal(transferPreview.unitPositions.every((item) => !item.moved), true);
  assert.equal(
    transferPreview.warnings.some((item) => item.code === "TRANSFER_PENDING_RULING"),
    true,
  );
  assert.equal(service.store.readRound(0)!.commandInterpretations !== undefined, true);

  // 南德机场的侦察航空任务使用机场真实战区 south，不默认归入 fulda。
  const southEnv = setupRuntime("preview-rule-south-air");
  const openingPath = join(southEnv.saveDir, "opening.json");
  const snapshot = JSON.parse(readFileSync(openingPath, "utf8")) as {
    state: { airbases: Record<string, Record<string, unknown>> };
  };
  snapshot.state.airbases["blue-south-ab"] = {
    id: "blue-south-ab",
    name: "蓝方南德机场",
    side: "blue",
    location: { lon: 10.86, lat: 48.18 },
    theater: "south",
    status: "normal",
    repairHoursRemaining: 0,
  };
  writeFileSync(openingPath, JSON.stringify(snapshot));
  const southService = southEnv.getService();
  const southHost = southService.authenticate(TOKENS.host);
  southService.openRound(southHost, { operationId: "south-air-open", reconRules: RECON_RULES });
  const southDm = southService.authenticate(southEnv.tokens["blue:fulda"]!);
  const southRecon = await southService.submitCommandIntent(southDm, {
    operationId: "south-air-recon",
    stage: "recon",
    seat: "blue:fulda",
    candidate: {
      id: "south-air-recon",
      kind: "recon",
      purpose: "南德空域侦察",
      area: { kind: "point", point: { lon: 10.86, lat: 48.18 }, label: "南德目标" },
      method: "air-recon",
      force: {
        unitIds: [],
        air: [{ shareId: "south-recon-share", baseId: "blue-south-ab", sorties: 2 }],
      },
      constraints: { startHour: 0, endHour: 1, returnRequired: false },
      feedbackScope: ["blue:fulda"],
    },
  });
  assert.equal(southRecon.status, "awaiting_confirmation");
  const southPreview = southService.previewCommand(southHost, { intentId: southRecon.intentId });
  assert.equal(southPreview.airTasks.length, 1);
  assert.equal(southPreview.airTasks[0]?.theater, "south");
  assert.equal(southPreview.airTasks[0]?.baseId, "blue-south-ab");
  assert.deepEqual(southPreview.airTasks[0]?.baseLocation, { lon: 10.86, lat: 48.18 });
  assert.equal(southPreview.airTasks[0]?.intentId, southRecon.intentId);
  assert.equal(southPreview.status, "pending_ruling");
  assert.equal(southPreview.warnings.some((item) => item.code === "RECON_PENDING_RULING"), true);
  assert.equal(southPreview.unitPositions.length, 0);
  assert.equal("reports" in southPreview, false);
  assert.equal("observations" in southPreview, false);
  assert.equal(JSON.stringify(southPreview).includes("fulda"), true); // 席位自身字段仍为 blue:fulda
  assert.equal((southPreview.airTasks[0]?.theater as string) === "fulda", false);
});
