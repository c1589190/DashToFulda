import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readStartup,openGame} from '../src/config/startup.js';
import {loadOfficialState} from '../src/runtime/core.js';
import {ensureDecisionRuntimeHost} from '../src/runtime/service.js';
import {activeSeats} from '../src/model/types.js';
import {digestOf} from '../src/storage/digest.js';
import {determineControl} from '../src/simulation/victory.js';
import {r2CampaignRules} from '../src/simulation/r2-campaign-rules.js';
import {makeTempDir} from './helpers.js';
import {openR2Round,submitR2Order,publishR2Recon} from './r2-campaign-helpers.js';
import {buildTimeline} from '../src/review/timeline.js';
import {randomUUID} from 'node:crypto';
import {resumeLanes} from '../src/simulation/r2-campaign-route.js';
import {publicDocuments} from '../src/runtime/agent-library.js';
import {asTrialError} from '../src/simulation/phase-runner.js';
import {TacticUnavailable} from '../src/tactics/budget.js';

test('中央战区：半途续行只用原通路剩余时长，战术不可执行时保留原因',()=>{
  const rules=readStartup('config/central.json').combatRules!.rules;
  const lane=r2CampaignRules.parse(rules.r2Campaign).lanes[0]!;
  const midpoint={lon:(lane.from.lon+lane.to.lon)/2,lat:(lane.from.lat+lane.to.lat)/2};
  const resumed=resumeLanes([lane],midpoint)[0]!;
  assert.deepEqual(resumed.from,midpoint);
  assert.ok(Math.abs(resumed.durationSeconds-lane.durationSeconds/2)<=0.5);
  assert.equal(resumed.id,lane.id);
  assert.equal(resumeLanes([lane],{...midpoint,lat:midpoint.lat+0.01})[0],lane);
  const blocked=asTrialError(new TacticUnavailable('capacity'),'3B');
  assert.equal(blocked.code,'NEEDS_RULING');
  assert.match(JSON.stringify(blocked),/R2_TACTIC_CAPACITY/);
});

test('文档库仅允许公开编号，拒绝角色指令和任意路径',()=>{
  assert.ok(publicDocuments({id:'tactics'})[0]?.content);
  for(const id of ['../config/startup','dm','ga','gm','__proto__']) assert.throws(()=>publicDocuments({id}));
});

test('双席 GA 逐行动补全，保留 DM 明示与原有战术，缺项不得静默转自卫',async()=>{
  const {defaultRequests,applyDefaults}=await import(new URL('../../scripts/fulda-review.mjs',import.meta.url).href);
  const candidate={actions:[
    {actionId:'one',parameters:{engagementAuthorization:'avoid',tacticBinding:{source:'balanced'}}},
    {actionId:'two',parameters:{tacticSelection:{preset:'preserve'}}},
    {actionId:'three',parameters:{engagementAuthorization:'active',tacticBinding:{source:'superior'}}},
  ]};
  const before=structuredClone(candidate);
  assert.deepEqual(defaultRequests(candidate),[{actionId:'one',fields:['preset']},{actionId:'two',fields:['engagementAuthorization']}]);
  const decisions=[{actionId:'two',engagementAuthorization:'active',reason:'任务判断'},
    {actionId:'one',preset:'balanced',engagementAuthorization:'active',reason:'保留战力'}];
  assert.throws(()=>applyDefaults(candidate,[],['balanced']),/INCOMPLETE/);
  assert.throws(()=>applyDefaults(candidate,decisions,[]),/PRESET_REQUIRED/);
  assert.deepEqual(candidate,before);
  applyDefaults(candidate,decisions,['balanced']);
  assert.deepEqual(candidate.actions[0]!.parameters,{engagementAuthorization:'avoid',tacticSelection:{preset:'balanced'}});
  assert.deepEqual(candidate.actions[1]!.parameters,{engagementAuthorization:'active',tacticSelection:{preset:'preserve'}});
  assert.deepEqual(candidate.actions[2],before.actions[2]);
  assert.deepEqual(defaultRequests(candidate),[]);
});

test('双席续推：H+4 初稿使用本轮时窗，旧轮命令不得沿用',async()=>{
  const {supplement}=await import(new URL('../../scripts/fulda-review.mjs',import.meta.url).href);
  const location={lon:10,lat:51};
  const context={openingHour:4,decisionHour:4.25,targetHour:8,units:[{id:'a',location}]};
  const recon=supplement(context,'recon',{kind:'recon',method:'point-observation',force:{unitIds:['a']},
    area:{kind:'circle',center:location,radiusKm:1}}).candidate;
  assert.deepEqual(recon.constraints,{startHour:4,endHour:4.25,returnRequired:true});
  const order={kind:'command',units:['a'],actions:[{actionId:'a1',type:'defend',targetUnit:'a'}]};
  const action=supplement(context,'orders',order).candidate.actions[0];
  assert.equal(action.startHour,4.25);
  assert.equal(action.endHour,8);
  assert.throws(()=>supplement(context,'orders',{...order,actions:[{...action,startHour:0.25,endHour:4}]}),/CHECK_TIME/);
});

test('中央战区：双席、城市胜负、六维交战、发布重载',()=>{
  const config=readStartup('config/central.json');
  const saveDir=join(makeTempDir('central-sector'),'game');
  openGame(config,saveDir);
  const state=loadOfficialState(saveDir);
  const seats=activeSeats(state.formations);
  assert.deepEqual(seats,['blue:fulda','red:fulda']);
  assert.equal(Object.keys(state.units).length,26);
  const rules=config.combatRules!.rules;
  const city=r2CampaignRules.parse(rules.r2Campaign).cityControl!;
  const copy=structuredClone(state);
  const blue='NATO-11ACR',red='WP-39GMRD';
  assert.equal(determineControl(copy,city,4),undefined);
  copy.units[blue]!.location=city.cities[1]!.point;
  assert.equal(determineControl(copy,city,4)?.winner,'blue');
  copy.units[red]!.location=city.cities[1]!.point;
  assert.equal(determineControl(copy,city,4),undefined);
  copy.units[red]!.location=city.cities[0]!.point;
  assert.equal(determineControl(copy,city,4)?.winner,'draw');
  const hostToken=randomUUID();
  const service=ensureDecisionRuntimeHost({saveDir,hostToken});
  const host=service.authenticate(hostToken);
  const players=seats.map(seat=>{
    const credential=randomUUID();
    service.assignParticipant(host,{seat,role:'dm',participantId:randomUUID(),credential,displayName:seat,kind:'human',operationId:`assign-${seat}`});
    return {seat,principal:service.authenticate(credential)};
  });
  openR2Round(service,host,0);
  for(const {seat,principal} of players) submitR2Order(service,principal,seat,0,'recon');
  publishR2Recon(service,host,0);
  for(const {seat,principal} of players) submitR2Order(service,principal,seat,0,'orders',seat==='red:fulda'?
    {actionId:'advance',type:'move',targetUnit:red,parameters:{destination:state.units[blue]!.location,engagementAuthorization:'active'}}:
    {actionId:'defend',type:'defend',targetUnit:blue,parameters:{engagementAuthorization:'self-defense'}});
  service.freezeOrders(host,{operationId:'freeze'});
  // 发布回归只覆盖可审签的有限战果；大胜后缺撤退路线的阻断由 r2-aftermath 另测。
  service.setInteractiveDice(host,{operationId:'enable-dice',openingHour:0,enabled:true});
  let trial=service.runTrial(host,{operationId:'test',refereeInput:{turn:0,targetTurn:4,synthetic:false,rulesVersion:'R2',rulesDigest:digestOf(rules),rules,
    air:{adjudication:{superiority:{fulda:'contested',northag:'contested'},availableSorties:{blue:0,red:0}},shares:[]},ground:{movements:[],engagements:[]},strikes:[]}});
  while(trial.status==='awaiting_dice'){
    const event=service.diceStatus(host,0).pending!;
    assert.ok(event.number<=16 && event.cells[1]!>0);
    trial=service.submitDice(host,{operationId:`example-${event.number}`,openingHour:0,
      choice:{eventId:event.eventId,mode:'manual',roll:event.cells[0]!+1}});
  }
  assert.equal(trial.status,'completed',JSON.stringify(trial));
  const result=service.store.readTrial(0,trial.trialId)!.result;
  assert.equal(result.r2?.distanceModel,'range-v1');
  assert.ok(result.r2.engagements.length>0);
  assert.equal(new Set(result.r2.engagements.map(e=>e.fire.series)).size,1);
  assert.ok(result.r2.engagements.every(e=>e.distance?.direct && e.contact.toSecond-e.contact.fromSecond<=900));
  assert.equal(result.combatAdjudication?.synthetic,false);
  service.signTrial(host,{operationId:'sign'});
  service.publishRound(host,{operationId:'publish'});
  assert.equal(openGame(config,saveDir).hour,4);
  const review=buildTimeline(saveDir).nodes.at(-1)?.trace?.engagements[0]?.review;
  assert.equal(review?.cells.reduce((a,b)=>a+b,0),100);
  assert.equal(review?.forces,undefined);
  const detail=buildTimeline(saveDir,true).nodes.at(-1)?.trace?.engagements[0]!;
  assert.equal(detail.site?.name,'接战双方位置中点');
  assert.equal(detail.review?.forces?.length,2);
  for(const f of detail.review!.forces!) {
    assert.ok(f.strength!.personnel>=f.shares && f.shares>0);
    assert.ok(f.strength!.operable>=f.strength!.committed);
    assert.equal(Object.keys(f.result).length,6);
  }
});
