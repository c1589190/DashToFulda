import assert from 'node:assert/strict';
import test from 'node:test';
import { applyR2SharedLossBatch, meleeLossAmount } from '../src/deployment/r2-shared-loss.js';
import { battleReviews, unopposedFronts } from '../src/review/battle-location.js';
import { projectR2Receipts } from '../src/review/r2-projection.js';
import { AwaitingDice, DiceGate, type DiceChoice } from '../src/simulation/interactive-dice.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';
import { groundFronts, type GroundDisk, type GroundPoint } from '../src/simulation/r2-ground-fronts.js';
import { groundScan } from '../src/simulation/r2-ground-scan.js';
import { runR2CampaignGround } from '../src/simulation/r2-isolated-round.js';
import { listenViewerServer } from '../src/viewer/server.js';
import { findChromium, launchChromium } from './browser-helpers.js';
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from './r2-campaign-helpers.js';
import { a,b,freeze } from './r2-isolated-helpers.js';

const blue=(x:number,radius:number,y=0,id='B'):GroundDisk=>({side:'blue',x,y,radius,id});
const red=(x:number,radius:number,y=0,id='R'):GroundDisk=>({side:'red',x,y,radius,id});
const fronts=(disks:GroundDisk[],max?:number)=>groundFronts(disks,max,'ground-fronts-v2').faces;
const distance=(p:GroundPoint,q:GroundPoint)=>Math.hypot(p.x-q.x,p.y-q.y);
const near=(value:number,expected:number,tolerance=1e-7)=>assert.ok(Math.abs(value-expected)<tolerance,`${value} ≠ ${expected}`);
const polyLength=(lines:GroundPoint[][])=>lines.reduce((sum,line)=>sum+line.slice(1).reduce((n,q,i)=>n+distance(line[i]!,q),0),0);

test('等圆为公共弦；沿中点线等距切段，位置、来源和对位长度同源',()=>{
  const disks=[blue(0,10),red(12,10)];
  const chord=fronts(disks)[0]!;
  near(chord.length,16);
  near(chord.point.x,6); near(chord.point.y,0);
  assert.equal(chord.arcs.length,0);
  assert.equal(chord.lines!.length,1);
  for(const p of chord.lines![0]!) near(p.x,6);
  const split=fronts(disks,4);
  assert.equal(split.length,4);
  for(const [i,face] of split.entries()) {
    near(face.length,4); near(polyLength(face.lines!),4);
    near(face.contact.B!,4); near(face.contact.R!,4); near(face.pairs[0]!.length,4);
    near(Math.abs(face.point.y),Math.abs(6-i*4));
    if(i) near(distance(face.lines![0]![0]!,split[i-1]!.lines![0]!.at(-1)!),0);
  }
  assert.equal(fronts([blue(0,10),red(21,10)]).length,0);
  const tangent=fronts([blue(0,10),red(20,10)])[0]!;
  assert.equal(tangent.length,0); assert.equal(tangent.contained,undefined);
});

test('不等半径按两边同进度取空间平均，既非弦也非半周长；纵深后排不重复计长',()=>{
  const disks=[blue(0,25),red(17.2971,30),red(18.3839,30,0,'R2'),red(58,14,0,'rear')];
  const face=fronts(disks)[0]!;
  const v1=groundFronts(disks).faces[0]!;
  near(v1.length,136.2124,0.001);
  near(face.length,51.7996,0.0002);
  near(face.point.x,(17.2971+25-30)/2,0.001);
  near(polyLength(face.lines!),face.length);
  assert.equal(face.contained,undefined); assert.equal(face.pairs.length,2);
  assert.equal(face.contact.rear,undefined);
  near(fronts(disks.slice(0,2))[0]!.length,face.length,0.0002);
  assert.deepEqual(fronts([...disks].reverse()),[face]);
  const reversed=disks.map(d=>({...d,side:d.side==='red'?'blue' as const:'red' as const}));
  assert.deepEqual(fronts(reversed)[0]!.lines,face.lines);
});

test('内切及同心时跳到整圈，白刃战要求完整群包含；同色桥、孔洞和多交点不误判',()=>{
  const small=blue(0,10);
  const before=fronts([small,red(20.0001,30)])[0]!;
  near(before.length,31.36124,0.001);
  assert.equal(before.contained,undefined);
  for(const other of [red(20,30),red(12,30),red(0,30),red(0,10)]) {
    const [face]=fronts([small,other]);
    near(face!.length,20*Math.PI);
    assert.ok(face!.contained && face!.arcs.length && !face!.lines);
    assert.equal(groundFronts([small,other]).faces[0]!.contained,undefined);
  }
  const segments=fronts([small,red(0,30)],22);
  assert.equal(segments.length,3);
  for(const s of segments) { assert.ok(s.contained);near(s.length,20*Math.PI/3); }
  // 两个红圆各自都不包含蓝圆，合并后才完全覆盖。
  assert.equal(fronts([small,red(-6,12),red(6,12,0,'R2')])[0]!.contained,true);
  assert.equal(fronts([small,blue(-15,10,0,'other'),red(20,30)])[0]!.contained,undefined);
  const ring=Array.from({length:6},(_,i)=>red(10*Math.cos(i*Math.PI/3),6,10*Math.sin(i*Math.PI/3),`r${i}`));
  const hollow=fronts([blue(0,6),...ring]);
  assert.equal(hollow.length,2); assert.ok(hollow.every(f=>!f.contained));
  const cross=[blue(-6,8),blue(6,8,0,'B2'),red(0,8,-6),red(0,8,6,'R2')];
  const face=fronts(cross)[0]!;
  assert.equal(face.lines!.length,4); near(polyLength(face.lines!),face.length);
  assert.deepEqual(fronts([...cross].reverse()),[face]);
  for(const line of face.lines!) for(const p of line) for(const side of ['blue','red']) {
    assert.ok(cross.some(d=>d.side===side && distance(p,d)<=d.radius+1e-8));
  }
});

function sample(radius:number,meleeLossMultiplier=3) {
  const env=createR2CampaignSample({groundFronts:{radius,meleeLossMultiplier}});
  const state=env.openingState, orders=freeze(state);
  const config=r2CampaignRules.parse(env.service.getCombatRules(env.host).selection!.rules.r2Campaign);
  const run=(choice?:DiceChoice,passive=false)=>runR2CampaignGround(env.saveDir,state,passive?freeze(state,{hold:true}):orders,state.hour+4,
    config,new Map(),undefined,false,undefined,undefined,undefined,new DiceGate('midline','host','2026-10-01T00:00:00.000Z',choice));
  const pending=()=>{
    try { run(); } catch(error) { if(error instanceof AwaitingDice) return error.event; throw error; }
    throw Error('未等待主持判定');
  };
  return {state,config,run,pending,orders};
}

function resolve(radius:number,multiplier:number) {
  const {pending,run,orders}=sample(radius,multiplier);
  const event=pending();
  const result=run({eventId:event.eventId,mode:'manual',roll:event.cells[0]!+event.cells[1]!+1});
  assert.equal(result.receipts.length,1);
  const receipt=result.receipts[0]!;
  assert.equal(receipt.effects.outcome,'draw');
  const {actions,movements,coverage}=result.execution!;
  const summary={schemaVersion:1 as const,actions,movement:movements,engagements:result.receipts,coverage};
  const review=battleReviews(summary,orders).get(receipt.contest)!;
  assert.deepEqual(review.review.front,event.map!.front);
  assert.equal(battleReviews(summary).get(receipt.contest)!.review.front,undefined);
  assert.doesNotMatch(JSON.stringify(projectR2Receipts(summary,'blue:fulda')),/meleeLossMultiplier|contained|opponents|"lines"/);
  assert.deepEqual(run().receipts,result.receipts);
  return receipt;
}

test('白刃战：只放大双方本窗实投损失，保留战术、补给、组织度、原骰，超额封顶',()=>{
  const normal=resolve(18,1),melee=resolve(18,3),cap=resolve(18,20);
  assert.equal(melee.fire.ground!.meleeLossMultiplier,3);
  assert.deepEqual(melee.dice.table,normal.dice.table);
  assert.deepEqual(melee.supply,normal.supply);
  for(const party of ['a','b'] as const) {
    // 两个独立规则包的 effectId 绑定各自原骰摘要，只比较组织度的数值。
    const values=(r:typeof melee)=>{
      const {before,after,points}=r.effects.motion[party].organization;
      return {before,after,points};
    };
    assert.deepEqual(values(melee),values(normal));
  }
  assert.equal(melee.lossInputs.length,4);
  for(const [i,row] of melee.lossInputs.entries()) near(row.amount,normal.lossInputs[i]!.amount*3);
  for(const id of [a,b]) {
    const losses=(receipt:typeof melee)=>receipt.losses.filter(row=>row.nodeId===id).map(row=>row.whole);
    assert.deepEqual(losses(normal),[2,0]); assert.deepEqual(losses(melee),[6,2]); assert.deepEqual(losses(cap),[30,10]);
  }
  const partial=resolve(5,3);
  assert.ok(partial.fire.ground!.face.lines);
  assert.equal(partial.fire.ground!.meleeLossMultiplier,undefined);
  assert.deepEqual(partial.lossInputs,resolve(5,1).lossInputs);
});

test('白刃战不放大上轮余量；直属池汇合时为已有整数留出实投额度',()=>{
  const {state}=sample(18);
  state.formations.nodes.push({id:'child',parent_id:a,name:'下属',side:'blue',direct:{personnel:{status:'known',value:10},equipment:{}}});
  const sources=[a,'child'].map(nodeId=>({nodeId,exposedCount:1,exposedShareSeconds:60}));
  let current=state;
  for(const source of sources) current=applyR2SharedLossBatch(current,{eventId:source.nodeId,atSecond:60,
    pools:[{deploymentId:a,amount:0.75,sources:[source]}]}).state;
  const pool={deploymentId:a,amount:0.1,sources};
  near(meleeLossAmount(current,pool,3),0.3);
  const amount=meleeLossAmount(current,{...pool,amount:0.8},3);
  assert.equal(amount,1);
  const paid=applyR2SharedLossBatch(current,{eventId:'melee',atSecond:120,pools:[{...pool,amount}]});
  assert.deepEqual(paid.receipts.map(r=>r.whole),[1,1]);
  assert.equal(paid.receipts.reduce((n,r)=>n+r.checkpoint.remainderUnits,0),500000);
});

test('白刃战待骰和发布复盘：桌面与窄屏显示整圈及倍率，收起重开不取骰',async t=>{
  if(!findChromium() || typeof WebSocket==='undefined') return t.skip('Chromium 或 WebSocket 不可用');
  const env=createR2CampaignSample({fuldaH0:true,groundFronts:{radius:16}});
  const {service,host,principals,saveDir,seatIds}=env;
  openR2Round(service,host,0);
  for(const seat of seatIds) submitR2Order(service,principals[seat]!,seat,0,'recon');
  publishR2Recon(service,host,0);
  for(const seat of seatIds) submitR2Order(service,principals[seat]!,seat,0,'orders',seat==='blue:fulda' ? {
    actionId:'intercept',type:'move',targetUnit:a,parameters:{routeLaneIds:['blue-route-1'],engagementAuthorization:'active'},
  } : seat==='red:fulda' ? {actionId:'defend',type:'defend',targetUnit:b} : undefined);
  service.freezeOrders(host,{operationId:'freeze'});
  service.setInteractiveDice(host,{operationId:'enable-dice',openingHour:0,enabled:true});
  assert.equal(service.runTrial(host,{operationId:'trial',refereeInput:env.referee(0)}).status,'awaiting_dice');
  const event=service.diceStatus(host,0).pending!;
  assert.equal(event.map!.front.meleeLossMultiplier,3);
  const viewer=await listenViewerServer({saveDir,runtime:service,port:0});
  t.after(()=>viewer.close());
  const browser=await launchChromium();
  t.after(()=>browser.close());
  await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await browser.waitFor(`document.querySelector('#dice-desk[open] #dice-roll')`,20000);
  for(const width of [1366,390]) {
    await browser.viewport(width,720);
    await browser.waitFor(`(()=>{
      const q=s=>document.querySelector(s),c=q('#map');
      const visible=e=>{const p=e.getBoundingClientRect();return document.elementFromPoint(p.x+5,p.y+8)===e};
      return innerWidth===${width} && c.dataset.frontLines==='0' && +c.dataset.frontArcs>0 &&
        visible(q('#dice-roll')) && visible(q('#dice-desk .d-time')) && q('#dice-desk .d-time').innerText.includes('白刃战 · 双方战损预算 ×3');
    })()`);
    await browser.evaluate(`document.querySelector('#dice-desk .d-heading button').click()`);
    await browser.waitFor(`document.querySelector('#map').dataset.frontGroups==='0'`);
    await browser.evaluate(`document.querySelector('#dice-toggle').click()`);
    await browser.waitFor(`document.querySelector('#dice-desk[open] #dice-roll')`);
  }
  assert.equal(service.diceStatus(host,0).results.length,0);
  assert.equal(service.submitDice(host,{openingHour:0,operationId:'choose',choice:{eventId:event.eventId,mode:'manual',roll:50}}).status,'completed');
  service.signTrial(host,{operationId:'sign'});service.publishRound(host,{operationId:'publish'});
  await browser.evaluate('location.reload()');
  await browser.waitFor(`document.querySelector('#timeline button[data-hour="4"]')`,20000);
  await browser.evaluate(`document.querySelector('#timeline button[data-hour="4"]').click()`);
  await browser.waitFor(`document.querySelector('#map').dataset.battleMarkers==='1'`);
  await browser.evaluate(`document.querySelector('#battle-count').click()`);
  await browser.waitFor(`document.querySelector('#battle-map .front-key')?.innerText.includes('白刃战 · 双方实投人员和装备战损预算 ×3')`);
  assert.deepEqual(browser.getExceptions(),[]);
});

test('完全包含未交火不取骰也不扣损，运动扫描在进出内切的第一秒重验，配置隔离',()=>{
  const {state,config,run}=sample(18);
  const rules=config.groundFronts!;
  assert.equal(rules.version,'ground-fronts-v2');
  for(const change of [{version:'ground-fronts-v1'},{meleeLossMultiplier:0},{meleeLossMultiplier:Infinity}]) {
    assert.equal(r2CampaignRules.safeParse({...config,groundFronts:{...rules,...change}}).success,false);
  }
  const result=run(undefined,true);
  assert.equal(result.receipts.length,0);
  assert.deepEqual(result.candidateState.lossLedger,state.lossLedger);
  const {movements,actions,coverage}=result.execution!;
  const inactive=unopposedFronts({schemaVersion:1,movement:movements,engagements:[],actions,coverage});
  assert.ok(inactive.some(row=>row.front.contained && !('meleeLossMultiplier' in row.front)));
  const units=structuredClone(state.deployments!.entities.filter(e=>[a,b].includes(e.id)));
  const target=units.find(e=>e.id===b)!;
  const position=(km:number)=>({lon:10+km/(6371*Math.PI/180),lat:0});
  for(const [s,next,inside] of [[0,2,false],[2,29,true],[29,30,false]] as const) {
    target.location=position(15-s);
    const step=groundScan(units,new Map([[b,{fromSecond:s,toSecond:30,from:target.location,to:position(-15)}]]),s,30,rules);
    assert.equal(step.boundary,next); assert.equal(!!step.faces[0]!.contained,inside);
  }
});
