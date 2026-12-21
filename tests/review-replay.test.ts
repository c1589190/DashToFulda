import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReplay, checkReplayResult, reviewEvents } from '../src/runtime/review-replay.js';
import type { RefereeInput, TrialResult } from '../src/simulation/types.js';

function referee(): RefereeInput {
  return {
    turn:0,targetTurn:4,synthetic:true,air:{shares:[]},strikes:[],
    ground:{movements:[{unitId:'m',startHour:1,endHour:2,to:{lat:50,lon:10}}],
      engagements:[{id:'fight',attackerUnit:'a',defenderUnit:'d',theater:'fulda',startHour:2,endHour:3}]},
    r1:{events:[{eventId:'first',type:'effect',dice:[2,4],payload:{value:1}},
      {eventId:'second',type:'effect',dependencies:['first'],payload:{value:2}}]},
  };
}

test('局部重裁只开放勾选的裁定，不允许捎带全局字段、其他事件或改骰',()=>{
  const old = referee();
  assert.deepEqual(reviewEvents(old).map(e=>e.id),['move:m:1','fight','first','second']);
  const edited = structuredClone(old);
  edited.r1!.events![0]!.payload!.value = 3;
  checkReplay(old,edited,'local',['first']);
  for (const ids of [[],['missing'],['first','first']]) {
    assert.throws(()=>checkReplay(old,edited,'local',ids),{code:'INVALID_RUNTIME_INPUT'});
  }
  edited.r1!.events![0]!.dice = [6,6];
  assert.throws(()=>checkReplay(old,edited,'local',['first']),{code:'ORIGINAL_DICE_MISMATCH'});
  assert.throws(()=>checkReplay(old,edited,'full',[]),{code:'ORIGINAL_DICE_MISMATCH'});
  edited.r1!.events![0]!.dice = [2,4];
  edited.ground.engagements[0]!.baseLossRate = .1;
  assert.throws(()=>checkReplay(old,edited,'local',['first']),{code:'STALE_DEPENDENCY'});
  checkReplay(old,edited,'local',['first','fight']);
  checkReplay(old,edited,'full',[]);
  edited.air.weather = 'bad';
  assert.throws(()=>checkReplay(old,edited,'local',['first','fight']),{code:'STALE_DEPENDENCY'});
  checkReplay(old,edited,'full',[]);
  assert.throws(()=>checkReplay(old,{...edited,targetTurn:8},'full',[]),{code:'STALE_DEPENDENCY'});
  assert.throws(()=>checkReplay(old,{...edited,rulesVersion:'other'},'full',[]),{code:'STALE_DEPENDENCY'});
  assert.deepEqual(old,referee());
});

test('交战与 R1 同号须分别选择，不能借重裁另立原骰用途',()=>{
  const old = referee();
  old.ground.engagements[0]!.id = 'first';
  const edited = structuredClone(old);
  edited.ground.engagements[0]!.outcome = 'new';
  assert.throws(()=>checkReplay(old,edited,'local',['event:first']),{code:'STALE_DEPENDENCY'});
  checkReplay(old,edited,'local',['fight:first']);
  edited.r1!.events![0]!.dicePurpose = 'another';
  assert.throws(()=>checkReplay(old,edited,'local',['fight:first','event:first']),{code:'ORIGINAL_DICE_MISMATCH'});
});

function trial(): TrialResult {
  return {openingHour:0,openingDigest:'opening',ordersDigest:'orders',candidateState:{},
    phases:[{outcome:{shares:[]}},{outcome:{movements:[],engagements:[
      {id:'early',attackerUnit:'x',startHour:0},
      {id:'fight',attackerUnit:'x',startHour:1},
      {id:'later',attackerUnit:'x',startHour:2},
      {id:'remote',attackerUnit:'z',startHour:3},
    ]}},{outcome:{strikes:[]}}],
    r1:{events:[{eventId:'first'},{eventId:'second'},{eventId:'third'}],
      replay:{dependencies:{second:['first'],third:['second']}},
      dice:[{eventId:'first',purpose:'loss',dice:[2,4]}]},
  } as unknown as TrialResult;
}

test('局部重算允许传递依赖和同单位后续事件变化，保护先前、无关事件及原骰',()=>{
  const old = trial(), next = trial();
  next.r1!.events[2]!.status = 'changed';
  next.phases[1].outcome.engagements[2]!.result = 'changed';
  checkReplayResult(old,next,'local',['first','fight']);
  for (const i of [0,3]) {
    const extra = structuredClone(next);
    extra.phases[1].outcome.engagements[i]!.result = 'changed';
    assert.throws(()=>checkReplayResult(old,extra,'local',['first','fight']),{code:'STALE_DEPENDENCY'});
    checkReplayResult(old,extra,'full',[]);
  }
  next.r1!.dice[0]!.dice = [3,3];
  for (const scope of ['local','full'] as const) {
    assert.throws(()=>checkReplayResult(old,next,scope,['first','fight']),{code:'ORIGINAL_DICE_MISMATCH'});
  }
  next.openingDigest = 'foreign';
  assert.throws(()=>checkReplayResult(old,next,'full',[]),{code:'STALE_DEPENDENCY'});
});
