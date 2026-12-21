import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoundWorkFile } from '../src/runtime/work-types.js';
import type { RefereeInput, TrialResult } from '../src/simulation/types.js';
import { checkIntensityOverrides, intensityRows, MAJOR_DISAGREEMENT, validateOverrides } from '../src/runtime/review-intensity.js';
import { reviewAct } from '../src/runtime/review.js';
import { computeResultDigest } from '../src/simulation/signing.js';
import { digestOf } from '../src/storage/digest.js';
import type { RunContext } from '../src/runtime/core.js';

function fixture() {
  const round={
    frozenOrders:{decisions:{
      'red:south':{candidateId:'R',units:['A']},
      'blue:south':{candidateId:'B',units:[],actions:[{targetUnitIds:['B']}]},
      'red:northag':{candidateId:'N',units:['C']},
    }},
    review:{blind:{checks:[{id:'R',intensity:'low'},{id:'B',intensity:'normal'},{id:'N',intensity:'extreme'}]}},
  } as unknown as RoundWorkFile;
  const input={ground:{engagements:[{id:'E1'}]},r1:{events:[{eventId:'E1'}]}} as unknown as RefereeInput;
  const lossSegments=['red','blue'].map(side=>({segmentId:'seg',side,baseRate:.1,loss:{personnel:20},
    intensity:{level:'extreme',reason:'持续交战',source:'explicit',multiplier:2,flags:['复核'],baselinePersonnel:10,factor:.2}}));
  const result={phases:[{}, {outcome:{engagements:[{id:'E1',attackerUnit:'A',defenderUnit:'B',lossSegments}]}}]} as unknown as TrialResult;
  return {round,input,result,lossSegments};
}

test('按参战单位关联盲审预判，忽略无关命令，精确合并双方交战段',()=>{
  const {round,input,result,lossSegments}=fixture();
  const [row]=intensityRows(round,result,input);
  assert.equal(row.eventId,'fight:E1');
  assert.deepEqual(row.suggestedLevels,['low','normal']);
  assert.deepEqual(row.flags,['复核',MAJOR_DISAGREEMENT]);
  assert.deepEqual(row.sides.map(s=>s.personnel),[20,20]);
  assert.deepEqual(row.sides.map(s=>s.baselinePersonnel),[10,10]);
  round.review!.blind!.checks[1].intensity='high';
  assert.deepEqual(intensityRows(round,result,input)[0].flags,['复核']);
  delete round.review!.blind;
  assert.deepEqual(intensityRows(round,result,input)[0].flags,['复核']);
  lossSegments.splice(0);
  assert.deepEqual(intensityRows(round,result,input),[]);
});

test('重裁烈度的事件、分段、选择范围均受限，重放结果不得遗漏或擅改指定档位',()=>{
  const {round,input,result,lossSegments}=fixture();
  const rows=intensityRows(round,result,input);
  const override={eventId:'fight:E1',segmentId:'seg',level:'extreme' as const};
  const eventIds=[override.eventId];
  validateOverrides('local',eventIds,[override],rows);
  assert.throws(()=>validateOverrides('full',eventIds,[override],rows));
  assert.throws(()=>validateOverrides('local',['event:E1'],[override],rows));
  assert.throws(()=>validateOverrides('local',eventIds,[override,override],rows));
  assert.throws(()=>validateOverrides('local',eventIds,[{...override,segmentId:'other'}],rows));
  round.review!.revision={sourceTrialId:'test',scope:'local',reason:'复核',eventIds,intensityOverrides:[override]};
  checkIntensityOverrides(round,result,input);
  for(const s of lossSegments) s.intensity.level='normal';
  assert.throws(()=>checkIntensityOverrides(round,result,input),{code:'STALE_DEPENDENCY'});
  lossSegments.splice(0);
  assert.throws(()=>checkIntensityOverrides(round,result,input),{code:'STALE_DEPENDENCY'});
});

test('重大烈度分歧须逐事件异议，不能仅交整轮问题或空审查',()=>{
  const {round,input,result}=fixture();
  const ids=['judge','reviewer'];
  const ctx={
    campaign:{participants:Object.fromEntries(ids.map(id=>[id,{id,status:'active'}])),
      appointments:ids.map(participantId=>({participantId,role:'gm',status:'active'})),delegations:[]},
    auth:{participant:{id:'reviewer'}},
    deps:{now:()=>new Date(0).toISOString(),store:{readTrial:()=>({result,refereeInput:input,frozenOrdersDigest:'frozen'})}},
  } as unknown as RunContext;
  Object.assign(round.review!,{stage:'review',judgeId:ids[0],reviewerId:ids[1],trace:[],trialId:'v1'});
  round.frozenOrders!.digest='frozen';
  round.version=3;
  round.trials=[{trialId:'v1',status:'completed',resultDigest:computeResultDigest(result),refereeDigest:digestOf(input)}] as RoundWorkFile['trials'];
  const submit=(...events:string[])=>reviewAct(ctx,{operationId:'test',expectedVersion:3,action:'review',
    issues:events.map(eventId=>({id:'Q1',reason:'请复核烈度',eventId}))},round);
  for(const events of [[],['round'],['event:E1']]) assert.throws(()=>submit(...events),/重大烈度分歧/);
  assert.equal(submit('fight:E1').stage,'reply');
});
