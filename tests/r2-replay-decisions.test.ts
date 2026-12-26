import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { listenMcpHttpServer } from '../src/mcp/http.js';
import {campaignReplayDecisions} from '../src/simulation/r2-campaign-replay.js';
import { R2_RETAINABLE } from '../src/simulation/r2-retention.js';
import { loadPublishedChain, parseRoundHistory } from "../src/storage/campaign-store.js";
import { forkFromOpening, upgradeEnv } from "./timeline-helpers.js";
import { a, b } from "./r2-isolated-helpers.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "./r2-campaign-helpers.js";

function prepare(redWithdrawal = true,groundFronts:boolean | {radius:number}=false) {
  const env = createR2CampaignSample({ redWithdrawal,groundFronts });
  const { service, host, principals } = env;
  openR2Round(service, host, 16);
  for (const seat of env.seatIds) submitR2Order(service, principals[seat]!, seat, 16, "recon");
  publishR2Recon(service, host, 16);
  for (const seat of env.seatIds) submitR2Order(service, principals[seat]!, seat, 16, "orders", seat === "blue:fulda" ? {
    actionId: "intercept", type: "move", targetUnit: a, parameters: { routeLaneIds: ["blue-route-1"], engagementAuthorization: "active" },
  } : seat === "red:fulda" ? { actionId: "defend", type: "defend", targetUnit: b } : undefined);
  service.freezeOrders(host, { operationId: "freeze" });
  const trial = service.runTrial(host, { operationId: "trial", refereeInput: env.referee(16) });
  assert.equal(trial.status, "completed");
  service.signTrial(host, { operationId: "sign" });
  service.publishRound(host, { operationId: "publish" });
  const original = loadPublishedChain(env.saveDir).rounds[0]!.history;
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  const targetNodeId = service.listTimelineNodes(host).formal.headNodeId;
  const replay = service.startTimelineReplay(host, { operationId: "faithful", branchId: branch.branchId, targetNodeId });
  const event = original.r2!.engagements[0]!;
  assert.equal(replay.review!.r2Engagements![0]!.dice.roll, event.dice.roll);
  return { ...env, original, event, replay };
}

for(const melee of [false,true]) test(`地面分面${melee?'白刃战':'旧规则'}忠实重推绑定原骰与批次；候选签署不修改原线`,()=>{
  const {event,original,replay,restart,host,saveDir}=prepare(true,melee?{radius:18}:true);
  assert.ok(event.fire.ground);
  assert.equal(event.fire.ground.meleeLossMultiplier,melee?3:undefined);
  const matcher=campaignReplayDecisions({nodeId:'source',history:original,draftWorkspace:saveDir,actorId:'gm',registeredAt:original.committedAt},undefined,original.frozenOrders);
  const encounter={id:event.contest,contact:event.contact,scene:'plain' as const,intensity:{intent:'deliberate' as const},
    a:event.participants!.find(p=>p.side==='a')!,b:event.participants!.find(p=>p.side==='b')!,fire:event.fire};
  assert.throws(()=>matcher.lookup({...encounter,fire:{...event.fire,ground:{...event.fire.ground!,batch:'other'}}}),/R2_REPLAY_LINEAGE_AMBIGUOUS/);
  assert.throws(()=>matcher.finish(),/R2_REPLAY_LINEAGE_AMBIGUOUS/);
  assert.equal(matcher.lookup(encounter).inherited?.record.digest,event.dice.digest);
  assert.throws(()=>matcher.lookup(encounter),/R2_REPLAY_LINEAGE_AMBIGUOUS/);
  const pending=replay.pendingItems[0]!;
  assert.equal(pending.kind,'signature_required');
  const signed=restart().resumeTimelineReplay(host,{operationId:'approve-front',replayId:replay.replayId,expectedVersion:replay.version,
    resolution:{action:'sign',trialId:pending.trialId,resultDigest:pending.resultDigest}});
  const branch=parseRoundHistory(saveDir,signed.steps[0]!.historyPath!);
  const adopted=branch.r2!.engagements[0]!;
  assert.equal(adopted.fire.ground?.batch,event.fire.ground.batch);
  assert.equal(adopted.fire.ground?.meleeLossMultiplier,event.fire.ground.meleeLossMultiplier);
  assert.deepEqual(adopted.lossInputs,event.lossInputs);
  assert.equal(adopted.dice.origin?.diceDigest,event.dice.digest);
  assert.equal(adopted.dice.roll,event.dice.roll);
  assert.deepEqual(branch.stateAfter.r2GroundContacts?.map(p=>p.contest),[event.contest]);
  assert.equal(loadPublishedChain(saveDir).rounds[0]!.history.digest,original.digest);
});

test("GM 在待审分支逐场改判：外骰、无骰、重启重试、来源隔离与互斥", () => {
  const { restart, host, original, event, replay, saveDir } = prepare();
  const targetId = event.contest;
  const external = { targetId, operationId: "external", basis: "现场实录", mode: "specified" as const, source: "external" as const, roll: 85 };
  const change = { operationId: "choose-external", replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: "reselect" as const, stepIndex: 0, r2Selection: { operationId: "choice", decisions: [external] } } };
  const retain = [{ targetId, operationId: "retain", effects: ["outcome" as const], reason: "原战果" }];
  assert.throws(() => restart().resumeTimelineReplay(host, { ...change, operationId: "conflict", resolution: { ...change.resolution,
    r2Selection: { ...change.resolution.r2Selection, retain } } }), { code: "INVALID_RUNTIME_INPUT" });
  const selected = restart().resumeTimelineReplay(host, change);
  const dice = selected.review!.r2Engagements![0]!.dice;
  assert.equal(dice.roll, 85);
  assert.equal(dice.ruling?.mode, "specified");
  assert.equal(dice.ruling.source, "external");
  assert.equal(dice.ruling.refereeId, host.participantId);
  assert.equal(dice.ruling.decidedAt, selected.manualResolutions.at(-1)!.at);
  assert.equal(dice.origin?.diceDigest, event.dice.digest);
  assert.equal(restart().resumeTimelineReplay(host, change).review!.r2Engagements![0]!.dice.digest, dice.digest);
  const direct = restart().resumeTimelineReplay(host, { ...change, operationId: "choose-outcome", expectedVersion: selected.version,
    resolution: { ...change.resolution, r2Selection: { operationId: "direct", decisions: [
      { targetId, operationId: "no-roll", basis: "主持改判", mode: "outcome" as const, outcome: "a-decisive" as const },
    ] } } });
  const pending = direct.pendingItems[0]!;
  assert.equal(pending.kind, "signature_required");
  const signed = restart().resumeTimelineReplay(host, { operationId: "new-approval", replayId: direct.replayId, expectedVersion: direct.version,
    resolution: { action: "sign", trialId: pending.trialId, resultDigest: pending.resultDigest } });
  const branch = parseRoundHistory(saveDir, signed.steps[0]!.historyPath!);
  const battle = branch.r2!.engagements[0]!;
  assert.equal(battle.dice.outcome, "a-decisive");
  assert.equal(battle.dice.roll, undefined);
  assert.equal(battle.effects.outcome, "a-decisive");
  assert.equal(battle.effects.motion.b.mode, "withdraw");
  assert.equal(battle.effects.motion.b.status, "finished");
  assert.deepEqual(branch.frozenOrders.decisions, original.frozenOrders.decisions);
  assert.equal(loadPublishedChain(saveDir).rounds[0]!.history.digest, original.digest);
  const path = join(saveDir, signed.steps[0]!.historyPath!);
  const damaged = JSON.parse(readFileSync(path, "utf8"));
  damaged.refereeInput.r2Replay.decisions[0].basis = "更换了裁判依据";
  writeFileSync(path, JSON.stringify(damaged));
  assert.throws(() => parseRoundHistory(saveDir, signed.steps[0]!.historyPath!), { code: "STORAGE_READ_ERROR" });
});

test('主持 MCP 逐场保留全部效果，预览与原战果一致，重启后审签；席位不能读取依赖', async t => {
  const { service, host, tokens, original, event, replay, restart, saveDir } = prepare();
  const server = await listenMcpHttpServer({ service, port: 0 });
  t.after(async () => { server.server.closeAllConnections?.(); await server.close(); });
  const connect = async (token: string) => {
    const client = new Client({ name: 'retention', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    t.after(() => client.close());
    return client;
  };
  const sourceNodeId = service.listTimelineNodes(host).formal.headNodeId;
  const selection = { operationId: 'same-event', retain: [{ targetId: event.contest, operationId: 'retain-all',
    effects: [...R2_RETAINABLE], reason: '逐项复核原场' }] };
  const input = { branchId: replay.branch.branchId, sourceNodeId, selection };
  const preview = { name: 'timeline_preview_r2_retention', arguments: input };
  const denied = await (await connect(tokens['red:fulda']!)).callTool(preview);
  assert.equal(denied.isError, true);
  assert.doesNotMatch(JSON.stringify(denied.content), /sourceDigest|逐项复核原场|within-opening-balance/);
  const gm = await connect(tokens.host!);
  const result = await gm.callTool(preview) as { isError?: boolean; content: Array<{ text: string }> };
  assert.ok(!result.isError);
  const report = JSON.parse(result.content[0]!.text);
  assert.equal(report.sourceDigest, original.digest);
  assert.deepEqual(report.events[0].source.cells, event.dice.table.cells);
  assert.deepEqual(report.events[0].effects, selection.retain[0]!.effects);
  const chosen = await gm.callTool({ name: 'timeline_resume_replay', arguments: { operationId: 'retain-event', replayId: replay.replayId,
    expectedVersion: replay.version, resolution: { action: 'reselect', r2Selection: selection } } });
  assert.ok(!chosen.isError);
  const refreshed = restart().getTimelineReplay(host, { replayId: replay.replayId });
  const pending = refreshed.pendingItems[0]!;
  assert.equal(pending.kind, 'signature_required', pending.code);
  const signed = restart().resumeTimelineReplay(host, { operationId: 'approve-retention', replayId: replay.replayId, expectedVersion: refreshed.version,
    resolution: { action: 'sign', trialId: pending.trialId, resultDigest: pending.resultDigest } });
  const kept = parseRoundHistory(saveDir, signed.steps[0]!.historyPath!);
  assert.deepEqual(kept.frozenOrders.decisions, original.frozenOrders.decisions);
  assert.deepEqual(kept.r2!.engagements[0]!.retention?.effects, selection.retain[0]!.effects);
  assert.equal(kept.r2!.engagements[0]!.effects.outcome, event.effects.outcome);
  assert.equal(loadPublishedChain(saveDir).rounds[0]!.history.digest, original.digest);
});

test("决定性败方缺退路时先列待裁，不发出注定无法通过的签署请求", () => {
  const { restart, host, event, replay } = prepare(false);
  const step = restart().resumeTimelineReplay(host, { operationId: "no-route", replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: "reselect", r2Selection: { operationId: "manual", decisions: [
      { targetId: event.contest, operationId: "direct", basis: "主持改判", mode: "outcome", outcome: "a-decisive" },
    ] } } });
  const pending = step.pendingItems[0]!;
  assert.equal(pending.kind, "needs_ruling");
  assert.ok(pending.allowedActions.includes("reselect"));
  assert.ok(!pending.allowedActions.includes("sign"));
  assert.ok(pending.missing?.includes("withdrawal-route-required"));
  const restored = restart().resumeTimelineReplay(host, { operationId: "restore", replayId: replay.replayId, expectedVersion: step.version,
    resolution: { action: "reselect", r2Selection: { mode: "faithful", operationId: "original" } } });
  assert.equal(restored.pendingItems[0]!.kind, "signature_required");
  assert.equal(restored.review!.r2Engagements![0]!.dice.roll, event.dice.roll);
  const revise = (previous: typeof restored, request: string, operationId: string) => restart().resumeTimelineReplay(host, {
    operationId: request, replayId: replay.replayId, expectedVersion: previous.version,
    resolution: { action: "reselect", r2Selection: { mode: "faithful", operationId } },
  });
  const another = revise(restored, "different", "another");
  const again = revise(another, "back", "original");
  const stale = restored.pendingItems[0]!;
  assert.equal(again.review!.r2Engagements![0]!.dice.digest, restored.review!.r2Engagements![0]!.dice.digest);
  assert.notEqual(again.pendingItems[0]!.trialId, stale.trialId);
  assert.throws(() => restart().resumeTimelineReplay(host, { operationId: "stale", replayId: replay.replayId, expectedVersion: again.version,
    resolution: { action: "sign", trialId: stale.trialId, resultDigest: stale.resultDigest } }), { code: "REPLAY_STATE_CONFLICT" });
});
