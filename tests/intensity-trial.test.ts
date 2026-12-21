import test from 'node:test';
import assert from 'node:assert/strict';
import {setupRuntime,prepareFrozenRound0} from './runtime-helpers.js';
import {mobilizationReferee} from './mobilization-helpers.js';
import type {Principal} from '../src/runtime/types.js';

test('八席主裁缺档退回、重大分歧、真人指定烈度重裁与结果核验',()=>{
  const env=setupRuntime('intensity-trial',{south:true});
  prepareFrozenRound0(env);
  const {service,host}=env, reviewer=env.principals.gm2!;
  let seq=0;
  function act(p:Principal,action:string,fields:Record<string,unknown>) {
    return service.reviewAct(p,{operationId:`op-${++seq}`,expectedVersion:service.reviewGet(p).version,openingHour:0,action,...fields});
  }
  act(host,'start',{judgeId:host.participantId,reviewerId:reviewer.participantId});
  act(reviewer,'seal',{prediction:'预计仅有短暂接触',checks:service.reviewGet(reviewer).orders.map(o=>({id:o.id,note:'逐条核对',intensity:'low'}))});
  const ref=mobilizationReferee(env.scenario.openingState);
  const attackerUnit='red-1st-armor',defenderUnit='blue-11acr';
  Object.assign(ref.r1!,{unitProfiles:Object.fromEntries([attackerUnit,defenderUnit].map(id=>[id,{initialCombatPower:100,morale:'high'}]))});
  const fight:typeof ref.ground.engagements[number]={id:'E1',attackerUnit,defenderUnit,theater:'fulda',shareIds:[],startHour:1,endHour:3,
    baseLossRate:.1,attackerExposure:{personnel:100},defenderExposure:{personnel:100},dice:[3,4],terrain:'clear',outcome:'encounter',locationsHeld:true};
  ref.ground.engagements=[fight];
  const trial=()=>service.runTrial(host,{operationId:`try-${++seq}`,refereeInput:ref});
  assert.equal(trial().status,'needs_ruling');
  fight.intensity={level:'high',reason:'两批连续接触'};
  assert.equal(trial().status,'completed');
  const first=service.reviewGet(reviewer);
  assert.ok(first.stage==='review');
  assert.ok(first.intensityRows![0]!.flags.includes('重大烈度分歧'));
  assert.throws(()=>act(reviewer,'review',{issues:[]}));
  act(host,'revise',{scope:'local',eventIds:['E1'],reason:'核对投入',intensityOverrides:[{eventId:'E1',segmentId:'E1:whole',level:'normal'}]});
  assert.throws(trial,{code:'STALE_DEPENDENCY'});
  fight.intensity={level:'normal',reason:'重新核对到场时间'};
  assert.equal(trial().status,'completed');
  const second=service.reviewGet(reviewer);
  assert.ok(second.stage==='review');
  assert.deepEqual(second.intensityRows![0]!.sides.map(s=>[s.baselinePersonnel,s.personnel]),[[10,12],[10,12]]);
  act(reviewer,'review',{issues:[]});
  assert.equal(service.reviewGet(host).stage,'ready');
});
