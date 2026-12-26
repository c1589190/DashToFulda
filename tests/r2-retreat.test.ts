import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampaignState } from '../src/model/campaign.js';
import { activeSeats, type GeoPoint } from '../src/model/types.js';
import { freezeOrders } from '../src/orders/freeze.js';
import type { OrderCandidate } from '../src/orders/types.js';
import { AwaitingDice, DiceGate, type DiceChoice } from '../src/simulation/interactive-dice.js';
import { campaignAdjudications, type R2AdjudicationInput } from '../src/simulation/r2-campaign-adjudication.js';
import { bindCampaignRoute } from '../src/simulation/r2-campaign-route.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';
import { runR2CampaignGround } from '../src/simulation/r2-isolated-round.js';
import { planRetreat, retreatLegs } from '../src/simulation/r2-retreat.js';
import { writeCombatManifest } from '../src/storage/combat-resources.js';
import { makeTempDir } from './helpers.js';
import { createR2CampaignSample } from './r2-campaign-helpers.js';
import { a, b, freeze } from './r2-isolated-helpers.js';

const point = (lon:number):GeoPoint => ({lon,lat:0});
const clone = <T>(x:T):T => JSON.parse(JSON.stringify(x));
const at = '2026-10-01T00:00:00.000Z';
const red = (s:CampaignState) => s.deployments!.entities.find(e=>e.id===b)!;
function sample(options:{ collapse?:boolean; closed?:boolean }={}) {
  const env = createR2CampaignSample({groundFronts:{radius:5,durationBands:[[0,0],[14400,1]]}});
  const selection = env.service.getCombatRules(env.host).selection!;
  const rules = selection.rules;
  const dynamic = rules.dynamicGround as {probability:{decisiveShare:number}};
  dynamic.probability.decisiveShare = 0.5;
  const cfg = r2CampaignRules.parse(rules.r2Campaign);
  const road = cfg.lanes.find(l=>l.id==='red-route-1')!;
  const lane = (id:string,from:number,to:number)=>({...road,id,from:point(from),to:point(to)});
  cfg.lanes = [...cfg.lanes.filter(l=>l.access!.side==='blue'),
    lane('near',10.05,10.08),lane('road',10.05,10.07),lane('fast',10.07,10.15),
    lane('reverse',10.07,10.05),lane('equal',10.07,10.15),lane('north',10.05,10.31),
    {...lane('closed',10.05,10.08),passable:false}];
  cfg.retreat = {version:'hub-v1',hubs:[
    {side:'blue',id:'west',point:point(9.96)},
    {side:'red',id:'near',point:point(10.08),available:!options.closed},
    {side:'red',id:'east',point:point(10.15),available:!options.closed},
  ], seconds:{'blue-route-1':60,'blue-route-2':60,near:20000,road:6000,fast:9000,equal:9000,reverse:1000,north:10000,closed:1}};
  const config = r2CampaignRules.parse(cfg);
  selection.rules = {...selection.rules,r2Campaign:JSON.parse(JSON.stringify(config))};
  const saveDir=makeTempDir('r2-retreat');
  const state=structuredClone(env.openingState);
  if(options.collapse)red(state).readiness!.organization=16;
  state.combatRules=writeCombatManifest(saveDir,selection);
  const run=(s:CampaignState,orders=freeze(s,{hold:true}),choice?:DiceChoice,adjudications?:R2AdjudicationInput)=>
    runR2CampaignGround(saveDir,s,orders,s.hour+4,config,new Map(),undefined,false,undefined,undefined,
      campaignAdjudications(adjudications),new DiceGate('test','host',at,choice));
  const battle=(left:number,destination?:GeoPoint)=>{
    const candidates:OrderCandidate[]=activeSeats(state.formations).map(seat=>{
      const id=seat==='blue:fulda'?a:seat==='red:fulda'?b:undefined;
      return { id:`${seat}-${state.hour}`,preparedBy:{id:seat,role:'dm',seat},campaignId:state.campaignId,turn:state.hour,seat,
        kind:id?'command':'hold',units:id?[id]:[],...(id?{actions:[{actionId:id,type:id===a?'attack':'defend',targetUnit:id,
          endHour:state.hour+4-left/3600,parameters:id===a?{engagementAuthorization:'active'}:destination?{withdrawalDestination:destination}:{}}]}:{}) };
    });
    const orders=freezeOrders({campaignId:state.campaignId,turn:state.hour,tree:state.formations,assignments:state.commandAssignments,
      candidates,confirmations:candidates.map(row=>({candidateId:row.id,confirmedBy:row.preparedBy,decision:'confirm'})),state});
    try { run(state,orders); } catch(error) {
      if(!(error instanceof AwaitingDice))throw error;
      const result=run(state,orders,{eventId:error.event.eventId,mode:'manual',roll:1});
      assert.equal(result.receipts[0]!.effects.outcome,'a-decisive');
      return {result,repeat:(adjudications?:R2AdjudicationInput)=>run(state,orders,undefined,adjudications)};
    }
    return assert.fail('应先等待原骰');
  };
  return {state,config,run,battle};
}

test('有向多目标撤退：中途接入，远处总耗时低；相同耗时按 ID，指定路线与阵营隔离',()=>{
  const {config,state}=sample();
  const from=point(10.06);
  const best=planRetreat(config,'red',from)!;
  assert.deepEqual(best,{origin:from,kind:'hub',hubId:'east',laneIds:['road','equal'],seconds:12000});
  config.lanes.reverse();
  assert.deepEqual(planRetreat(config,'red',from),best);
  const ordered=planRetreat(config,'red',from,{destination:point(10.08)})!;
  // 此点也在通往近端的直达段上，不能先绕回出发点。
  assert.deepEqual(ordered.laneIds,['near']);
  assert.equal(ordered.seconds,13333);
  const back=planRetreat(config,'red',from,{destination:point(10.05)})!;
  assert.deepEqual(back.laneIds,['reverse']);assert.equal(back.seconds,500);
  const route=bindCampaignRoute({state,config,from,side:'red',seat:'red:fulda',second:state.hour*3600,authorization:'avoid',withdraw:true});
  assert.equal(route.plannedSeconds,best.seconds);
  assert.equal(planRetreat(config,'red',from,{destination:point(9.96)}),undefined);
  assert.equal(planRetreat(config,'red',{...from,lat:0.001}),undefined);
  assert.throws(()=>retreatLegs(config,'red',{...best,laneIds:['road','blue-route-1']},0),/R2_RETREAT_PLAN_INVALID/);
});

test('冻结退点覆盖默认中心，轮末生成待撤；强制续行优先，重载不重投、不重复扣账',()=>{
  const {state,battle,run}=sample();
  const {result,repeat}=battle(0,point(10.08));
  assert.deepEqual(repeat(),result);
  const next=clone(result.candidateState),task=next.r2PendingWithdrawals![0]!;
  assert.equal(task.plan!.kind,'ordered');assert.deepEqual(task.plan!.laneIds,['near']);
  assert.equal(task.elapsed,0);assert.equal(task.diceDigest,result.receipts[0]!.dice.digest);
  const second=run(next);
  assert.equal(second.receipts.length,0);assert.equal(second.candidateState.r2PendingWithdrawals![0]!.elapsed,14400);
  const last=clone(second.candidateState);
  const third=run(last);assert.deepEqual(run(last),third);
  assert.equal(third.receipts.length,0);assert.equal(third.withdrawals![0]!.toSecond,last.hour*3600+5600);
  assert.equal(third.candidateState.r2PendingWithdrawals,undefined);assert.deepEqual(red(third.candidateState).location,point(10.08));
  assert.ok(Math.abs(red(next).readiness!.organization-red(third.candidateState).readiness!.organization-20000/3600)<1e-8);
  assert.deepEqual(third.candidateState.lossLedger,next.lossLedger);
  assert.equal(state.r2PendingWithdrawals,undefined);
  red(last).location=point(10.09);
  assert.throws(()=>run(last),/R2_RETREAT_POSITION_CONFLICT/);
});

test('多段跨轮：按原始行程重建，恰好抵达中转点不提前解除待撤',()=>{
  for (const left of [100,6000,6700]) {
    const {battle,run}=sample();
    const {result}=battle(left);
    const motion=result.receipts[0]!.effects.motion.b;
    assert.equal(motion.status,'partial');assert.equal(motion.retreat!.hubId,'east');
    assert.equal(motion.legs!.at(-1)!.arrived,left===6000);
    const next=clone(result.candidateState),resumed=run(next);
    assert.equal(next.r2PendingWithdrawals![0]!.elapsed,left);
    assert.equal(resumed.withdrawals![0]!.toSecond,next.hour*3600+Math.min(14400,15000-left));
    const final=left===100?run(clone(resumed.candidateState)):resumed;
    assert.equal(final.candidateState.r2PendingWithdrawals,undefined);
    assert.deepEqual(red(final.candidateState).location,point(10.15));
    const travel=[result,resumed,...(final===resumed?[]:[final])].flatMap(r=>r.execution!.movements.filter(m=>m.deploymentId===b));
    assert.equal(travel.reduce((sum,m)=>sum+m.toSecond-m.fromSecond,0),15000);
    const supplies=[...motion.supply!,...[resumed,...(final===resumed?[]:[final])].flatMap(r=>r.withdrawals![0]!.retreat!.steps.flatMap(s=>s.supply))];
    assert.ok(Math.abs(supplies.reduce((n,r)=>n+r.consumed,0)-15000/3600)<1e-8);
    for(let i=1;i<travel.length;i++)assert.deepEqual(travel[i]!.from,travel[i-1]!.to);
  }
});

test('崩溃档忽略冻结退点与中心，按实投半径在首次脱离秒停于途中，过轮仍只付实际时间',()=>{
  for(const left of [100,3600]){
    const {battle,run}=sample({collapse:true});
    const {result}=battle(left,point(10.08));
    const motion=result.receipts[0]!.effects.motion.b;
    assert.equal(motion.retreat!.kind,'rout');assert.deepEqual(motion.retreat!.laneIds,['north']);
    const seconds=Math.floor((10/(Math.PI*6371/180)-0.05)/0.26*10000)+1;
    assert.equal(motion.retreat!.seconds,seconds);
    const finished=left<seconds?run(clone(result.candidateState)):result;
    const unit=red(finished.candidateState);
    assert.ok(Math.abs(unit.location.lon-(10.05+0.26*seconds/10000))<1e-9);
    assert.equal(finished.candidateState.r2PendingWithdrawals,undefined);
    assert.equal(unit.readiness!.route!.evaluatedSecond,result.receipts[0]!.contact.toSecond+seconds);
    assert.equal(motion.legs![0]!.arrived,false);
  }
});

test('溃退按整个交战区首次脱离计时，能跨中转点、跳过另一对手仍在交火的区间',()=>{
  const {config}=sample({closed:true});
  config.lanes=config.lanes.filter(l=>!['north','near'].includes(l.id));
  const zone=[{center:point(10),radiusKm:10},{center:point(10.03),radiusKm:10}];
  const plan=planRetreat(config,'red',point(10.05),{rout:zone})!;
  assert.deepEqual(plan.laneIds,['road','equal']);
  const end=retreatLegs(config,'red',plan,0).at(-1)!;
  assert.equal(end.stopsInTransit,true);
  const distance=(lon:number)=>(lon-10.03)*Math.PI*6371/180;
  assert.ok(distance(end.path.to.lon)>10 && distance(end.path.to.lon-0.08/9000)<=10);
  assert.equal(planRetreat(config,'red',point(10.05),{rout:[{center:point(10),radiusKm:100}]}),undefined);
});

test('无可用中心保留原判待裁，主持人只能指定已验证的退路',()=>{
  const {battle}=sample({closed:true});
  const {result,repeat}=battle(3600);
  const first=result.receipts[0]!;
  assert.equal(first.effects.reviewable,false);
  assert.equal(first.effects.motion.b.reason,'withdrawal-route-required');
  assert.deepEqual(repeat().receipts[0]!.dice,first.dice);
  const decide=(laneIds:string[])=>repeat([{eventId:first.contest,operationId:'exit',basis:'核对本方原始路网',refereeId:'host',decidedAt:at,
    motion:[{deploymentId:b,mode:'withdraw',laneIds}]}]);
  assert.throws(()=>decide(['closed']),/R2_RETREAT_PLAN_INVALID/);
  const reviewed=decide(['road','fast']).receipts[0]!;
  assert.equal(reviewed.effects.reviewable,true);assert.deepEqual(reviewed.dice,first.dice);
  assert.equal(reviewed.effects.motion.b.retreat!.kind,'ruling');
});
