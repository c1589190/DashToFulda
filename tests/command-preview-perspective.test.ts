import { FIXTURE_SEATS } from "./fixture-scenario.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError } from "../src/runtime/errors.js";
import { TOKENS, openOrdersStage, setupRuntime } from "./runtime-helpers.js";

function moveCandidate() {
  return {
    id: "perspective-blue-move",
    kind: "command" as const,
    publicIntent: "redeploy" as const,
    units: ["blue-11acr"],
    actions: [
      {
        actionId: "move-1",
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
    text: "富尔达方向机动",
  };
}

function mutateOpeningEnemy(saveDir: string, unitId: string, location: { lon: number; lat: number }) {
  const path = join(saveDir, "opening.json");
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as {
    state: { units: Record<string, { location: { lon: number; lat: number } }> };
  };
  snapshot.state.units[unitId]!.location = location;
  writeFileSync(path, JSON.stringify(snapshot));
}

function assertCode(error: unknown, code: string) {
  return error instanceof RuntimeError && error.code === code;
}

test("受限视角对未识别敌军差异不可区分，主推完整视角能观察差异", async () => {
  const envA = setupRuntime("preview-perspective-a");
  const a = openOrdersStage(envA);
  const envB = setupRuntime("preview-perspective-b");
  const b = openOrdersStage(envB);
  mutateOpeningEnemy(envB.saveDir, "red-2nd-mech", { lon: 13.5, lat: 52.6 });
  const dmA = a.service.authenticate(envA.tokens["blue:fulda"]!);
  const dmB = b.service.authenticate(envB.tokens["blue:fulda"]!);
  const intentA = await a.service.submitCommandIntent(dmA, {
    operationId: "perspective-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate(),
  });
  const intentB = await b.service.submitCommandIntent(dmB, {
    operationId: "perspective-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate(),
  });
  assert.equal(intentA.intentId, intentB.intentId);
  assert.equal(intentA.contentDigest, intentB.contentDigest);

  const restrictedA = a.service.previewCommand(dmA, { intentId: intentA.intentId });
  const restrictedB = b.service.previewCommand(dmB, { intentId: intentB.intentId });
  assert.deepEqual(restrictedB, restrictedA);
  assert.equal(restrictedA.contactAreas.length, 0);
  assert.equal(restrictedA.warnings.some((item) => item.code === "POSSIBLE_CONTACT"), false);
  assert.deepEqual(restrictedA.diff.contactAreas, []);
  assert.equal(restrictedA.diff.counts.contactAreas, 0);
  assert.equal(restrictedA.counts.contactAreas, 0);
  assert.equal(JSON.stringify(restrictedA).includes("red-2nd-mech"), false);
  assert.equal(JSON.stringify(restrictedA).includes("red-1st-armor"), false);

  const hostA = a.service.previewCommand(a.service.authenticate(TOKENS.host), {
    intentId: intentA.intentId,
  });
  const hostB = b.service.previewCommand(b.service.authenticate(TOKENS.host), {
    intentId: intentB.intentId,
  });
  assert.notEqual(hostA.baselineDigest, hostB.baselineDigest);
  assert.notDeepEqual(hostA.contactAreas, hostB.contactAreas);
  assert.equal(hostA.contactAreas.some((item) => item.redUnitId === "red-2nd-mech"), true);
  assert.equal(hostB.contactAreas.some((item) => item.redUnitId === "red-2nd-mech"), false);
  assert.equal(hostA.contactAreas.length > hostB.contactAreas.length, true);
});

test("列表内嵌与独立预演共用视角投影，双向缓存预热不串视角并返回 availableSeats", async () => {
  // 主推先预热，再查 DM/GA 受限视角。
  const hostFirstEnv = setupRuntime("preview-perspective-host-first");
  const hostFirst = openOrdersStage(hostFirstEnv);
  const service = hostFirst.service;
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "perspective-grant-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda", "blue:hq"],
    permissions: ["context.read"],
  });
  const dmBlue = service.authenticate(hostFirstEnv.tokens["blue:fulda"]!);
  const ga = service.authenticate(TOKENS.ga);
  const blueIntent = await service.submitCommandIntent(dmBlue, {
    operationId: "perspective-blue-intent",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate(),
  });
  const hqIntent = await service.submitCommandIntent(
    service.authenticate(hostFirstEnv.tokens["blue:hq"]!),
    {
      operationId: "perspective-hq-intent",
      stage: "orders",
      seat: "blue:hq",
      candidate: { id: "perspective-hq-hold", kind: "hold", units: [] },
    },
  );
  const hostPreview = service.previewCommand(host, { intentId: blueIntent.intentId });
  assert.equal(hostPreview.contactAreas.length > 0, true);
  const dmPreview = service.previewCommand(dmBlue, { intentId: blueIntent.intentId });
  assert.equal(dmPreview.contactAreas.length, 0);
  assert.notEqual(dmPreview.baselineDigest, hostPreview.baselineDigest);
  const gaPreview = service.previewCommand(ga, { intentId: blueIntent.intentId });
  assert.deepEqual(gaPreview, dmPreview);
  const hostRepeat = service.previewCommand(host, { intentId: blueIntent.intentId });
  assert.deepEqual(hostRepeat, hostPreview);
  assert.equal(
    service.previewCommand(dmBlue, { intentId: blueIntent.intentId }).baselineDigest,
    dmPreview.baselineDigest,
  );

  // 列表内嵌预演与独立预演完全一致；availableSeats 保留完整授权列表，seats 保留筛选语义。
  const hostReview = service.reviewCommandIntents(host, { includePreview: true });
  assert.equal(hostReview.availableSeats.length, FIXTURE_SEATS.length);
  assert.equal(hostReview.seats.length, FIXTURE_SEATS.length);
  const hostEmbedded = hostReview.intents.find((item) => item.intentId === blueIntent.intentId)
    ?.preview as typeof hostPreview;
  assert.deepEqual(hostEmbedded, hostPreview);
  const dmReview = service.reviewCommandIntents(dmBlue, { includePreview: true });
  assert.deepEqual(dmReview.availableSeats, ["blue:fulda"]);
  const dmEmbedded = dmReview.intents.find((item) => item.intentId === blueIntent.intentId)
    ?.preview as typeof dmPreview;
  assert.deepEqual(dmEmbedded, dmPreview);
  const gaReview = service.reviewCommandIntents(ga, { includePreview: true });
  assert.deepEqual(gaReview.availableSeats, ["blue:fulda", "blue:hq"]);
  assert.deepEqual(
    gaReview.intents.map((item) => item.intentId).sort(),
    [blueIntent.intentId, hqIntent.intentId].sort(),
  );
  const gaFiltered = service.reviewCommandIntents(ga, {
    seat: "blue:fulda",
    includePreview: true,
  });
  assert.deepEqual(gaFiltered.availableSeats, ["blue:fulda", "blue:hq"]);
  assert.deepEqual(gaFiltered.seats, ["blue:fulda"]);
  assert.deepEqual(gaFiltered.intents.map((item) => item.intentId), [blueIntent.intentId]);
  assert.deepEqual(
    gaFiltered.intents[0]?.preview,
    dmPreview,
  );
  assert.throws(
    () => service.reviewCommandIntents(ga, { seat: "red:fulda", includePreview: false }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );

  // DM 先预热，再查主推完整视角，不能复用受限缓存。
  const dmFirstEnv = setupRuntime("preview-perspective-dm-first");
  const dmFirst = openOrdersStage(dmFirstEnv);
  const dm = dmFirst.service.authenticate(dmFirstEnv.tokens["blue:fulda"]!);
  const intent = await dmFirst.service.submitCommandIntent(dm, {
    operationId: "perspective-dm-first-intent",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "第11装甲骑兵团向西南机动",
    candidate: moveCandidate(),
  });
  const dmFirstPreview = dmFirst.service.previewCommand(dm, { intentId: intent.intentId });
  assert.equal(dmFirstPreview.contactAreas.length, 0);
  const hostAfter = dmFirst.service.previewCommand(
    dmFirst.service.authenticate(TOKENS.host),
    { intentId: intent.intentId },
  );
  assert.equal(hostAfter.contactAreas.length > 0, true);
  assert.notEqual(hostAfter.baselineDigest, dmFirstPreview.baselineDigest);
  assert.notDeepEqual(hostAfter, dmFirstPreview);

  // 无情报权限的只读 GA 仍只拿到受限视角；撤权后立即拒绝。
  const delegationId = dmFirstEnv
    .getService()
    .store.readCampaign()!
    .delegations.find((item) => item.delegateParticipantId === "ga-1")?.delegationId;
  assert.equal(delegationId, undefined);
  const hostPrincipal = dmFirst.service.authenticate(TOKENS.host);
  const granted = dmFirst.service.grantDelegation(hostPrincipal, {
    operationId: "perspective-dm-first-grant-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
    permissions: ["context.read"],
  });
  const gaRead = dmFirst.service.authenticate(TOKENS.ga);
  const gaFirst = dmFirst.service.previewCommand(gaRead, { intentId: intent.intentId });
  assert.equal(gaFirst.contactAreas.length, 0);
  assert.equal(gaFirst.baselineDigest, dmFirstPreview.baselineDigest);
  dmFirst.service.revokeDelegation(hostPrincipal, {
    operationId: "perspective-dm-first-revoke-ga",
    delegationId: granted.delegation.delegationId,
  });
  assert.throws(
    () => dmFirst.service.previewCommand(gaRead, { intentId: intent.intentId }),
    (error: unknown) => assertCode(error, "PERMISSION_DENIED"),
  );
});
