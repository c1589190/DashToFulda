import test from 'node:test';
import assert from 'node:assert/strict';
import {groundFronts,groundCoverage,intersectionLength,type GroundDisk} from '../src/simulation/r2-ground-fronts.js';
import {battleReviews,unopposedFronts} from '../src/review/battle-location.js';
import {groundDistance} from '../src/simulation/r2-distance.js';
import {supplyFlows,debitElapsedSupply} from '../src/readiness/supply.js';
import {parseReadinessRules} from '../src/readiness/rules.js';
import {applyLoss} from '../src/deployment/ledger.js';
import {reattachFormation} from '../src/deployment/state-ops.js';
import {projectR2Receipts} from '../src/review/r2-projection.js';
import {deploymentStrength} from '../src/deployment/strength.js';
import {assignGroundGroups,checkGroundBalance,groundQuotas} from '../src/simulation/r2-ground-allocation.js';
import {r2PointAt} from '../src/simulation/r2-contacts.js';
import {groundScan} from '../src/simulation/r2-ground-scan.js';
import {r2CampaignRules} from '../src/simulation/r2-campaign-rules.js';
import {syncUnitProjection} from '../src/deployment/projection.js';
import {writeCombatManifest} from '../src/storage/combat-resources.js';
import {runR2CampaignGround} from '../src/simulation/r2-isolated-round.js';
import {AwaitingDice,DiceGate,type DiceChoice} from '../src/simulation/interactive-dice.js';
import {makeTempDir} from './helpers.js';
import {createR2CampaignSample} from './r2-campaign-helpers.js';
import {a,b,freeze,fixture} from './r2-isolated-helpers.js';
const disk=(id:string,x:number,radius:number,side:GroundDisk['side']='red',y=0)=>({id,x,y,radius,side});
const blue=disk('blue',0,30,'blue');
const settings={version:'ground-fronts-v1' as const,minimumKm:5,latitude:0,discoveryKm:20,pointWeightKm:0.1,maxLengthKm:60*Math.PI,
  radii:{[a]:{km:30,source:'formation' as const},[b]:{km:18,source:'scenario' as const},east:{km:18,source:'scenario' as const}}};
const position=(km:number)=>({lon:10+km/(6371*Math.PI/180),lat:0});

test('先并后交：外切、包含、重合、孔洞、分段和独立交叠',()=>{
  const example=[blue,disk('west',-20,18),disk('east',20,18)];
  const result=groundFronts(example);
  assert.equal(result.groups.length,3);assert.equal(result.faces.length,2);
  assert.deepEqual(result,groundFronts([...example].reverse()));
  for(const f of result.faces) assert.ok(Math.abs(f.length-102.695)<0.001);
  assert.equal(groundFronts([blue,disk('r',50,19)]).faces.length,0);
  assert.equal(groundFronts([blue,disk('r',50,20)]).faces[0]!.length,0);
  assert.equal(groundFronts([blue,disk('r',0,30)]).faces.length,1);
  assert.equal(groundFronts([blue,disk('r',2,5),disk('s',2,5)]).faces[0]!.length,10*Math.PI);
  const split=groundFronts([blue,disk('r',0,30)],70);
  assert.equal(split.faces.length,3);assert.ok(split.faces.every(f=>Math.abs(f.length-20*Math.PI)<1e-9));
  const ring=Array.from({length:6},(_,i)=>disk(String(i),10*Math.cos(i*Math.PI/3),6,'red',10*Math.sin(i*Math.PI/3)));
  assert.equal(groundFronts([blue,...ring]).faces.length,2);
  const bridged=[disk('large',0,10,'blue'),disk('a',-10,3),disk('b',10,3),disk('bridge',0,10,'red',8)];
  const merged=groundFronts(bridged);
  assert.equal(merged.groups.length,2);
  assert.equal(groundFronts(bridged.slice(0,3)).groups.length,3);
  const tangent=groundFronts([blue,disk('r',-5,5),disk('s',5,5)]);
  assert.equal(tangent.faces.length,2);
  assert.equal(intersectionLength(30,5,0),10*Math.PI);
  const long=groundDistance(30,25,40)!;
  assert.ok(Math.abs(long.length-82.7801)<0.001 && Math.abs(long.intensity-0.4599)<0.0001);
});

test('配额守恒、同余稳定、点接触和全禁投',()=>{
  const targets=[60,30,10].map((length,i)=>({id:`${i}`,length}));
  assert.deepEqual(groundQuotas(100,0.8,targets).map(t=>t.quota),[48,24,8]);
  assert.deepEqual(groundQuotas(11,1,targets),groundQuotas(11,1,[...targets].reverse()));
  assert.deepEqual(groundQuotas(5,1,targets.map(t=>({...t,length:0}))).map(t=>t.quota),[2,2,1]);
  assert.ok(groundQuotas(100,1,targets.map(t=>({...t,weight:0}))).every(t=>!t.quota));
});

test('群界使用完整连通块：含后排、内含圆，排除远群；交界分段不截断群界',()=>{
  const disks=[blue,disk('front',29,10),disk('back',45,10),disk('inner',44,3),disk('far',80,5)];
  const {faces}=groundFronts(disks,20);
  assert.ok(faces.length>1);
  for(const face of faces) {
    const {coverage,disks:members}=groundCoverage(disks,face);
    assert.deepEqual(members.map(d=>d.id),['back','blue','front','inner']);
    assert.deepEqual(coverage,groundCoverage([...disks].reverse(),face).coverage);
    const red=coverage.find(g=>g.side==='red')!;
    assert.deepEqual(red.members,['back','front','inner']);
    assert.ok(red.arcs.every(a=>a.disk!=='inner'));
    const length=red.arcs.reduce((n,a)=>n+(a.to-a.from)*10,0);
    assert.ok(Math.abs(length-(40*Math.PI-intersectionLength(10,10,16)!))<1e-8);
  }
});

function trial(noRetreat=false,reverse=false,sameFace=false,frontage?:number,midline=false) {
  const sample=createR2CampaignSample(), saveDir=makeTempDir('r2-ground-fronts');
  let state=structuredClone(sample.openingState);
  const selection=sample.service.getCombatRules(sample.host).selection!;
  const groundFronts=midline ? {...settings,version:'ground-fronts-v2'} : settings;
  const config=r2CampaignRules.parse({...selection.rules.r2Campaign as object,groundFronts,frontage});
  const root=state.formations.nodes.find(n=>n.id===a)!;
  root.direct.personnel.value=20;
  for(const id of ['one','two']) {
    const child=structuredClone(root);child.id=id;child.parent_id=a;child.direct.personnel.value=40;
    state.formations.nodes.push(child);
  }
  const west=state.deployments!.entities.find(e=>e.id===b)!;
  west.location=position(sameFace?-8:-20);
  state.deployments!.entities.push({...structuredClone(west),formationNodeId:'east',id:'east',location:position(sameFace?12:20)});
  state.formations.nodes.push({...structuredClone(state.formations.nodes.find(n=>n.id===b)!),id:'east'});
  state.commandAssignments.east='red:fulda';
  const lane=config.lanes.find(l=>l.id==='red-route-2')!;
  for(const [id,x] of [['west',-20],['east',20]] as const) config.lanes.push({...lane,id,from:position(x),to:position(x*2),withdrawalFor:'red'});
  if(!noRetreat) config.lanes.find(l=>l.id==='blue-route-2')!.withdrawalFor='blue';
  if(reverse) state.deployments!.entities.reverse();
  const tactics=fixture('tactics-r2');tactics.presets.at(-1).reserve=20;
  selection.rules={...selection.rules,r2Campaign:JSON.parse(JSON.stringify(config)),dynamicGround:fixture('dynamic-r2'),tactics};
  state.combatRules=writeCombatManifest(saveDir,selection);
  state=syncUnitProjection(state);
  const orders=freeze(state,{advance:true,routeLaneIds:['blue-route-1'],preset:'preserve',tactics});
  const run=(choice?:DiceChoice)=>runR2CampaignGround(saveDir,state,orders,state.hour+4,config,new Map(),undefined,false,
    undefined,undefined,undefined,new DiceGate('ground','host','2026-10-01T00:00:00.000Z',choice));
  const resume=(s:typeof state)=>runR2CampaignGround(saveDir,s,freeze(s,{hold:true}),s.hour+4,config,new Map(),undefined,false);
  return {run,state,config,resume,orders};
}

test('多单位同面只判一次，按实际上场对手加权，未获正面的单位不入账',()=>{
  for(const frontage of [undefined,30]) {
    const {run,orders}=trial(false,false,true,frontage);
    let event;
    try { run(); } catch(e) { if(!(e instanceof AwaitingDice)) throw e; event=e.event; }
    assert.ok(event);
    const result=run({eventId:event.eventId,mode:'manual',roll:event.cells[0]!+event.cells[1]!+1});
    assert.equal(result.receipts.length,1);
    const receipt=result.receipts[0]!, lock=receipt.fire.ground!;
    const {actions,movements,coverage}=result.execution!;
    const summary={schemaVersion:1 as const,actions,movement:movements,engagements:result.receipts,coverage};
    const {review}=battleReviews(summary,orders).get(receipt.contest)!;
    assert.deepEqual(event.map?.front,review.front);
    assert.deepEqual(event.map?.site,battleReviews(summary,orders).get(receipt.contest)!.site);
    assert.doesNotMatch(JSON.stringify(event.map),/ledger|candidateId|actionId|tacticDigest|supply/);
    assert.equal(review.front!.disks.length,3);
    assert.equal(review.front!.coverage.length,2);
    assert.equal(review.front!.groups.length,3);
    assert.equal(review.forces!.length,frontage?2:4);
    assert.ok(review.forces!.every(f=>f.strength && f.matchup));
    assert.equal(lock.matchups.length,review.forces!.length);
    assert.equal(battleReviews(summary).get(receipt.contest)!.review.front,undefined);
    const direct=lock.matchups.find(m=>m.deploymentId===receipt.effects.motion.a.deploymentId)!;
    assert.ok(direct.opponents.includes(receipt.effects.motion.b.deploymentId));
    assert.ok(Math.abs(direct.distance.km-(frontage?12:10))<1e-8);
    assert.ok(Math.abs(receipt.distance!.km-12)<1e-8);
    assert.equal(direct.opponents.length,frontage?1:2);
    assert.equal(review.forces!.filter(f=>f.party==='a').reduce((n,f)=>n+f.shares,0),frontage??80);
    const snapshot=coverage!.find(r=>r.contests.length)!;
    const passive=unopposedFronts({...summary,engagements:[],coverage:[{...snapshot,notes:{[lock.face.id]:'NO_INITIATOR'}}]});
    assert.deepEqual(passive[0]!.front.coverage,review.front!.coverage);
  }
});

function resolvePair(noRetreat=false,reverse=false,midline=false) {
  const {run,state,resume}=trial(noRetreat,reverse,false,undefined,midline);
  const next=(choice?:DiceChoice)=>{
    try { run(choice); } catch(e) { if(e instanceof AwaitingDice) return e.event; throw e; }
    throw Error('未等待下一骰');
  };
  const first=next();
  const pick=(event:typeof first):DiceChoice=>({eventId:event.eventId,mode:'manual',roll:event.forces.some(f=>f.id===b)?1:100});
  assert.equal(first.forces.find(f=>f.side==='blue')!.shares,40);
  const second=next(pick(first));assert.notEqual(first.eventId,second.eventId);
  assert.deepEqual(next(),second);
  assert.deepEqual(next({...pick(second),eventId:first.eventId}),second);
  assert.throws(()=>run({...pick(second),eventId:'stale'}),/DICE_EVENT_CHANGED/);
  const result=run(pick(second));assert.equal(result.receipts.length,2);
  return {result,state,run,resume};
}

for(const midline of [false,true]) test(`${midline?'中点线':'周长'}两面首骰前拆实编、主持逐骰重启、各按原判行进`,()=>{
  const {result,state,run,resume}=resolvePair(false,false,midline);
  const positions=new Set<number>();
  for(const r of result.receipts) {
    const red=r.effects.motion.b.deploymentId, blue=r.effects.motion.a.deploymentId;
    assert.equal(r.effects.outcome,red===b?'a-decisive':'b-decisive');
    assert.equal(r.fire.ground!.groups.find(g=>g.source===a)!.people,40);
    assert.equal(!!r.fire.ground!.face.lines,midline);
    assert.equal(r.fire.ground!.meleeLossMultiplier,undefined);
    positions.add(result.candidateState.units[blue]!.location!.lon);
  }
  assert.equal(result.candidateState.units[a]!.personnel,20);
  positions.add(result.candidateState.units[a]!.location!.lon);
  assert.equal(positions.size,3);
  assert.equal(state.units[a]!.personnel,100);
  const following=resume(JSON.parse(JSON.stringify(result.candidateState)));
  assert.equal(following.receipts.length,0);
  for(const id of [a,...result.receipts.map(r=>r.effects.motion.a.deploymentId)]) {
    assert.deepEqual(following.candidateState.units[id]!.location,result.candidateState.units[id]!.location);
    assert.equal(following.candidateState.units[id]!.personnel,result.candidateState.units[id]!.personnel);
  }
  assert.deepEqual(run().candidateState,result.candidateState);
  const execution=result.execution!;
  const ledger=execution.coverage!.find(row=>row.contests.length)!.ledger;
  const units=ledger.filter(r=>r.seat==='blue:fulda');
  assert.deepEqual(units.map(u=>u.people).sort(),[20,40,40]);
  assert.equal(new Set(units.flatMap(u=>u.nodeIds)).size,3);
  const seat=projectR2Receipts({schemaVersion:1,actions:execution.actions,movement:execution.movements,engagements:result.receipts,coverage:execution.coverage},'blue:fulda');
  assert.doesNotMatch(JSON.stringify(seat),/red-1st-armor|radius|groundGroup|ledger|opponents/);
  for(const g of result.receipts) {
    const id=g.effects.motion.a.deploymentId;
    assert.throws(()=>reattachFormation(result.candidateState,id,{reattachmentBasis:'合成归建'}),/GROUND_REATTACHMENT_CONFLICT/);
  }
});

test('颠倒部署顺序不改变实投，缺退路只标记败群待裁，原判俱在',()=>{
  const {result}=resolvePair(true,true);
  const loss=result.receipts.find(r=>r.effects.outcome==='b-decisive')!;
  assert.equal(loss.effects.motion.a.status,'needs-ruling');assert.equal(loss.effects.reviewable,false);
  assert.equal(result.receipts.filter(r=>r.effects.reviewable).length,1);
  const pairs=(round:typeof result)=>round.receipts.map(r=>[r.effects.motion.a.deploymentId,r.effects.motion.b.deploymentId,r.dice.roll]).sort();
  assert.deepEqual(pairs(result),pairs(resolvePair().result));
});

test('分遣按容量分摊需求和补入，重载同地按人归建，聚合损失与通路失效拒拆',()=>{
  const {state,config}=trial();
  const rules=parseReadinessRules(fixture('readiness-r2').rules.readiness);
  const split=()=>assignGroundGroups(state,a,[{id:'west',length:10},{id:'east',length:10}],0.8,state.hour*3600,config);
  const asymmetric=assignGroundGroups(state,a,[{id:'a',length:1},{id:'b',length:4}],1,state.hour*3600,config);
  assert.deepEqual(asymmetric.groups.map(g=>g.people),[0,80]);
  const {state:copy,groups}=split();
  const ids=groups.flatMap(g=>g.deploymentIds);
  const units=copy.deployments!.entities.filter(e=>[a,...ids].includes(e.id));
  const flows=units.flatMap(u=>supplyFlows(structuredClone(u.readiness!),rules,{status:'cutoff',withdrawal:'open',source:'graph',throughput:0,allow:[]},'engage','normal'));
  assert.equal(debitElapsedSupply(flows,900).reduce((s,r)=>s+r.consumed,0),0.5);
  const recovered=ids.reduce((s,id)=>reattachFormation(s,id,{reattachmentBasis:'同地归建'}),JSON.parse(JSON.stringify(copy)) as typeof copy);
  const parent=recovered.deployments!.entities.find(e=>e.id===a)!;
  assert.equal(parent.readiness!.flowShares!.reserve,1);
  assert.equal(recovered.units[a]!.personnel,100);
  assert.deepEqual(parent.readiness!.supply,state.deployments!.entities.find(e=>e.id===a)!.readiness!.supply);
  const damaged=applyLoss(state,{id:'aggregate',deploymentId:a,personnel:1}).state;
  assert.throws(()=>assignGroundGroups(damaged,a,[{id:'west',length:10},{id:'east',length:10}],0.8,state.hour*3600,config),/UNRESOLVED_AGGREGATE_LOSS/);
  delete config.openingRoutes![a];
  assert.throws(split,/GROUND_ROUTE_REASSESSMENT_REQUIRED/);
});

test('分遣守恒：全估算、混合来源和已有直属战损；拒绝重复、遗漏和同总量串账',()=>{
  for(const mixed of [false,true]) {
    const {state,config}=trial();
    for(const n of state.formations.nodes.filter(n=>[a,'one','two'].includes(n.id))) {
      const status=mixed && n.id==='one' ? 'known' : 'estimated';
      n.direct.personnel.status=status;
      n.direct.equipment={tank:{status,value:4}};
    }
    const damaged=applyLoss(state,{id:'direct',formationNodeId:'two',personnel:2,equipment:{tank:1}}).state;
    const before=deploymentStrength(damaged,a);
    const split=()=>assignGroundGroups(damaged,a,[{id:'east',length:1},{id:'west',length:1}],0.84,state.hour*3600,config);
    const result=split();
    assert.deepEqual(result,split());
    const ids=[a,...result.groups.flatMap(g=>g.deploymentIds)];
    assert.equal(ids.length,3);
    const after=ids.map(id=>deploymentStrength(result.state,id));
    assert.equal(before.personnel.total,98);assert.equal(before.personnel.estimatedValue,mixed?58:98);
    assert.equal(before.equipment.tank!.total,11);assert.equal(before.equipment.tank!.estimatedValue,mixed?7:11);
    checkGroundBalance(before,after);
    for(const bad of ['duplicate','missing','people','equipment','model']) {
      const rows=structuredClone(after), root=rows[0]!;
      if(bad==='duplicate') rows[1]!.includedNodeIds=[...root.includedNodeIds];
      if(bad==='missing') rows.pop();
      if(bad==='people') {root.personnel.estimatedValue--;root.personnel.knownValue++;}
      if(bad==='equipment') {root.equipment.tank!.knownValue++;root.equipment.tank!.estimatedValue--;}
      if(bad==='model') root.equipment.extra={...root.equipment.tank!};
      assert.throws(()=>checkGroundBalance(before,rows),/GROUND_BALANCE_MISMATCH/);
    }
  }
});

test('同刻按方向发现，扫描跨过圆边的首秒',()=>{
  const {state}=trial();const units=state.deployments!.entities.filter(e=>[a,b].includes(e.id));
  units.find(e=>e.id===b)!.location=position(60);
  const path={fromSecond:0,toSecond:60,from:position(60),to:position(0)};
  assert.equal(groundScan(units,new Map([[b,path]]),0,60,settings).boundary,12);
  units.find(e=>e.id===b)!.location=position(40);
  const scan=groundScan(units,new Map(),12,60,{...settings,radii:{...settings.radii,[a]:{...settings.radii[a]!,discoveryKm:45}}});
  assert.equal(scan.pairs[0]!.blueSees,true);assert.equal(scan.pairs[0]!.redSees,false);
  const target=units.find(e=>e.id===b)!;
  const route={...path,toSecond:120,to:position(-60)};
  let cursor=0;
  const changes=[];
  for(let s=0;s<120;s++) {
    target.location=r2PointAt(route,s);
    const ref=groundScan(units,new Map(),s,s+1,settings);
    if(cursor===s) {
      const step=groundScan(units,new Map([[b,{...route,from:target.location,fromSecond:s}]]),s,120,settings);
      changes.push({second:s,contact:!!step.pairs.length,seen:step.pairs[0]?.blueSees});
      cursor=step.boundary;
    }
    assert.equal(changes.at(-1)!.contact,!!ref.pairs.length);
    assert.equal(changes.at(-1)!.seen,ref.pairs[0]?.blueSees);
  }
  assert.deepEqual(changes.map(r=>r.second),[0,12,40,81,109]);
  target.location=position(48);
  const graze=groundScan(units,new Map([[b,{...path,from:target.location,to:position(55)}]]),0,60,settings);
  assert.equal(graze.faces[0]!.length,0);
  assert.equal(graze.pairs[0]!.grazing,true);
  assert.equal(groundScan(units,new Map(),0,60,settings).pairs[0]!.grazing,false);
});
