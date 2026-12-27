import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { syncUnitProjection } from '../src/deployment/projection.js';
import type { CampaignState } from '../src/model/campaign.js';
import { activeSeats } from '../src/model/types.js';
import { freezeOrders } from '../src/orders/freeze.js';
import type { OrderAction,OrderCandidate } from '../src/orders/types.js';
import { battleReviews } from '../src/review/battle-location.js';
import { projectR2Receipts } from '../src/review/r2-projection.js';
import { AwaitingDice,DiceGate,type DiceChoice } from '../src/simulation/interactive-dice.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';
import { continuationSegments, pairId } from '../src/simulation/r2-ground-continuation.js';
import { cumulativeGroundFactor } from '../src/simulation/r2-ground-duration.js';
import { groundScan } from '../src/simulation/r2-ground-scan.js';
import { runR2CampaignGround } from '../src/simulation/r2-isolated-round.js';
import { writeCombatManifest } from '../src/storage/combat-resources.js';
import { makeTempDir } from './helpers.js';
import { createR2CampaignSample } from './r2-campaign-helpers.js';
import { a,b,freeze } from './r2-isolated-helpers.js';

const durationBands:[number,number][]=[[0,0],[900,0.3],[1800,0.5],[3600,0.8],[7200,1.2],[14400,1.8]];
const near=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} ≠ ${expected}`);
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
const active={engagementAuthorization:'active'};
function custom(state:CampaignState,blue:OrderAction[],red:OrderAction[]=[{type:'hold',actionId:b,targetUnit:b}]) {
  const candidates:OrderCandidate[]=activeSeats(state.formations).map(seat=>{
    const actions=seat==='blue:fulda'?blue:seat==='red:fulda'?red:undefined;
    return {id:`${seat}-${state.hour}`,preparedBy:{id:seat,role:'dm',seat},campaignId:state.campaignId,turn:state.hour,seat,
      kind:actions?'command':'hold',units:actions?.map(row=>row.targetUnit!) ?? [],...(actions?{actions}:{})};
  });
  return freezeOrders({campaignId:state.campaignId,turn:state.hour,tree:state.formations,assignments:state.commandAssignments,
    candidates,confirmations:candidates.map(row=>({candidateId:row.id,confirmedBy:row.preparedBy,decision:'confirm'})),state});
}
const attack=(id:string,startHour?:number):OrderAction=>({actionId:`attack-${id}`,type:'attack',targetUnit:id,parameters:active,
  ...(startHour===undefined?{}:{startHour})});
function sample(radius=5,extras:[string,string,number,number?][]=[],frontage?:number,discoveryKm=20,maxLengthKm?:number) {
  const env=createR2CampaignSample({groundFronts:{radius,durationBands}});
  const selection=env.service.getCombatRules(env.host).selection!;
  const config=r2CampaignRules.parse({...selection.rules.r2Campaign as object,frontage});
  config.groundFronts!.discoveryKm=discoveryKm;
  if(maxLengthKm) config.groundFronts!.maxLengthKm=maxLengthKm;
  config.lanes.push({...config.lanes.find(l=>l.id==='blue-route-1')!,id:'reinforce',durationSeconds:200,
    from:{lon:9.94,lat:0},to:{lon:10.02,lat:0}});
  const saveDir=makeTempDir('r2-ground-node');
  const opening=structuredClone(env.openingState);
  for(const [source,id,lon,lat=0] of extras) {
    const node=structuredClone(opening.formations.nodes.find(n=>n.id===source)!);
    const unit=structuredClone(opening.deployments!.entities.find(u=>u.id===source)!);
    opening.formations.nodes.push({...node,id});opening.commandAssignments[id]=source===a?'blue:fulda':'red:fulda';
    opening.deployments!.entities.push({...unit,id,formationNodeId:id,location:{lon,lat}});
  }
  selection.rules={...selection.rules,r2Campaign:JSON.parse(JSON.stringify(config))};
  opening.combatRules=writeCombatManifest(saveDir,selection);
  const state=syncUnitProjection(opening);
  const run=(s:CampaignState,orders=freeze(s),choice?:DiceChoice,review=false)=>{
    const gate=new DiceGate('node','host','2026-10-01T00:00:00.000Z',choice);
    return {...runR2CampaignGround(saveDir,s,orders,s.hour+4,config,new Map(),undefined,review,undefined,undefined,undefined,gate),dice:gate.results};
  };
  const resolve=(s:CampaignState,orders=freeze(s))=>{
    const events=[];
    let choice:DiceChoice|undefined;
    for(;;) {
      try { return {...run(s,orders,choice),events}; } catch(error) {
        if(!(error instanceof AwaitingDice)) throw error;
        const e=error.event;
        assert.ok(e.number<=4);events.push(e);
        choice={eventId:e.eventId,mode:'manual',roll:e.cells[0]!+e.cells[1]!+1};
      }
    }
  };
  return {state,run,resolve,config};
}

test('节点版独立配置：纯线性、档间插值、尾段外推和水平封顶，拒绝逆序或混用',()=>{
  const cfg=JSON.parse(execFileSync(process.execPath,['scripts/build-central.mjs','--ground-fronts-v3','--stdout'],{encoding:'utf8',maxBuffer:8e6}));
  const raw=cfg.combatRules.rules.r2Campaign;
  assert.equal(cfg.saveDir,'.runtime/central-fronts-v3/game');
  assert.equal(cfg.play.port,4223);
  const settings=r2CampaignRules.parse(raw).groundFronts!;
  assert.ok(settings.version==='ground-fronts-v3');assert.deepEqual(settings.durationBands,durationBands);
  for(const [s,f] of [...durationBands,[5400,1],[6300,1.1],[28800,3]] as [number,number][]) near(cumulativeGroundFactor(durationBands,s),f);
  near(cumulativeGroundFactor([[0,0],[600,1]],90),0.15);
  near(cumulativeGroundFactor([[0,0],[600,1],[700,1]],500000),1);
  for(const rows of [undefined,[[0,0]],[[0,1],[1,2]],[[1,0],[2,1]],[[0,0],[3,2],[3,3]],[[0,0],[1,1],[2,0]]]) {
    assert.equal(r2CampaignRules.safeParse({...raw,groundFronts:{...settings,durationBands:rows}}).success,false);
  }
  assert.equal(r2CampaignRules.safeParse({...raw,groundFronts:{...settings,version:'ground-fronts-v2'}}).success,false);
});

test('无变化驻战一轮一段；重启续战沿原表原骰，停火无损且不重扣战术或组织度',()=>{
  const {state,resolve,run}=sample();
  const first=resolve(state,freeze(state,{preset:'fire-cover'}));
  assert.equal(first.events.length,1);assert.equal(first.dice.length,1);assert.equal(first.dice[0]!.pendingLoss,undefined);
  assert.equal(first.receipts.length,1);assert.equal(first.execution!.coverage!.length,1);
  const opening=first.receipts[0]!;
  assert.equal(opening.duration!.seconds,14400);near(opening.duration!.factor,1.8);
  assert.ok(opening.commitments[0]!.stock.reserve!>0);
  assert.ok(opening.effects.motion.a.organization.points>0);
  const after=clone(first.candidateState);
  assert.equal(after.r2GroundSeries!.length,1);
  assert.equal(first.dice[0]!.personnel,opening.losses.filter(l=>!l.equipmentId).reduce((n,l)=>n+l.whole,0));
  const pause=run(after,freeze(after,{hold:true}));
  assert.deepEqual(pause.receipts,[]);assert.deepEqual(pause.dice,[]);
  assert.deepEqual(pause.candidateState.r2GroundSeries,after.r2GroundSeries);
  const next=clone(pause.candidateState),orders=freeze(next,{preset:'fire-cover'});
  const second=run(next,orders),receipt=second.receipts[0]!;
  assert.deepEqual(second.dice,[]);assert.equal(second.receipts.length,1);
  assert.deepEqual(receipt.dice,opening.dice);assert.equal(receipt.fire.series,opening.contest);
  assert.notEqual(receipt.contest,opening.contest);
  assert.equal(receipt.duration!.cumulative,28800);near(receipt.duration!.factor,1.2);
  assert.equal(receipt.effects.motion.a.organization.points,0);assert.deepEqual(receipt.commitments[0]!.stock,{});
  assert.ok(receipt.supply.engagement[0]!.some(row=>row.consumed>0));
  const people=receipt.lossInputs.find(row=>row.deploymentId===a && !row.equipmentId)!;
  near(people.amount,receipt.commitments[0]!.exposedShares*0.08*receipt.intensity.multiplier*receipt.distance!.intensity*1.2);
  assert.ok(receipt.losses.some(l=>l.whole>0));
  assert.ok(receipt.losses.every(l=>l.checkpoint.latest.eventId===receipt.duration!.lossEvent && l.checkpoint.sequence===2));
  assert.equal(second.candidateState.lossLedger!.r2LastBatch!.atSecond,(next.hour+4)*3600);
  assert.deepEqual(run(clone(next),orders,undefined,true),second);
  assert.equal(next.r2GroundSeries![0]!.effectiveSeconds,14400);
  const {actions,movements,coverage}=second.execution!;
  const summary={schemaVersion:1 as const,actions,movement:movements,engagements:second.receipts,coverage};
  assert.equal(battleReviews(summary,orders).get(receipt.contest)!.review.duration!.continued,true);
  assert.equal(battleReviews(summary).get(receipt.contest)!.review.duration,undefined);
  assert.doesNotMatch(JSON.stringify(projectR2Receipts(summary,'red:fulda')),/effectiveSeconds|cumulative|lossEvent|dice|opponents|series/);
  for(const bad of [0,1,2,3]) {
    const changed=clone(after);
    if(bad===0) delete changed.r2GroundSeries;
    if(bad===1) changed.r2GroundSeries![0]!.effectiveSeconds--;
    if(bad===2) changed.r2GroundContacts![0]!.settledSecond++;
    if(bad===3) delete changed.lossLedger!.r2BatchDigests;
    assert.throws(()=>run(changed),/GROUND_CONTINUATION_CONFLICT/);
  }
});

test('相邻战场不切片，增援抵达只增后段；离线逐秒参考与有效暴露一致',()=>{
  const {state,resolve}=sample(5,[[a,'relief',10.01],[a,'flank',10,0.3],[b,'enemy',10.05,0.3]]);
  const start=state.hour*3600,at=(seconds:number)=>state.hour+seconds/3600;
  const blue=[attack(a),attack('relief',at(6300)),{...attack('flank',at(500)),endHour:at(1200)}];
  const orders=custom(state,blue);
  const result=resolve(state,orders);
  assert.equal(result.events.length,2);assert.equal(result.dice.length,2);
  const main=result.receipts.filter(row=>row.commitments.some(c=>c.scope.deploymentId===a));
  assert.equal(main.length,2);assert.equal(result.receipts.length,3);
  assert.deepEqual(main[0]!.dice,main[1]!.dice);assert.notEqual(result.receipts[0]!.dice.digest,main[0]!.dice.digest);
  assert.deepEqual(main.map(row=>row.duration!.seconds),[6300,8100]);
  near(main[0]!.duration!.factor,1.1);near(main[1]!.duration!.factor,0.7);
  assert.equal(main[1]!.effects.motion.b.organization.points,0);
  assert.equal(main[0]!.lossInputs.some(row=>row.deploymentId==='relief'),false);
  assert.ok(main[1]!.lossInputs.some(row=>row.deploymentId==='relief'));
  assert.equal(result.candidateState.r2GroundSeries!.length,2);
  assert.equal(result.candidateState.r2GroundContacts!.length,3);
  for(let second=0;second<14400;second++) {
    const exposed=result.receipts.flatMap(r=>r.duration!.exposures.filter(e=>e.fromSecond<=start+second && start+second<r.contact.toSecond).map(e=>e.deploymentId));
    assert.equal(exposed.includes('flank'),second>=500 && second<1200);
    assert.equal(exposed.includes('relief'),second>=6300);
    assert.equal(exposed.filter(id=>id===a).length,1);
  }
  const merged=clone(result.candidateState);
  for(const unit of merged.deployments!.entities) if(['flank','enemy'].includes(unit.id)) unit.location.lat=0;
  assert.throws(()=>resolve(merged,custom(merged,[attack(a),attack('flank'),attack('relief')])),/GROUND_LINEAGE_AMBIGUOUS/);
});

test('V3 两场共用部署合并：新骰一枚、共用部署只核损一次，复算与续战均不重投',()=>{
  const {state,resolve,run}=sample(5,[[b,'other',10.04]]);
  const hold:OrderAction={type:'hold',actionId:a,targetUnit:a};
  // 分别产生两份有效的旧场接触与原骰，合成共同留场端的期初。
  const [first,second]=[b,'other'].map(id=>resolve(state,custom(state,[hold],[attack(id)])).candidateState);
  const s=clone(first!);
  s.r2GroundSeries!.push(...second!.r2GroundSeries!);
  s.r2GroundContacts!.push(...second!.r2GroundContacts!);
  Object.assign(s.lossLedger!.r2BatchDigests!,second!.lossLedger!.r2BatchDigests);
  const before=clone(s),orders=custom(s,[hold],[attack(b),attack('other')]);
  const merged=resolve(s,orders),event=merged.receipts[0]!;
  assert.equal(merged.events.length,1);assert.equal(merged.receipts.length,1);
  assert.equal(event.duration!.previous,0);assert.equal(event.fire.series,event.contest);
  assert.equal(event.duration!.exposures.filter(row=>row.deploymentId===a).length,1);
  assert.equal(event.commitments.filter(row=>row.scope.deploymentId===a).length,1);
  assert.equal(event.lossInputs.filter(row=>row.deploymentId===a && !row.equipmentId).length,1);
  assert.deepEqual(event.fire.ground!.mergedFrom,before.r2GroundContacts!.map(p=>p.contest).sort());
  assert.ok(before.r2GroundSeries!.every(old=>event.dice.digest!==old.dice.digest));
  assert.deepEqual(s,before);
  assert.equal(merged.candidateState.r2GroundSeries!.length,1);
  assert.deepEqual(merged.candidateState.r2GroundContacts!.map(row=>row.contest),[event.contest,event.contest]);
  assert.deepEqual(run(clone(s),orders,undefined,true).receipts,merged.receipts);
  const next=clone(merged.candidateState),continued=run(next,custom(next,[hold],[attack(b),attack('other')]));
  assert.equal(continued.dice.length,0);assert.equal(continued.receipts[0]!.dice.digest,event.dice.digest);
  assert.equal(continued.receipts[0]!.duration!.previous,event.duration!.cumulative);
});

test('同环等分：邻军经过改变几何，不打断已锁实投或把原场重复结算',()=>{
  const {state,resolve,config}=sample(5,[[a,'spare',9.94]],undefined,20,9);
  const orders=custom(state,[attack(a),{actionId:'pass',targetUnit:'spare',type:'move',
    parameters:{routeLaneIds:['reinforce'],engagementAuthorization:'self-defense'}}]);
  const {receipts,events,candidateState}=resolve(state,orders);
  assert.equal(events.length,1);assert.equal(receipts.length,1);
  assert.equal(receipts[0]!.fire.ground!.face.segments,1);
  assert.equal(receipts[0]!.duration!.seconds,14400);
  assert.equal(receipts[0]!.duration!.exposures.length,2);
  const scan=groundScan(candidateState.deployments!.entities,new Map(),0,1,config.groundFronts!);
  assert.equal(scan.faces.length,2);
  assert.ok(scan.faces.every(f=>f.pairs.some(p=>p.red===b && p.blue===a)));
});

test('同环等分：已结对位只在共同最长段接续，等长无依据或异环不猜配',()=>{
  const {state,resolve,run,config}=sample(5,[[a,'spare',10,0.2]],undefined,20,9);
  const first=resolve(state), old=first.receipts[0]!;
  const carried=clone(first.candidateState);
  carried.deployments!.entities.find(u=>u.id==='spare')!.location.lat=0.03;
  const scan=groundScan(carried.deployments!.entities,new Map(),0,1,config.groundFronts!);
  assert.equal(scan.faces.length,2);
  const pair={red:b,blue:a}, key=pairId(b,a);
  const length=(face:typeof scan.faces[number])=>face.pairs.find(p=>p.red===b && p.blue===a)!;
  const [long,short]=[...scan.faces].sort((l,r)=>length(r).length-length(l).length);
  assert.ok(length(long!).length>length(short!).length && length(short!).length>0);
  for(const order of [[long!,short!],[short!,long!]]) {
    assert.equal(continuationSegments(carried,order,[pair]).get(key),long!.id);
  }
  const next=run(carried);
  assert.equal(next.receipts.length,1);assert.equal(next.dice.length,0);
  const current=next.receipts[0]!;
  assert.equal(current.fire.ground!.face.id,long!.id);
  assert.deepEqual(current.dice,old.dice);
  assert.equal(current.duration!.previous,old.duration!.cumulative);
  assert.equal(current.duration!.seconds,14400);
  assert.equal(current.duration!.exposures.length,2);
  assert.deepEqual(run(clone(carried),freeze(carried),undefined,true),next);
  const other={...short!,ring:'different'};
  assert.throws(()=>continuationSegments(carried,[other,long!],[pair]),/GROUND_LINEAGE_AMBIGUOUS/);
  length(short!).length=length(long!).length;
  assert.throws(()=>continuationSegments(carried,scan.faces,[pair]),/GROUND_LINEAGE_AMBIGUOUS/);
  assert.equal(continuationSegments(next.candidateState,scan.faces,[pair]).get(key),long!.id);
});

test('母体保留旧接触但未实投：新子群对新对手不认领旧骰',()=>{
  const {state,resolve}=sample(5,[[b,'new-red',10.2]]);
  const source=state.formations.nodes.find(n=>n.id===a)!;
  const wing=clone(source);wing.id='wing';wing.parent_id=a;
  state.formations.nodes.push(wing);
  const first=resolve(syncUnitProjection(state)),prior=first.receipts[0]!;
  const next=clone(first.candidateState);
  next.deployments!.entities.find(d=>d.id==='new-red')!.location.lon=10.05;
  const attack=freeze(next,{preset:'preserve'}).decisions['blue:fulda']!.actions![0]!;
  const orders=custom(next,[{...attack,endHour:next.hour+1}],[{actionId:b,type:'hold',targetUnit:b,startHour:next.hour+2}]);
  const second=resolve(next,orders);
  assert.equal(second.events.length,1);
  const fresh=second.receipts[0]!;
  assert.notEqual(fresh.dice.digest,prior.dice.digest);
  assert.equal(fresh.duration!.previous,0);
  assert.deepEqual(fresh.duration!.exposures.map(e=>e.deploymentId).sort(),['dep-wing','new-red']);
  assert.ok(second.candidateState.r2GroundSeries!.some(s=>s.dice.digest===prior.dice.digest));
});

test('同轮分出的子群再接敌仍核对冻结事项，直接来源改为子群',()=>{
  const {state,resolve,run}=sample(5,[[b,'relief-red',10.05]]);
  const wing=clone(state.formations.nodes.find(n=>n.id===a)!);wing.id='wing';wing.parent_id=a;
  state.formations.nodes.push(wing);
  const opening=syncUnitProjection(state);
  const order=freeze(opening,{preset:'preserve'}).decisions['blue:fulda']!.actions![0]!;
  const orders=custom(opening,[order],[{actionId:b,targetUnit:b,type:'hold',endHour:state.hour+1},
    {actionId:'relief',targetUnit:'relief-red',type:'hold',startHour:state.hour+2}]);
  const result=resolve(opening,orders);
  assert.equal(result.receipts.length,2);
  const sources=result.receipts.map(r=>r.fire.ground!.sources.find(s=>s.deploymentId==='dep-wing')!);
  assert.deepEqual(sources.map(s=>[s.source,s.node]),[[a,a],['dep-wing',a]]);
  assert.deepEqual(run(clone(opening),orders,undefined,true).receipts,result.receipts);
});

test('原对手在另一场交火，空闲部署迎战新敌不重复累计原场时钟',()=>{
  const {state,resolve}=sample(5,[[a,'flank',10.08],[b,'new-red',10.15]]);
  const opening=resolve(state,custom(state,[attack(a),attack('flank')],[{actionId:b,targetUnit:b,type:'hold'},
    {actionId:'late',targetUnit:'new-red',type:'hold',startHour:state.hour+3.5}]));
  const next=clone(opening.candidateState);
  assert.ok(next.r2GroundContacts!.some(p=>p.red===b&&p.blue==='flank'));
  const orders=custom(next,[attack(a)],[{actionId:b,targetUnit:b,type:'hold'},
    {...attack('new-red',next.hour+1),endHour:next.hour+2}]);
  const result=resolve(next,orders);
  assert.equal(result.events.length,1);
  assert.equal(result.receipts.length,2);
  const [fresh,original]=result.receipts;
  assert.equal(fresh!.duration!.previous,0);
  assert.equal(fresh!.duration!.seconds,3600);
  assert.notEqual(fresh!.dice.digest,original!.dice.digest);
  assert.equal(original!.dice.digest,opening.receipts[0]!.dice.digest);
  assert.equal(original!.duration!.seconds,14400);
});

test('续行时被新敌拦截，展开和交火期间的旧接触不重复占用邻场',()=>{
  const {state,resolve,run}=sample(5,[[a,'flank',9.98],[b,'new-red',10.10]]);
  const at=(seconds:number)=>state.hour+seconds/3600;
  const orders=custom(state,[{actionId:'advance',targetUnit:a,type:'move',endHour:at(3000),
    parameters:{...active,routeLaneIds:['blue-route-1']}},attack('flank',at(500))],
    [{actionId:b,targetUnit:b,type:'hold'},{actionId:'late',targetUnit:'new-red',type:'hold',startHour:at(1200)}]);
  const {receipts}=resolve(state,orders);
  const occupied=receipts.filter(r=>r.duration!.exposures.some(e=>e.deploymentId===a));
  assert.equal(occupied.length,2);
  assert.ok(occupied[0]!.contact.toSecond<occupied[1]!.contact.fromSecond);
  assert.ok(occupied[1]!.duration!.exposures.some(e=>e.deploymentId==='new-red'));
  assert.ok(!occupied[1]!.duration!.exposures.some(e=>e.deploymentId===b));
  assert.deepEqual(run(clone(state),orders,undefined,true).receipts,receipts);
});

test('机动增援按实际入界秒加展开时长接续，旧场不因增援行军或准备而停火',()=>{
  const {state,resolve,config}=sample(5,[[a,'relief',9.94]]);
  const orders=custom(state,[attack(a),{actionId:'reinforce',type:'move',targetUnit:'relief',parameters:{...active,routeLaneIds:['reinforce']}}]);
  const start=state.hour*3600;
  const entered=Array.from({length:200},(_,i)=>i).find(i=>(10.05-(9.94+0.08*i/200))*6371*Math.PI/180<=10)!;
  const ready=entered+config.deploymentSeconds;
  const {receipts,events,execution}=resolve(state,orders);
  assert.equal(events.length,1);assert.equal(receipts.length,2);
  assert.equal(execution!.movements.at(-1)!.toSecond,start+entered);
  assert.equal(receipts[0]!.duration!.seconds,ready);
  assert.equal(receipts[1]!.duration!.cumulative,14400);
  assert.equal(receipts[1]!.duration!.exposures.find(p=>p.deploymentId==='relief')!.seconds,14400-ready);
  assert.equal(receipts[0]!.commitments.some(c=>c.scope.deploymentId==='relief'),false);
});

test('正面满员的援军只在实际接替后核损；主力离开正面但尚未脱离，不重掷',()=>{
  const {state,resolve}=sample(5,[[a,'aaa-relief',10.01]],30);
  const turn=state.hour;
  const orders=custom(state,[{...attack(a),endHour:turn+2},attack('aaa-relief',turn+1)]);
  const {receipts,events}=resolve(state,orders);
  assert.equal(events.length,1);
  assert.ok(receipts.every(e=>e.dice.digest===receipts[0]!.dice.digest));
  const relief=receipts.filter(e=>e.lossInputs.some(row=>row.deploymentId==='aaa-relief'));
  assert.equal(relief.length,1);
  assert.equal(relief[0]!.contact.fromSecond,(turn+2)*3600);
  assert.equal(relief[0]!.duration!.previous,7200);
  assert.equal(relief[0]!.effects.motion.b.organization.points,0);
  assert.ok(relief[0]!.effects.motion.a.organization.points>0);
});

test('强制撤退不再次触发原场；撞上相邻战场的新对位则待裁，不改期初',()=>{
  const {state,resolve,run}=sample(5,[[a,'adjacent',10.13]]);
  const original=resolve(state).candidateState;
  const s=clone(original);
  s.r2PendingWithdrawals=[{deploymentId:b,actionId:b,atSecond:s.hour*3600,elapsed:0,laneId:'red-route-2',
    diceDigest:s.r2GroundSeries![0]!.dice.digest}];
  const before=clone(s);
  assert.throws(()=>run(s,custom(s,[attack(a),attack('adjacent')])),/GROUND_TRAVEL_CONFLICT/);
  assert.deepEqual(s,before);
  const clear=run(s);
  assert.equal(clear.receipts.length,0);assert.equal(clear.candidateState.r2GroundContacts,undefined);
  assert.equal(clear.candidateState.r2PendingWithdrawals,undefined);
});

test('退路经过邻场：同秒同对位续战不能另开拦截；释放后或同秒新约仍待裁',()=>{
  const {state,resolve,run}=sample(5,[[a,'adjacent',10.14],[b,'guard',10.19],[b,'relief',10.20]]);
  const s=clone(resolve(state).candidateState);
  s.r2PendingWithdrawals=[{deploymentId:b,actionId:b,atSecond:s.hour*3600,elapsed:0,laneId:'red-route-2',
    diceDigest:s.r2GroundSeries![0]!.dice.digest}];
  const at=(seconds:number)=>s.hour+seconds/3600;
  const orders=(start=0,end=14400)=>custom(s,[attack('adjacent',at(start))],[
    {type:'hold',actionId:'guard',targetUnit:'guard',endHour:at(end)},
    {type:'hold',actionId:'relief',targetUnit:'relief',startHour:at(500),endHour:at(end)}]);
  const result=resolve(s,orders());
  assert.equal(result.receipts[0]!.duration!.seconds,500);
  assert.equal(result.receipts.at(-1)!.duration!.cumulative,14400);
  assert.equal(result.events.length,1);
  const arrived=result.receipts.flatMap(r=>r.duration!.exposures.filter(x=>x.deploymentId===b));
  assert.equal(arrived.length,1);
  assert.ok(arrived[0]!.fromSecond>=at(3600)*3600);
  assert.equal(result.candidateState.units[b]!.location!.lon,10.12);
  assert.deepEqual(run(clone(s),orders(),undefined,true).receipts,result.receipts);
  assert.throws(()=>resolve(s,orders(0,1300)),/GROUND_TRAVEL_CONFLICT/);
  assert.throws(()=>resolve(s,orders(600)),/GROUND_TRAVEL_CONFLICT/);
});

test('单向识别过期后不补几何接触时长，开局时长档不能被试算临时替换',()=>{
  const {state,resolve,run,config}=sample(5,[],undefined,0);
  for(const report of state.intelligence!.reports) report.validUntilHour=state.hour+0.25;
  const {receipts}=resolve(state);
  assert.equal(receipts.length,1);assert.equal(receipts[0]!.duration!.seconds,901);
  const settings=config.groundFronts!;
  assert.ok(settings.version==='ground-fronts-v3');settings.durationBands[1]![1]=0.2;
  assert.throws(()=>run(state),/GROUND_VERSION_CONFLICT/);
});

test('普通交火转白刃战沿用原判，只放大新段；完全脱离再遇重新锁表',()=>{
  const {state,resolve,run,config}=sample(9);
  const first=resolve(state).receipts[0]!;
  const carried=clone(run(state).candidateState);
  const enemy=carried.deployments!.entities.find(u=>u.id===b)!;
  enemy.location.lon=10.02;
  const melee=run(carried).receipts[0]!;
  assert.deepEqual(melee.dice,first.dice);assert.equal(melee.fire.ground!.meleeLossMultiplier,3);
  const loss=melee.lossInputs.find(row=>row.deploymentId===a && !row.equipmentId)!;
  near(loss.amount,melee.commitments[0]!.exposedShares*0.08*melee.intensity.multiplier*melee.distance!.intensity*1.2*3);
  enemy.location.lon=11;
  const clear=run(carried).candidateState;
  assert.equal(clear.r2GroundSeries,undefined);assert.equal(clear.r2GroundContacts,undefined);
  clear.deployments!.entities.find(u=>u.id===b)!.location.lon=10.05;
  assert.equal(groundScan(clear.deployments!.entities,new Map(),0,1,config.groundFronts!).pairs.length,1);
  const fresh=resolve(clear);
  assert.equal(fresh.events.length,1);assert.equal(fresh.receipts[0]!.duration!.previous,0);
  assert.notEqual(fresh.receipts[0]!.dice.digest,first.dice.digest);
});
