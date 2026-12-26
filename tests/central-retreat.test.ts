import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, readStartup } from '../src/config/startup.js';
import { activeSeats } from '../src/model/types.js';
import { projectR2Receipts } from '../src/review/r2-projection.js';
import { loadOfficialState } from '../src/runtime/core.js';
import { ensureDecisionRuntimeHost } from '../src/runtime/service.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';
import { planRetreat, retreatLegs } from '../src/simulation/r2-retreat.js';
import { r2PointAt, r2RangeWindow } from '../src/simulation/r2-contacts.js';
import { digestOf } from '../src/storage/digest.js';
import { makeTempDir } from './helpers.js';
import { openR2Round, publishR2Recon, submitR2Order } from './r2-campaign-helpers.js';

const defaults = readStartup('config/central.json');
const central = r2CampaignRules.parse(defaults.combatRules!.rules.r2Campaign);
test('中央战区枢纽：逐段中途可撤，锁定图集成本，缺秒数或退点不属于本方路网拒绝加载', async () => {
  const {costFactor} = await import(new URL('../../scripts/central-retreat.mjs',import.meta.url).href);
  const plain = {slopeDegrees:0,forest:false};
  assert.ok(costFactor(plain,3)<costFactor(plain,1) && costFactor(plain,1)<costFactor(plain,0));
  assert.ok(costFactor({slopeDegrees:10,forest:true},1)>costFactor(plain,1));
  const retreat = central.retreat!;
  assert.equal(retreat.hubs.length,6);
  for (const lane of central.lanes.filter(l=>!l.withdrawalFor)) {
    const midpoint = { lon:(lane.from.lon+lane.to.lon)/2,lat:(lane.from.lat+lane.to.lat)/2 };
    const plan = planRetreat(central,lane.access!.side,midpoint)!;
    assert.ok(plan.seconds>0 && retreat.hubs.some(h=>h.id===plan.hubId && h.side===lane.access!.side));
  }
  const bad = structuredClone(central);
  delete bad.retreat!.seconds[bad.lanes[0]!.id];
  assert.equal(r2CampaignRules.safeParse(bad).success,false);
  bad.retreat = structuredClone(retreat);
  bad.retreat.hubs[0]!.point = {lon:0,lat:0};
  assert.equal(r2CampaignRules.safeParse(bad).success,false);
});

test('距离版溃退：距接触边界仅 5 米时，按实际纬度复核最后接触秒和首次脱离秒',()=>{
  const origins=new Map(central.lanes.filter(l=>l.access!.side==='red').map(l=>[JSON.stringify(l.from),l.from]));
  for(const origin of origins.values()) {
    const center={lon:origin.lon+9.995/(Math.PI*6371/180*Math.cos(origin.lat*Math.PI/180)),lat:origin.lat};
    const plan=planRetreat(central,'red',origin,{rout:[{center,radiusKm:10}]})!;
    const last=retreatLegs(central,'red',plan,0).at(-1)!.path;
    for(const second of [plan.seconds-1,plan.seconds]) {
      const location=r2PointAt(last,second),unit={from:location,to:location,fromSecond:0,toSecond:1};
      assert.equal(!!r2RangeWindow(unit,{...unit,from:center,to:center},unit,10,false),second<plan.seconds);
    }
  }
});

for (const v3 of [true,false]) test(`中央战区 ${v3?'V3':'range-v1'}：主动机动途中决定性失败，按冻结原骰签署、发布和重载`,t=>{
  const root=makeTempDir('central-retreat'),saveDir=join(root,'game'),file=join(root,'config.json');
  if(v3)writeFileSync(file,execFileSync(process.execPath,['scripts/build-central.mjs','--ground-fronts-v3','--stdout']));
  const config=v3?readStartup(file):defaults;
  const rules=config.combatRules!.rules, network=r2CampaignRules.parse(rules.r2Campaign);
  assert.deepEqual(network.retreat,central.retreat);
  openGame(config,saveDir);
  const state=loadOfficialState(saveDir);
  const hostToken=randomUUID(), service=ensureDecisionRuntimeHost({saveDir,hostToken}), host=service.authenticate(hostToken);
  const players=activeSeats(state.formations).map(seat=>{
    const credential=randomUUID();
    service.assignParticipant(host,{seat,role:'dm',participantId:randomUUID(),credential,displayName:seat,kind:'human',operationId:`assign-${seat}`});
    return {seat,principal:service.authenticate(credential)};
  });
  const red='WP-39GMRD',blue='NATO-11ACR';
  openR2Round(service,host,0);
  for(const {seat,principal} of players)submitR2Order(service,principal,seat,0,'recon');
  publishR2Recon(service,host,0);
  for(const {seat,principal} of players){
    const move=seat==='red:fulda';
    const brief=service.getSeatBriefing(principal,{seat,stage:'orders'});
    const option=brief.movementOptions!.find(o=>o.unitId===(move?red:blue))!;
    assert.deepEqual(option.retreat!.hubs.map(h=>h.id),network.retreat!.hubs.filter(h=>seat.startsWith(h.side)).map(h=>h.id));
    const destination=option.destinations.sort((a,b)=>Math.hypot(a.lon-9.67,a.lat-50.52)-Math.hypot(b.lon-9.67,b.lat-50.52))[0];
    submitR2Order(service,principal,seat,0,'orders',move?
      {actionId:'advance',type:'move',targetUnit:red,parameters:{destination,engagementAuthorization:'active'}}:
      {actionId:'defend',type:'defend',targetUnit:blue,parameters:{engagementAuthorization:'self-defense'}});
  }
  service.freezeOrders(host,{operationId:'freeze'});
  service.setInteractiveDice(host,{operationId:'enable-dice',openingHour:0,enabled:true});
  const trialAt=(turn:number)=>service.runTrial(host,{operationId:`test-${turn}`,refereeInput:{turn,targetTurn:turn+4,synthetic:false,rulesVersion:'R2',rulesDigest:digestOf(rules),rules,
    air:{adjudication:{superiority:{fulda:'contested',northag:'contested'},availableSorties:{blue:0,red:0}},shares:[]},ground:{movements:[],engagements:[]},strikes:[]}});
  const trial=trialAt(0);
  assert.equal(trial.status,'awaiting_dice');
  const event=service.diceStatus(host,0).pending!,roll=v3?92:100;
  const done=service.submitDice(host,{operationId:'decisive',openingHour:0,choice:{eventId:event.eventId,mode:'manual',roll}});
  assert.equal(done.status,'completed',JSON.stringify(done));
  const result=service.store.readTrial(0,done.trialId)!.result, fight=result.r2!.engagements[0]!;
  assert.equal(fight.dice.roll,roll);
  assert.equal(fight.effects.outcome,'b-decisive');
  assert.equal(fight.effects.reviewable,true);
  const motion=fight.effects.motion.a,plan=motion.retreat!;
  assert.equal(plan.kind,'hub');
  assert.equal(network.lanes.some(l=>l.from.lon===plan.origin.lon && l.from.lat===plan.origin.lat),false);
  assert.deepEqual(result.r2!.movement.filter(m=>m.deploymentId===red && m.fromSecond>=fight.contact.toSecond)[0]!.from,plan.origin);
  assert.equal(motion.ended-fight.contact.toSecond,Math.min(14400-fight.contact.toSecond,plan.seconds));
  assert.equal(loadOfficialState(saveDir).hour,0);
  service.signTrial(host,{operationId:'sign'});
  service.publishRound(host,{operationId:'publish'});
  assert.equal(openGame(config,saveDir).hour,4);
  const reloaded=loadOfficialState(saveDir);
  assert.deepEqual(reloaded.units[red]!.location,motion.position);
  assert.deepEqual(reloaded.r2PendingWithdrawals,result.candidateState.r2PendingWithdrawals);
  const own=projectR2Receipts(result.r2!,'red:fulda')[0]!.retreats![0]!;
  assert.equal(own.hubId,plan.hubId);
  assert.doesNotMatch(JSON.stringify(own),/laneIds|disengagingFrom|NATO|diceDigest/);
  assert.equal(projectR2Receipts(result.r2!,'blue:fulda')[0]!.retreats,undefined);
  if(!v3){
    const pending=reloaded.r2PendingWithdrawals![0]!;
    openR2Round(service,host,4);
    for(const {seat,principal} of players)submitR2Order(service,principal,seat,4,'recon');
    publishR2Recon(service,host,4);
    for(const {seat,principal} of players){
      const brief=service.getSeatBriefing(principal,{seat,stage:'orders'});
      const due=brief.movementOptions!.flatMap(o=>o.retreat?.pending?[o.retreat.pending]:[]);
      if(seat==='red:fulda')assert.equal(due[0]!.remainingSeconds,plan.seconds-pending.elapsed);
      else assert.equal(due.length,0);
      submitR2Order(service,principal,seat,4,'orders',seat==='red:fulda'?{actionId:'guard',targetUnit:red,type:'defend'}:undefined);
    }
    service.freezeOrders(host,{operationId:'freeze-next'});
    const next=trialAt(4);
    assert.equal(next.status,'completed',JSON.stringify(next));
    const second=service.store.readTrial(4,next.trialId)!.result;
    assert.equal(second.r2!.engagements.length,0);
    assert.equal(second.r2!.withdrawals![0]!.diceDigest,fight.dice.digest);
    assert.equal(projectR2Receipts(second.r2!,'red:fulda')[0]!.retreats![0]!.seconds,plan.seconds-pending.elapsed);
    service.signTrial(host,{operationId:'sign-next'});
    service.publishRound(host,{operationId:'publish-next'});
    assert.equal(openGame(config,saveDir).hour,8);
    const after=loadOfficialState(saveDir);
    assert.equal(after.r2PendingWithdrawals,undefined);
    assert.deepEqual(after.units[red]!.location,network.retreat!.hubs.find(h=>h.id===plan.hubId)!.point);
  }
  t.diagnostic(JSON.stringify({roll,hub:plan.hubId,seconds:plan.seconds,elapsed:motion.ended-fight.contact.toSecond,status:motion.status}));
});
