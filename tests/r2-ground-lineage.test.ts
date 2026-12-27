import assert from 'node:assert/strict';
import test from 'node:test';
import type {CampaignState} from '../src/model/campaign.js';
import {matchGroundSeries,verifyExposedSeries} from '../src/simulation/r2-ground-continuation.js';
import type {GroundLock} from '../src/simulation/r2-ground-scheduler.js';

function encounter(retained:'red'|'blue'='blue') {
  const pair=(id:string)=>retained==='blue'?{red:id,blue:'anchor'}:{blue:id,red:'anchor'};
  const pairs=[pair('departing-a'),pair('departing-b')];
  const contacts=pairs.map((p,i)=>({...p,contest:`old-${i}`,face:`prior-${i}`,openingHour:0,
    settledSecond:300+i*300,batch:`batch-${i}`,diceDigest:`locked-${i}`}));
  const state={r2GroundContacts:contacts,r2GroundSeries:contacts.map(p=>({
    dice:{contest:{engagementId:p.contest},digest:p.diceDigest},effectiveSeconds:300,
  }))} as CampaignState;
  const moving=new Set(['departing-a','departing-b']);
  const actions=new Map<string,{encounters:string[];stopped?:string}>();
  for(const id of moving) actions.set(id,{encounters:['previous']});
  const evidence={paths:moving,actions,deployed:new Set(['anchor','new']),origins:new Map<string,string>(),actual:[pair('new')]};
  const claimed=new Set<string>();
  const match=()=>matchGroundSeries(state,[...pairs,pair('new')],claimed,evidence);
  return {match,claimed,state,pairs,evidence,moving};
}

for(const side of ['red','blue'] as const) test(`V3 ${side} 留场：多个旧对手均恢复机动，独立新敌不占用旧骰`,()=>{
  const {match,state,claimed,pairs,evidence}=encounter(side);
  const before=structuredClone(state);
  assert.equal(match(),undefined);
  pairs.reverse();
  assert.equal(match(),undefined);
  assert.deepEqual(state,before);
  assert.equal(claimed.size,0);
  // 原对位之后恢复时仍可找回原场，同批不能再占一次。
  assert.equal(matchGroundSeries(state,[pairs[0]!],claimed,evidence),state.r2GroundSeries![1]);
  assert.throws(()=>matchGroundSeries(state,[pairs[0]!],claimed,evidence),/GROUND_LINEAGE_AMBIGUOUS/);
});

test('V3 留场：唯一恢复交火的原对位取回自己的原骰，不以末次结束为准',()=>{
  const {match,moving,evidence,state,pairs,claimed}=encounter();
  moving.delete('departing-a');
  evidence.deployed=new Set(['anchor','departing-a']);
  evidence.actual=[pairs[0]!];
  pairs.reverse();
  assert.equal(match(),state.r2GroundSeries![0]);
  assert.deepEqual([...claimed],['old-0']);
  assert.throws(match,/GROUND_LINEAGE_AMBIGUOUS/);
  claimed.clear();
  evidence.deployed.add('departing-b');evidence.actual.push(pairs[0]!);
  moving.clear();
  assert.deepEqual(match(),{mergedFrom:['old-0','old-1']});
  assert.deepEqual([...claimed],['old-0','old-1']);
  assert.throws(match,/GROUND_LINEAGE_AMBIGUOUS/);
});

test('V3 合并在取骰前重验实际暴露，缺少原对位或来源改变须暂停',()=>{
  const {state,pairs}=encounter();
  state.deployments={entities:pairs.map(p=>({id:p.red,side:'red'}))} as CampaignState['deployments'];
  const lock={mergedFrom:['old-0','old-1'],matchups:pairs.map(p=>({deploymentId:p.red,opponents:[p.blue]}))} as GroundLock;
  verifyExposedSeries(state,lock,undefined);
  assert.throws(()=>verifyExposedSeries(state,{...lock,mergedFrom:['old-0','other']},undefined),/GROUND_LINEAGE_AMBIGUOUS/);
  lock.matchups.pop();
  assert.throws(()=>verifyExposedSeries(state,lock,undefined),/GROUND_LINEAGE_AMBIGUOUS/);
});

test('V3 留场：续行和明确因战果退场可并存；无行动或未投入预备不能推定脱战',()=>{
  const {match,moving,evidence}=encounter();
  moving.delete('departing-b');
  const action=evidence.actions.get('departing-b')!;
  for(const reason of ['combat-disengagement','combat-movement']) {
    action.stopped=reason;
    assert.equal(match(),undefined);
  }
  action.stopped='ground-reserve';
  assert.throws(match,/GROUND_LINEAGE_AMBIGUOUS/);
  evidence.actions.delete('departing-b');
  assert.throws(match,/GROUND_LINEAGE_AMBIGUOUS/);
});

test('V3 不凭一端重叠放行未核实的合并、同源分遣或已占用的旧场',()=>{
  for(const change of ['live','detached','claimed','both','unrelated'] as const){
    const {match,pairs,evidence,claimed,state,moving}=encounter();
    if(change==='live') moving.delete('departing-a');
    if(change==='detached') evidence.origins.set('new','middle').set('middle','departing-a');
    if(change==='claimed') claimed.add('old-1');
    if(change==='both') evidence.deployed.add('departing-b');
    if(change==='unrelated') {
      pairs[1]!.blue=state.r2GroundContacts![1]!.blue='other';
      evidence.deployed.add('other');
    }
    assert.throws(match,/GROUND_LINEAGE_AMBIGUOUS/,change);
  }
});
