import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { handoff, restore } from "../src/care/handoff.js";
import { inspect } from "../src/care/inspect.js";
import { loadCombatManifest } from "../src/storage/combat-resources.js";
import { openDecisionRuntime } from "../src/runtime/service.js";
import { makeTempDir } from "./helpers.js";
import { loadPublishedChain, readCurrentPointer, parseRoundHistory } from "../src/storage/campaign-store.js";
import { forkFromOpening, upgradeEnv } from "./timeline-helpers.js";
import { a, b } from "./r2-isolated-helpers.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "./r2-campaign-helpers.js";

test("R2 正式战役服务：途中自动交火，按锁定骰复核签署，H+16→20→24 重载、恢复并续推", async () => {
  const env = createR2CampaignSample();
  const { host } = env;
  let service = env.service;
  for (const hour of [16, 20]) {
    openR2Round(service, host, hour);
    const reviewer = env.principals.gm2!;
    const review = (principal: typeof host, action: string, fields: Record<string, unknown> = {}) => service.reviewAct(principal, {
      action, operationId: `r2-review-${hour}-${action}-${service.reviewGet(principal).version}`, openingHour: hour,
      expectedVersion: service.reviewGet(principal).version, ...fields,
    });
    if (hour === 16) review(host, "start", { judgeId: host.participantId, reviewerId: reviewer.participantId });
    for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, hour, "recon");
    publishR2Recon(service, host, hour);
    for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, hour, "orders", hour !== 16 ? undefined :
      seat === "blue:fulda" ? { actionId: "march", type: "move", targetUnit: a, parameters: { routeLaneIds: ["blue-route-1"], engagementAuthorization: "active", objectiveIds: ["blue-goal"] } } :
      seat === "red:fulda" ? { actionId: "guard", type: "delay", targetUnit: b, parameters: { delaySeconds: 60 } } : undefined);
    service.freezeOrders(host, { operationId: `freeze-orders-${hour}` });
    if (hour === 16) review(reviewer, "seal", { prediction: "核对冻结行动与到达时窗", checks: service.reviewGet(reviewer).orders.map(order => ({ id: order.id, note: "核对执行资格" })) });
    const attempt = { operationId: `try-${hour}`, refereeInput: env.referee(hour) };
    const trial = service.runTrial(host, attempt);
    assert.equal(trial.status, "completed", JSON.stringify({ status: trial.status, code: "errorCode" in trial ? trial.errorCode : undefined,
      missing: "missing" in trial ? trial.missing : undefined }));
    const file = service.store.readTrial(hour, trial.trialId)!;
    assert.equal(file.result.r2?.engagements.length, hour === 16 ? 1 : 0);
    if (hour === 16) {
      assert.ok(file.result.r2?.movement.some(row => row.actionId === "march" && row.to.lon > 10));
      assert.equal(file.result.r2?.engagements[0]?.effects.motion.a.actionId, "march");
      assert.equal(file.result.r2?.engagements[0]?.effects.motion.b.actionId, "guard");
      assert.equal(file.result.r2?.engagements[0]?.effects.delay?.complete, true);
      const contact = file.result.r2!.engagements[0]!;
      assert.equal(contact.contact.fromSecond - contact.fire.knownSecond, 20);
      assert.deepEqual(file.result.r2?.actions.find(row => row.actionId === "march")?.objectives,
        [{ id: "blue-goal", reached: file.result.candidateState.units[a]?.location?.lon === 10.06 }]);
    }
    service = env.restart();
    assert.deepEqual(service.runTrial(host, attempt), JSON.parse(JSON.stringify(trial)));
    if (hour === 16) {
      assert.throws(() => service.signTrial(host, { operationId: "r2-unapproved" }), { code: "INVALID_ROUND_STATE" });
      review(reviewer, "review", { issues: [] });
      review(host, "approve");
      const event = file.result.r2!.engagements[0]!;
      review(host, "revise", { scope: "local", eventIds: [event.contest], reason: "复核地形，不换原骰" });
      const terrain = service.runTrial(host, { operationId: "r2-terrain-only", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "terrain-only", basis: "合成地形复核", scene: "forest" }],
      } });
      assert.equal(terrain.status, "completed", JSON.stringify({ status: terrain.status, ...("errorCode" in terrain ? { code: terrain.errorCode, missing: terrain.missing } : {}) }));
      const reclassified = service.store.readTrial(hour, terrain.trialId)!.result.r2!.engagements[0]!;
      assert.equal(reclassified.dice.roll, event.dice.roll);
      assert.equal(reclassified.dice.parameterSource?.diceDigest, event.dice.digest);
      assert.equal(reclassified.terrainRuling?.rules, "plain");
      assert.equal(reclassified.terrainRuling?.adopted, "forest");
      review(reviewer, "review", { issues: [] });
      review(host, "approve");
      review(host, "revise", { scope: "local", eventIds: [event.contest], reason: "复核单场效果与指定骰" });
      const overdraw = service.runTrial(host, { operationId: "r2-overdraw-loss", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "overdraw-loss", basis: "合成超额反例", losses: { b: { equipment: { tank: 1000 } } } }],
      } });
      assert.ok("missing" in overdraw && Array.isArray(overdraw.missing) && overdraw.missing.includes("R2_EFFECT_LOSS_EXCEEDS_EXPOSURE"));
      const remote = service.runTrial(host, { operationId: "r2-absent-control", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "absent-control", basis: "合成无在场反例",
          control: [{ objectiveId: "blue-goal", status: "held", deploymentId: b }] }],
      } });
      assert.ok("missing" in remote && Array.isArray(remote.missing) && remote.missing.includes("R2_EFFECT_CONTROL_NO_PRESENCE"));
      const teleport = service.runTrial(host, { operationId: "r2-impossible-position", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "impossible-position", basis: "合成越路反例",
          motion: [{ deploymentId: b, mode: "hold", position: { lon: 12, lat: 0 } }] }],
      } });
      assert.ok("missing" in teleport && Array.isArray(teleport.missing) && teleport.missing.includes("R2_EFFECT_POSITION_UNREACHED"));
      const withdrawal = service.runTrial(host, { operationId: "r2-ordered-withdrawal", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "ordered-withdrawal", basis: "合成败退路径复核",
          decision: { mode: "outcome", outcome: "a-decisive" },
          motion: [{ deploymentId: b, mode: "withdraw", laneIds: ["red-route-1"], position: { lon: 10.09, lat: 0 } }] }],
      } });
      assert.equal(withdrawal.status, "completed", JSON.stringify({ status: withdrawal.status, ...("missing" in withdrawal ? { missing: withdrawal.missing } : {}) }));
      const withdrawn = service.store.readTrial(hour, withdrawal.trialId)!.result.r2!.engagements[0]!;
      assert.equal(withdrawn.dice.roll, undefined);
      assert.equal(withdrawn.effects.motion.b.status, "finished");
      assert.deepEqual(withdrawn.effects.motion.b.position, { lon: 10.09, lat: 0 });
      review(reviewer, "review", { issues: [] });
      review(host, "approve");
      review(host, "revise", { scope: "local", eventIds: [event.contest], reason: "采用同场最终裁定" });
      const revised = service.runTrial(host, { operationId: "r2-gm-ruling", refereeInput: { ...attempt.refereeInput,
        r2Adjudications: [{ eventId: event.contest, operationId: "external-roll", basis: "合成外骰实录",
          refereeId: "client-claim", decision: { mode: "specified", source: "external", roll: 36 }, weights: { a: 450, b: 300 }, organization: { a: 6 },
          scene: "forest", losses: { a: { personnel: 2 }, b: { equipment: { tank: 1 } } },
          motion: [{ deploymentId: b, mode: "hold", position: env.openingState.units[b]!.location }],
          control: [{ objectiveId: "blue-goal", status: "unconfirmed" }] }],
      } });
      assert.equal(revised.status, "completed");
      const adopted = service.store.readTrial(hour, revised.trialId)!.result.r2!.engagements[0]!;
      assert.deepEqual(adopted.dice.table.weights, [450, 300]);
      assert.equal(adopted.dice.ruling?.refereeId, host.participantId);
      assert.equal(adopted.dice.roll, 36);
      assert.equal(adopted.effects.motion.a.organization.points, 6);
      assert.equal(adopted.losses.find(row => row.nodeId === a && row.equipmentId === undefined)?.whole, 2);
      assert.equal(adopted.losses.find(row => row.nodeId === b && row.equipmentId === "tank")?.source, "gm");
      assert.equal(adopted.effects.motion.b.ruling?.refereeId, host.participantId);
      const control = adopted.effects.control[0]!;
      assert.equal("ruling" in control && control.ruling.source, "gm");
      assert.throws(() => service.signTrial(host, { operationId: "r2-ruling-unapproved" }), { code: "INVALID_ROUND_STATE" });
      review(reviewer, "review", { issues: [] });
      review(host, "approve");
      review(host, "revise", { scope: "local", eventIds: [event.contest], reason: "只更正攻方组织度损失" });
      const patch = { operationId: "patch-org", openingHour: hour, expectedVersion: service.reviewGet(host).version,
        sourceTrialId: revised.trialId, rulings: [{ eventId: event.contest, operationId: "new-org", basis: "沿用外骰及其余裁定，仅改组织度",
          priorDiceOperationId: "client-claim", organization: { a: 7 } }] };
      const corrected = service.runR2Adjudication(host, patch);
      assert.equal(corrected.status, "completed");
      const updated = service.store.readTrial(hour, corrected.trialId)!.result.r2!.engagements[0]!;
      assert.equal(updated.dice.parameterSource?.diceDigest, adopted.dice.digest);
      assert.equal(updated.dice.roll, 36);
      assert.deepEqual(updated.dice.table.weights, [450, 300]);
      assert.equal(updated.terrainRuling?.adopted, "forest");
      assert.equal(updated.effects.motion.a.organization.points, 7);
      assert.equal(updated.losses.find(row => row.nodeId === b && row.equipmentId === "tank")?.whole, 1);
      assert.equal(env.restart().runR2Adjudication(host, patch).trialId, corrected.trialId);
      assert.throws(() => service.signTrial(host, { operationId: "r2-patch-unapproved" }), { code: "INVALID_ROUND_STATE" });
      review(reviewer, "review", { issues: [] });
      review(host, "approve");
    }
    service.signTrial(host, { operationId: `sign-${hour}` });
    service = env.restart();
    const publication = { operationId: `publish-${hour}` };
    if (hour === 16) {
      const pointer = readCurrentPointer(env.saveDir);
      service = env.restart({ commitFaultInjector(stage: string) { if (stage === "after-history") throw Error("合成写入中断"); } });
      assert.throws(() => service.publishRound(host, publication));
      assert.deepEqual(readCurrentPointer(env.saveDir), pointer);
      service = env.restart();
    }
    assert.equal(service.publishRound(host, publication).closingHour, hour + 4);
    const pointer = readCurrentPointer(env.saveDir);
    assert.equal(pointer.hour, hour + 4);
    service = env.restart();
    service.publishRound(host, publication);
    assert.deepEqual(readCurrentPointer(env.saveDir), pointer);
  }
  const chain = loadPublishedChain(env.saveDir);
  assert.deepEqual(chain.rounds.map(row => row.history.closingHour), [20, 24]);
  const sourceBattle = chain.rounds[0]!.history.r2?.engagements[0];
  assert.ok(sourceBattle?.dice.digest);
  upgradeEnv(env);
  const original = service.listTimelineNodes(host).formal;
  const branch = forkFromOpening(env);
  const ledgerDiff = service.compareTimelineNodes(host, { fromNodeId: branch.headNodeId, toNodeId: original.headNodeId });
  assert.ok(ledgerDiff.items.some(row => row.objectId === b && row.field === 'combatPower.selection'));
  const correction = service.applyTimelineCorrection(host, { operationId: "r2-organization", branchId: branch.branchId, reason: "合成修正",
    changes: [{ target: { kind: "deployment.organization", deploymentId: a }, expectedValue: 80, newValue: 79 }] });
  let replay = service.startTimelineReplay(host, { operationId: "r2-replay", branchId: branch.branchId,
    targetNodeId: original.headNodeId, expectedHeadNodeId: correction.node.nodeId,
    r2Selections: [{ openingHour: 16, selection: { mode: "independent", operationId: "r2-independent", retain: [
      { targetId: sourceBattle.contest, operationId: "r2-keep-loss", reason: "核对后保留防方损失", effects: ["b.losses", "a.organization", "b.position", "control", "delay", "supply"] },
    ] } }],
  });
  const prior = replay.pendingItems[0]!;
  const firstRoll = replay.review?.r2Engagements?.[0]?.dice.roll;
  const selection = replay.steps[0]!.r2Selection!;
  replay = service.resumeTimelineReplay(host, { operationId: "revise-retention", replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: "reselect", stepIndex: 0, r2Selection: { ...selection, retain: selection.retain!.map(row => ({ ...row, reason: "第二次复核后保留防方损失" })) } } });
  assert.notEqual(replay.pendingItems[0]!.resultDigest, prior.resultDigest);
  assert.equal(replay.review?.r2Engagements?.[0]?.dice.roll, firstRoll);
  assert.throws(() => service.resumeTimelineReplay(host, { operationId: "stale-retention-approval", replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: "sign", stepIndex: 0, trialId: prior.trialId, resultDigest: prior.resultDigest } }), { code: "REPLAY_STATE_CONFLICT" });
  for (const hour of [16, 20]) {
    const wait = replay.pendingItems[0];
    assert.equal(wait?.kind, "signature_required", JSON.stringify({ kind: wait?.kind, missing: wait?.missing, code: wait?.code }));
    service = env.restart();
    replay = service.resumeTimelineReplay(host, { operationId: `r2-replay-sign-${hour}`, replayId: replay.replayId, expectedVersion: replay.version,
      resolution: { action: "sign", trialId: wait!.trialId, resultDigest: wait!.resultDigest } });
  }
  assert.equal(replay.status, "completed");
  const alternate = parseRoundHistory(env.saveDir, replay.steps[0]!.historyPath!);
  const changed = alternate.r2!.engagements[0]!;
  assert.equal(changed.dice.ruling?.mode, "independent");
  assert.equal(changed.dice.origin?.diceDigest, sourceBattle.dice.digest);
  assert.equal(changed.retention?.reason, "第二次复核后保留防方损失");
  assert.equal(changed.effects.motion.a.organization.points, sourceBattle.effects.motion.a.organization.points);
  assert.equal(changed.effects.motion.a.organization.retained, true);
  assert.equal(changed.effects.motion.b.ruling?.source, "retained");
  const retainedControl = changed.effects.control[0]!;
  assert.equal("ruling" in retainedControl && retainedControl.ruling.source, "retained");
  assert.equal(changed.losses.find(row => row.nodeId === b && row.equipmentId === "tank")?.source, "retained");
  assert.ok(changed.commitments.every(row => row.ruleStock));
  assert.deepEqual(alternate.frozenOrders.decisions, chain.rounds[0]!.history.frozenOrders.decisions);
  assert.equal(service.listTimelineNodes(host).formal.headNodeId, original.headNodeId);
  const comparison = service.compareTimelineNodes(host, { fromNodeId: original.headNodeId, toNodeId: replay.branch.headNodeId });
  service.activateTimelineBranch(host, { operationId: "switch-r2", branchId: branch.branchId, nodeId: replay.branch.headNodeId,
    expectedFormalHeadNodeId: original.headNodeId, expectedTargetRevision: replay.branch.revision,
    approval: { reason: "合成签署发布", comparisonDigest: comparison.comparisonDigest } });
  service = env.restart();
  assert.equal(service.getTimelineNode(host, { nodeId: original.headNodeId }).node.hour, 24);
  const blue = env.principals["blue:fulda"]!;
  const oldDigest = chain.rounds[0]!.history.digest;
  assert.throws(() => service.exportReport(blue, { seat: "blue:fulda", openingHour: 16, expectedDigest: oldDigest }), { code: "VERSION_CONFLICT" });
  assert.throws(() => service.exportReport(blue, { seat: "red:fulda", openingHour: 16 }), { code: "PERMISSION_DENIED" });
  const report = service.exportReport(blue, { seat: "blue:fulda", openingHour: 16, expectedDigest: alternate.digest });
  assert.ok(report.r2Actions?.some(action => action.actionId === "march" && action.exposure?.length));
  assert.ok(!report.r2Actions?.some(action => action.actionId === "guard"));
  const base = makeTempDir("r2-recovery-acceptance");
  const backup = join(base, "backup");
  const restored = join(base, "restored");
  const scope = { kind: "backup", recipient: host.participantId } as const;
  const before = inspect(env.saveDir);
  assert.equal(before.blocked, false, JSON.stringify(before.issues));
  await assert.rejects(handoff(env.saveDir, env.tokens["blue:fulda"]!, scope), /HOST_REQUIRED/);
  const { approval } = await handoff(env.saveDir, env.tokens.host!, scope);
  const { receipt } = await handoff(env.saveDir, env.tokens.host!, scope, undefined, { approval: approval!, target: backup });
  let restoredToken: string | undefined;
  restore(backup, restored, receipt!, token => { restoredToken = token; });
  assert.equal(inspect(restored).stateDigest, before.stateDigest);
  assert.equal(inspect(restored).blocked, false);
  service = openDecisionRuntime({ saveDir: restored });
  assert.equal(service.listTimelineNodes(host).formal.headNodeId, replay.branch.headNodeId);
  assert.ok(restoredToken);
  assert.throws(() => service.authenticate(env.tokens.host!), { code: "INVALID_CREDENTIAL" });
  const restoredHost = service.authenticate(restoredToken!);
  assert.deepEqual(service.exportReport(restoredHost, { seat: "blue:fulda", openingHour: 16, expectedDigest: alternate.digest }), report);
  openR2Round(service, host, 24);
  for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, 24, "recon");
  publishR2Recon(service, host, 24);
  for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, 24, "orders");
  service.freezeOrders(host, { operationId: "r2-continued-freeze" });
  assert.equal(service.runTrial(host, { operationId: "r2-continued-trial", refereeInput: env.referee(24) }).status, "completed");
  service.signTrial(host, { operationId: "r2-continued-sign" });
  assert.equal(service.publishRound(host, { operationId: "r2-continued-publish" }).closingHour, 28);
  assert.equal(readCurrentPointer(env.saveDir).hour, 24);
  assert.equal(readCurrentPointer(restored).hour, 28);
  const resource = loadCombatManifest(env.saveDir, env.openingState.combatRules!).components[0]!;
  unlinkSync(join(backup, "data", resource.path));
  const rejected = join(base, "rejected");
  assert.throws(() => restore(backup, rejected, receipt!));
  assert.equal(existsSync(rejected), false);
  assert.equal(inspect(env.saveDir).stateDigest, before.stateDigest);
});
