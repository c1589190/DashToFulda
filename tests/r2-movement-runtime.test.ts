import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer } from "../src/mcp/http.js";
import { handoff } from "../src/care/handoff.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { addReport } from "../src/intelligence/operations.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import { initializeStore, readCurrentPointer } from "../src/storage/campaign-store.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { digestOf } from "../src/storage/digest.js";
import type { OrderAction } from "../src/orders/types.js";
import { campaignDynamicGround, r2CampaignRules, type R2CampaignRules } from "../src/simulation/r2-campaign-rules.js";
import { isSeatId } from "../src/model/types.js";
import { makeTempDir } from "./helpers.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "./r2-campaign-helpers.js";
import { a, b } from "./r2-isolated-helpers.js";
import { openTimelineRuntime, forkFromOpening, upgradeEnv } from "./timeline-helpers.js";
import { rangeV1, rangedPower } from '../src/simulation/r2-distance.js';
import { buildTimeline } from '../src/review/timeline.js';
import {openLiveBranch} from '../src/timeline/live-branch.js';
import {DecisionRuntimeService} from '../src/runtime/service.js';
import {listenViewerServer} from '../src/viewer/server.js';
import {findChromium,launchChromium} from './browser-helpers.js';

const pt = (lon: number, lat = 0) => ({ lon, lat });
const s = (seconds: number) => 16 + seconds / 3600;
const march = (parameters: OrderAction["parameters"], startHour?: number): OrderAction =>
  ({ actionId: "march-test", targetUnit: a, type: "move", parameters, startHour });
const guard: OrderAction = { actionId: "guard-test", targetUnit: b, type: "defend" };

async function setupMovementSample(options: { ranged?: boolean; report?: "own" | "late" | "hidden"; profile?: boolean; loop?: boolean } = {}) {
  const sample = createR2CampaignSample();
  const saveDir = makeTempDir("r2-route-campaign");
  let opening = structuredClone(sample.openingState);
  delete opening.intelligence;
  const selection = sample.service.getCombatRules(sample.host).selection!;
  const cfg = r2CampaignRules.parse(selection.rules.r2Campaign);
  cfg.deploymentSeconds = 0;
  if (options.ranged) {cfg.distanceModel='range-v1';cfg.engagementSeconds=900;}
  const access = (side: "blue" | "red") => cfg.lanes.find(row => row.access?.side === side)!.access;
  const lane = (id: string, from: ReturnType<typeof pt>, to: ReturnType<typeof pt>, durationSeconds: number,
    side: "blue" | "red" = "blue", exposurePoint?: ReturnType<typeof pt>): R2CampaignRules["lanes"][number] =>
    ({ id, from, to, durationSeconds, access: access(side), exposurePoint, passable: true });
  const start = pt(10), objective = pt(10.07), enemy = pt(10.05), waypoint = pt(10.04, 0.045);
  cfg.lanes.push(lane("short", start, objective, 60, "blue", enemy), lane("around-a", start, waypoint, 90),
    lane("around-b", waypoint, objective, 90), lane("opponent-only", start, objective, 40, "red"));
  if (options.profile) cfg.contactFireProfiles = { [a]: { rangeKm: 8, durationSeconds: 30 } };
  if (options.loop) {
    cfg.lanes.push(lane("depart", objective, pt(10.12), 120), lane("return", pt(10.12), pt(10.04), 120));
    const source = opening.formations.nodes.find(row => row.id === a)!;
    const target = opening.formations.nodes.find(row => row.id === b)!;
    Object.assign(target, { direct: structuredClone(source.direct), type: source.type, training: source.training });
    const dynamic = campaignDynamicGround.parse(selection.rules.dynamicGround);
    const equal: [number, number, number, 0, number, number] = [0, 1, 0, 0, 0, 0];
    dynamic.scene.scenes.plain.attack = equal;
    dynamic.scene.scenes.plain.defense = equal;
    dynamic.probability.baseDraw = 100;
    dynamic.effects.draw = [0, 0, 0, 0];
    selection.rules.dynamicGround = JSON.parse(JSON.stringify(dynamic));
  }
  if (options.report) opening = addReport(opening, {
    side: "blue", intelUnitId: "sim-r2-route-threat", identification: "full", observedAtHour: 16,
    description: "合成威胁", targetUnitIds: [b], linkKind: "true", estimatedPosition: { ...enemy, errorRadiusKm: 0.3 },
    recipients: [{ seat: options.report === "hidden" ? "blue:hq" : "blue:fulda", availableAtHour: options.report === "late" ? s(1800) : 16 }],
  }).state;
  selection.rules.r2Campaign = JSON.parse(JSON.stringify(cfg));
  opening.combatRules = writeCombatManifest(saveDir, selection);
  opening = syncUnitProjection(opening);
  initializeStore(saveDir, opening);
  const env = openTimelineRuntime({ saveDir, openingState: opening, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  const { host, service } = env;
  const seats = Object.keys(env.principals).filter(isSeatId);
  openR2Round(service, host, 16);
  for (const seat of seats) submitR2Order(service, env.principals[seat]!, seat, 16, "recon");
  publishR2Recon(service, host, 16);
  const refereeInput = { ...sample.referee(16), rules: selection.rules, rulesDigest: digestOf(selection.rules) };
  function run(blue: OrderAction, red: OrderAction = guard) {
    for (const seat of seats) submitR2Order(service, env.principals[seat]!, seat, 16, "orders", seat === "blue:fulda" ? blue : seat === "red:fulda" ? red : undefined);
    service.freezeOrders(host, { operationId: "freeze-movement" });
    return service.runTrial(host, { operationId: "trial-movement", refereeInput });
  }
  function result(attempt: ReturnType<typeof run>) {
    assert.equal(attempt.status, "completed", JSON.stringify({ status: attempt.status, missing: "missing" in attempt && attempt.missing }));
    return service.store.readTrial(16, attempt.trialId)!.result.r2!;
  }
  return { ...env, service, seats, refereeInput, objective, run, result };
}

test("正式 R2 按已送达威胁选路，多段实际耗时；指定优先、隐藏/未来报告不改路", async () => {
  for (const [report, fixed, expected] of [["own", false, ["around-a", "around-b"]], ["own", true, ["short"]],
    ["late", false, ["short"]], ["hidden", false, ["short"]]] as const) {
    const env = await setupMovementSample({ report });
    const round = env.result(env.run(march({ destination: env.objective, engagementAuthorization: "avoid", ...(fixed ? { routeLaneIds: ["short"] } : {}) })));
    const moves = round.movement.filter(row => row.deploymentId === a);
    assert.deepEqual([...new Set(moves.map(row => row.laneId))], expected);
    assert.equal(moves.reduce((sum, row) => sum + row.toSecond - row.fromSecond, 0), expected.length === 2 ? 180 : 60);
    assert.deepEqual(moves.at(-1)?.to, env.objective);
    assert.equal(round.engagements.length, 0);
    assert.equal(round.actions.find(row => row.actionId === guard.actionId)?.status, "executed");
    assert.equal(round.actions.find(row => row.actionId === "march-test")?.route?.source, fixed ? "specified" : "selected");
  }
  const delayed = await setupMovementSample({ report: "late" });
  const delayedResult = delayed.result(delayed.run(march({ destination: delayed.objective, engagementAuthorization: "avoid" }, s(3600))));
  assert.equal(delayedResult.movement[0]?.laneId, "short");
  assert.equal(delayedResult.movement[0]?.fromSecond, 17 * 3600);
  const forbidden = await setupMovementSample();
  const attempt = forbidden.run(march({ routeLaneIds: ["opponent-only"], destination: forbidden.objective }));
  assert.ok("missing" in attempt && Array.isArray(attempt.missing) && attempt.missing.includes("R2_ACTION_ROUTE_UNVERIFIED"));
  assert.equal(readCurrentPointer(forbidden.saveDir).hour, 16);
});

test('R2 预演区分接战授权无效与路线错误，提示可用值', async () => {
  const env = await setupMovementSample();
  const seat = 'blue:fulda', dm = env.principals[seat]!;
  const order = await env.service.submitCommandIntent(dm, {
    operationId: 'invalid-authorization', openingHour: 16, seat, stage: 'orders',
    candidate: { kind: 'command', units: [a], actions: [march({ destination: env.objective, engagementAuthorization: 'unknown' })] },
  });
  const preview = env.service.previewCommand(dm, { intentId: order.intentId, openingHour: 16 });
  assert.equal(preview.status, 'invalid');
  const issue = preview.errors.find(e => e.code === 'R2_ENGAGEMENT_AUTHORIZATION_INVALID');
  assert.match(issue?.message ?? '', /engagementAuthorization.*avoid.*self-defense.*screen.*active/);
  assert.equal(readCurrentPointer(env.saveDir).hour, 16);
});

test("正式 R2 的 8 km 检查只结算有依据的有限牵制；对方原令不免费停下", async () => {
  for (const [authorization, profile, fires] of [["screen", true, true], ["screen", false, false], ["active", true, true], ["self-defense", true, false]] as const) {
    const env = await setupMovementSample({ report: "own", profile });
    const blue = { actionId: "observe-test", targetUnit: a, type: authorization === "active" ? "attack" : "screen", parameters: { engagementAuthorization: authorization, contactFire: true } };
    const red = { actionId: "red-march-test", type: "move", targetUnit: b, parameters: { routeLaneIds: ["red-route-1"] } };
    const summary = env.result(env.run(blue, red));
    assert.equal(summary.engagements.length, 0);
    const own = summary.actions.find(row => row.deploymentId === a)!;
    assert.equal(!!own.disturbance?.length, fires);
    if (fires) {
      assert.equal(own.disturbance!.reduce((sum, row) => sum + row.toSecond - row.fromSecond, 0), 30);
      assert.ok(own.disturbance!.some(row => row.supply.some(flow => flow.consumed > 0)));
    }
    if (authorization === "screen" && !profile) assert.equal(own.contactNotes?.[0]?.reason, "R2_CONTACT_FIRE_PROFILE_REQUIRED");
    const redMove = summary.movement.filter(row => row.deploymentId === b);
    assert.equal(redMove.reduce((sum, row) => sum + row.toSecond - row.fromSecond, 0), 3600);
    assert.equal(redMove.at(-1)?.to.lon, 10.09);
  }
});

test('交互 RD100 先等骰，再逐窗恢复，拒绝越权和过期输入，已签复算不取新骰',async()=>{
  const env=await setupMovementSample({ranged:true,loop:true});
  const {service,host,saveDir}=env, openingHour=16;
  const status=()=>env.restart().diceStatus(host,openingHour);
  assert.equal(status().enabled,false);
  service.setInteractiveDice(host,{openingHour,enabled:true,operationId:'enable'});
  assert.throws(()=>service.diceStatus(env.principals['blue:fulda']!,16),{code:'PERMISSION_DENIED'});
  const first=env.run({...march({routeLaneIds:['short'],engagementAuthorization:'active'}),endHour:s(2700)});
  assert.equal(first.status,'awaiting_dice');
  const event=status().pending!;
  assert.equal(event.cells.reduce((a,b)=>a+b,0),100);
  assert.equal(status().results.length,0);
  assert.equal(service.store.readRound(16)!.trials.length,0);
  assert.throws(()=>service.signTrial(host,{operationId:'early'}));
  const input={operationId:'manual',openingHour,choice:{eventId:event.eventId,mode:'manual',roll:37}};
  for(const roll of [0,101,2.5,'1'])assert.throws(()=>service.submitDice(host,{...input,choice:{...input.choice,roll}}));
  assert.throws(()=>service.submitDice(env.principals['blue:fulda']!,input));
  const second=env.restart().submitDice(host,input);
  assert.equal(second.status,'awaiting_dice');
  assert.deepEqual(service.submitDice(host,input),second);
  assert.throws(()=>service.submitDice(host,{...input,operationId:'stale'}));
  assert.equal(status().results[0]?.roll,37);
  assert.notEqual(status().pending?.eventId,event.eventId);
  assert.equal(readCurrentPointer(saveDir).hour,16);
  const auto={operationId:'auto',openingHour,choice:{mode:'auto',eventId:status().pending!.eventId}};
  const done=service.submitDice(host,auto);
  assert.equal(done.status,'completed');
  const roll=status().results[1]!.roll;
  assert.ok(roll>=1 && roll<=100);
  env.restart().submitDice(host,auto);
  assert.equal(status().results[1]!.roll,roll);
  service.signTrial(host,{operationId:'sign-dice'});
  service.publishRound(host,{operationId:'publish-dice'});
  assert.equal(readCurrentPointer(saveDir).hour,20);
});

test('Chromium 候选分支续推：手动、自动、签署回写 H+24，正式仍 H+20',async t=>{
  if(!findChromium()||typeof WebSocket==='undefined')return t.skip('需要 Chromium 与 WebSocket');
  const env=await setupMovementSample({loop:true});
  const {service,host,saveDir}=env;
  env.result(env.run({actionId:'stand',targetUnit:a,type:'defend'}));
  service.signTrial(host,{operationId:'sign-old'});service.publishRound(host,{operationId:'publish-old'});
  upgradeEnv(env);
  const {branchId}=forkFromOpening(env),targetNodeId=service.listTimelineNodes(host).formal.headNodeId;
  const replay=service.startTimelineReplay(host,{branchId,targetNodeId,operationId:'range',r2Selections:[{openingHour:16,
    selection:{operationId:'range-h16',distanceModel:'range-v1'}}]});
  const p=replay.pendingItems[0]!;
  service.resumeTimelineReplay(host,{operationId:'sign-range',replayId:replay.replayId,
    resolution:{action:'sign',trialId:p.trialId,resultDigest:p.resultDigest}});
  const dir=openLiveBranch(saveDir,branchId),live=new DecisionRuntimeService({saveDir:dir,authorityRoot:saveDir});
  openR2Round(live,host,20);
  for(const seat of env.seats)submitR2Order(live,env.principals[seat]!,seat,20,'recon');
  publishR2Recon(live,host,20);
  for(const seat of env.seats)submitR2Order(live,env.principals[seat]!,seat,20,'orders',seat==='red:fulda'?guard:seat==='blue:fulda'?
    {...march({routeLaneIds:['short'],engagementAuthorization:'active'}),endHour:20.25+240/3600}:undefined);
  live.freezeOrders(host,{operationId:'freeze-next'});
  live.setInteractiveDice(host,{operationId:'manual-next',openingHour:20,enabled:true});
  const trial=live.runTrial(host,{operationId:'try-next',refereeInput:{...env.refereeInput,turn:20,targetTurn:24}});
  assert.equal(trial.status,'awaiting_dice');
  const viewer=await listenViewerServer({saveDir:dir,runtime:live,port:0});
  t.after(()=>{viewer.server.closeAllConnections();viewer.server.close()});
  assert.equal((await fetch(viewer.url+'api/interactive-dice')).status,403);
  const b=await launchChromium();t.after(()=>b.close());
  await b.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await b.waitFor(`document.querySelector('#dice-desk[open] #dice-auto')`,20000);
  await b.evaluate(`window.q=s=>document.querySelector(s);q('#dice-roll').value='42';q('#dice-roll').dispatchEvent(new Event('input'));q('#dice-submit').click()`);
  await b.waitFor(`q('#dice-desk strong').textContent.includes('第 2 骰')`,12000);
  assert.equal(live.diceStatus(host,20).results[0]!.roll,42);
  await b.viewport(420,770);
  await b.evaluate(`q('#dice-auto').click()`);
  await b.waitFor(`q('#dice-publish')`,12000);
  assert.equal(await b.evaluate(`!q('#timeline-pending') && !q('#tl-pending') && !q('#dice-roll') && !document.title.includes('待掷骰')`),true);
  assert.equal(live.diceStatus(host,20).results[1]!.mode,'auto');
  await b.evaluate(`window.confirm=()=>true;q('#dice-publish').click()`);
  await b.waitFor(`document.querySelector('#current-time')?.textContent==='H+24'`,18000);
  assert.equal(buildTimeline(saveDir,true,branchId).nodes.at(-1)?.hour,24);
  assert.equal(readCurrentPointer(saveDir).hour,20);
  assert.equal(openLiveBranch(saveDir,branchId),dir);
  assert.deepEqual(b.getExceptions(),[]);
});

test('临时距离表：严格边界、独立烈度、插值和防空隔离',()=>{
  assert.equal(rangeV1(9.999)?.direct,true);
  assert.equal(rangeV1(10)?.direct,false);
  assert.equal(rangeV1(20)?.intensity,0.02);
  assert.equal(rangeV1(30),undefined);
  const original={antiArmor:100,infantry:100,fireSupport:100,airDefense:100,breakthrough:100,defense:100};
  const scaled=rangedPower(original,rangeV1(9)!);
  assert.equal(scaled.fireSupport,77.5);
  assert.equal(scaled.airDefense,100);
  assert.equal(scaled.antiArmor,12.5);
  assert.equal(original.antiArmor,100);
});

test('距离接触：双方自卫在 10 km 内停止对峙，不发生交火或继续穿过',async()=>{
  const env=await setupMovementSample({ranged:true});
  const result=env.result(env.run(march({routeLaneIds:['short'],engagementAuthorization:'self-defense'})));
  assert.equal(result.engagements.length,0);
  assert.equal(result.movement.length,0);
  assert.equal(result.actions.find(row=>row.deploymentId===a)?.reason,'range-standoff');
});

test('旧线无报告不交火，分支绑定距离方案按原令签署，主持分支投影隔离',async()=>{
  const env=await setupMovementSample();
  const {service,host,saveDir}=env;
  assert.equal(env.result(env.run(march({routeLaneIds:['short'],engagementAuthorization:'active'}))).engagements.length,0);
  service.signTrial(host,{operationId:'old-sign'});
  service.publishRound(host,{operationId:'old-publish'});
  upgradeEnv(env);
  const {branchId}=forkFromOpening(env);
  const targetNodeId=service.listTimelineNodes(host).formal.headNodeId;
  const replay=service.startTimelineReplay(host,{branchId,targetNodeId,operationId:'range',r2Selections:[{openingHour:16,
    selection:{operationId:'range-h16',distanceModel:'range-v1'}}]});
  const pending=replay.pendingItems[0]!;
  assert.equal(pending.kind,'signature_required',pending.code);
  const e=replay.review!.r2Engagements![0]!;
  assert.ok(e.distance?.direct && e.distance.km>2 && e.fire.series && !e.fire.reportRef);
  assert.ok(e.contact.toSecond-e.contact.fromSecond<=900);
  const result=env.restart().resumeTimelineReplay(host,{operationId:'range-sign',replayId:replay.replayId,
    resolution:{action:'sign',trialId:pending.trialId,resultDigest:pending.resultDigest}});
  assert.equal(result.status,'completed');
  assert.throws(()=>buildTimeline(saveDir,false,branchId));
  assert.ok(buildTimeline(saveDir,true,branchId).nodes.at(-1)?.trace?.engagements[0]?.review?.distance);
  assert.equal(buildTimeline(saveDir,true).nodes.at(-1)?.trace?.engagements.length,0);
  assert.equal(service.listTimelineNodes(host).formal.headNodeId,targetNodeId);
});

test("正式 R2 近距接触区分已送达识别和自卫，签署发布不向对席泄露射击凭据", async () => {
  const env = await setupMovementSample({ report: "own" });
  const summary = env.result(env.run(march({ destination: env.objective, routeLaneIds: ["short"], engagementAuthorization: "active" })));
  assert.equal(summary.engagements.length, 1);
  assert.ok(summary.engagements[0]?.fire.reportRef);
  assert.ok(summary.actions.find(row => row.actionId === guard.actionId)?.encounters.length);
  env.service.signTrial(env.host, { operationId: "sign-movement" });
  env.service.publishRound(env.host, { operationId: "publish-movement" });
  const late = await setupMovementSample({ report: "late" });
  const lateResult = late.result(late.run(march({ routeLaneIds: ["blue-route-1"], engagementAuthorization: "active" })));
  assert.equal(lateResult.engagements.length, 1);
  assert.ok(lateResult.engagements[0]!.fire.knownSecond >= 16 * 3600 + 1800);
  const red = env.service.exportReport(env.principals["red:fulda"]!, { seat: "red:fulda", openingHour: 16 });
  assert.equal(red.r2Actions?.[0]?.actionId, "guard-test");
  assert.doesNotMatch(JSON.stringify(red.r2Actions), /march-test|reportRef|basisRef|resourceRef/);
  for (const [report, authorization] of [["own", "self-defense"], ["hidden", "active"], ["late", "active"]] as const) {
    const passive = await setupMovementSample({ report });
    const noFire = passive.result(passive.run(march({ destination: passive.objective, routeLaneIds: ["short"], engagementAuthorization: authorization })));
    assert.equal(noFire.engagements.length, 0);
  }
});

test("同一已送达报告在实际脱离后可再遇；连续贴近不重复建场", async () => {
  const env = await setupMovementSample({ report: "own", loop: true });
  const result = env.result(env.run(march({ routeLaneIds: ["short", "depart", "return"], engagementAuthorization: "active" })));
  assert.equal(result.engagements.length, 2);
  const [first, second] = result.engagements;
  assert.ok(first && second && first.fire.reportRef);
  assert.equal(second.fire.reportRef, first.fire.reportRef);
  assert.notEqual(second.fire.basisRef, first.fire.basisRef);
  assert.notEqual(second.dice.digest, first.dice.digest);
  assert.ok(second.fire.separation && second.fire.separation.atSecond > first.contact.toSecond && second.fire.separation.atSecond < second.fire.knownSecond);
  assert.ok(result.movement.some(row => row.laneId === "return"));
});

test("MCP 本席目的地简报、确认后进入试算；R2 授权席位交接包不含对席与裁判凭据", async t => {
  const env = await setupMovementSample({ report: "own" });
  const server = await listenMcpHttpServer({ service: env.service, port: 0 });
  t.after(async () => { server.server.closeAllConnections?.(); await server.close(); });
  const client = new Client({ name: "synthetic-r2-movement", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: {
    Authorization: `Bearer ${env.tokens["blue:fulda"]}`,
  } } });
  await client.connect(transport);
  t.after(() => client.close());
  const request = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const get = async (name: string, args: Record<string, unknown>) => {
    const packet = await request(name, args) as { isError?: boolean; content: Array<{ text: string }> };
    assert.ok(!packet.isError, packet.content[0]?.text);
    return JSON.parse(packet.content[0]!.text);
  };
  const power = await get('seat_combat_power', { seat: 'blue:fulda', deploymentId: a });
  assert.ok(power.rules.infantry > 0 && power.readiness.organization > 0);
  assert.doesNotMatch(JSON.stringify(power), /basis|override|depot|red-route|referee|reportRef/);
  assert.equal((await request('seat_combat_power', { seat: 'blue:fulda', deploymentId: b })).isError, true);
  assert.equal((await request('seat_combat_power', { seat: 'red:fulda', deploymentId: b })).isError, true);
  const rules = await get('rules_query', { seat: 'blue:fulda' });
  assert.deepEqual(rules.engagementAuthorization, ['avoid', 'self-defense', 'screen', 'active']);
  const own = await get("seat_briefing", { seat: "blue:fulda", stage: "orders" });
  assert.ok(own.movementOptions.find((row: { unitId: string }) => row.unitId === a)?.destinations.some((dest: { lon: number }) => dest.lon === env.objective.lon));
  assert.doesNotMatch(JSON.stringify(own.movementOptions), /opponent-only|red-route/);
  assert.equal((await request("seat_briefing", { seat: "red:fulda", stage: "orders" })).isError, true);
  const record = await get("action_record", { operationId: "mcp-movement-record", seat: "blue:fulda", stage: "orders",
    candidate: { kind: "command", units: [a], actions: [march({ destination: env.objective, engagementAuthorization: "avoid" })] } });
  const confirmed = await get("action_confirm", { operationId: "mcp-movement-confirm", intakeId: record.intakeId, expectedVersion: record.version });
  assert.equal(confirmed.status, "confirmed");
  for (const seat of env.seats) if (seat !== "blue:fulda") submitR2Order(env.service, env.principals[seat]!, seat, 16, "orders", seat === "red:fulda" ? guard : undefined);
  env.service.freezeOrders(env.host, { operationId: "mcp-freeze" });
  assert.equal(env.service.runTrial(env.host, { operationId: "mcp-trial", refereeInput: env.refereeInput }).status, "completed");
  env.service.signTrial(env.host, { operationId: "mcp-sign" });
  env.service.publishRound(env.host, { operationId: "mcp-publish" });
  const report = await get("report_export", { openingHour: 16, seat: "blue:fulda" });
  assert.equal(report.r2Actions[0].route.source, "selected");
  assert.equal((await request("report_export", { seat: "blue:fulda", openingHour: 16, expectedDigest: "a".repeat(64) })).isError, true);
  const scope = { kind: "seat", seat: "blue:fulda", recipient: env.principals["blue:fulda"]!.participantId } as const;
  await assert.rejects(handoff(env.saveDir, env.tokens["blue:fulda"]!, scope), /HOST_REQUIRED/);
  await assert.rejects(handoff(env.saveDir, env.tokens.host!, { ...scope, seat: "red:fulda" }), /RECIPIENT_DENIED/);
  await assert.rejects(handoff(env.saveDir, env.tokens.host!, { kind: "public", recipient: "public", reportId: "no-public-projection" }), /NO_REPORT/);
  const { approval } = await handoff(env.saveDir, env.tokens.host!, scope);
  const target = join(makeTempDir("r2-seat-package"), "package");
  await handoff(env.saveDir, env.tokens.host!, scope, undefined, { target, approval: approval! });
  const data = readFileSync(join(target, "data", "seat.json"), "utf8");
  assert.doesNotMatch(data, /guard-test|red-route|reportRef|basisRef|rulesDigest/);
  assert.deepEqual(JSON.parse(data).actions, report.r2Actions);
});
