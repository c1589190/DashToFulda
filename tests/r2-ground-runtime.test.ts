import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { loadPublishedChain,parseRoundHistory } from '../src/storage/campaign-store.js';
import { listenViewerServer } from '../src/viewer/server.js';
import { findChromium,launchChromium } from './browser-helpers.js';
import { createR2CampaignSample,openR2Round,publishR2Recon,submitR2Order } from './r2-campaign-helpers.js';
import { a,b } from './r2-isolated-helpers.js';
import { forkFromOpening,signReplaySteps,upgradeEnv } from './timeline-helpers.js';

function twoNodes() {
  const env=createR2CampaignSample({fuldaH0:true,groundFronts:{radius:5,durationBands:[[0,0],[7200,1],[14400,1.5]]}});
  const {host,principals,seatIds,saveDir}=env;
  for(const hour of [0,4]) {
    const service=env.restart();
    openR2Round(service,host,hour);
    for(const seat of seatIds) submitR2Order(service,principals[seat]!,seat,hour,'recon');
    publishR2Recon(service,host,hour);
    for(const seat of seatIds) submitR2Order(service,principals[seat]!,seat,hour,'orders',seat==='blue:fulda' ? {
      actionId:`intercept-${hour}`,type:'attack',targetUnit:a,parameters:{engagementAuthorization:'active'},
    } : seat==='red:fulda' ? {actionId:`defend-${hour}`,type:'defend',targetUnit:b} : undefined);
    service.freezeOrders(host,{operationId:`freeze-${hour}`});
    service.setInteractiveDice(host,{operationId:`enable-${hour}`,openingHour:hour,enabled:true});
    const trial=service.runTrial(host,{operationId:`trial-${hour}`,refereeInput:env.referee(hour)});
    if(!hour) {
      assert.equal(trial.status,'awaiting_dice');
      const event=service.diceStatus(host,hour).pending!;
      assert.equal(service.submitDice(host,{openingHour:hour,operationId:'choose',choice:{eventId:event.eventId,mode:'manual',
        roll:event.cells[0]!+event.cells[1]!+1}}).status,'completed');
    } else {
      assert.equal(trial.status,'completed');
      assert.deepEqual(service.diceStatus(host,hour).results,[]);
    }
    assert.equal(env.state().hour,hour);
    const resumed=env.restart();
    assert.equal(resumed.diceStatus(host,hour).pending,undefined);
    resumed.signTrial(host,{operationId:`sign-${hour}`});
    resumed.publishRound(host,{operationId:`publish-${hour}`});
    assert.equal(env.state().hour,hour+4);
  }
  const rounds=loadPublishedChain(saveDir).rounds.map(r=>r.history);
  assert.equal(rounds.length,2);
  const [first,next]=rounds.map(r=>r.r2!.engagements[0]!);
  assert.deepEqual(next!.dice,first!.dice);
  assert.equal(next!.fire.series,first!.contest);
  assert.equal(next!.duration!.previous,first!.duration!.seconds);
  assert.equal(next!.effects.motion.a.organization.points,0);
  // 侦察阶段不算交火；第二轮新增预算不足 1 人，兑现前一轮余量后仍应留在同一直属池。
  assert.equal(next!.duration!.cumulative,27000);
  const old=first!.losses.find(l=>l.nodeId===a && !l.equipmentId)!.checkpoint;
  const budget=next!.lossInputs.find(p=>p.deploymentId===a && !p.equipmentId)!.amount;
  const debit=next!.losses.find(l=>l.nodeId===a && !l.equipmentId)!;
  assert.ok(budget>0);assert.equal(debit.whole,0);
  assert.equal(debit.checkpoint.remainderUnits,old.remainderUnits+Math.round(1e6*budget));
  assert.equal(readdirSync(join(saveDir,'drafts')).filter(f=>f.startsWith('r2-') && f.endsWith('.json')).length,1);
  return {env,rounds};
}

test('节点续战：工作档重启、签署发布和跨两轮忠实重推，原骰只提交一次',()=>{
  const {env,rounds}=twoNodes();
  upgradeEnv(env);
  const branch=forkFromOpening(env),service=env.getService();
  const targetNodeId=service.listTimelineNodes(env.host).formal.headNodeId;
  const trial=service.startTimelineReplay(env.host,{operationId:'faithful',branchId:branch.branchId,targetNodeId});
  const result=signReplaySteps(env,trial);
  assert.equal(result.status,'completed');assert.equal(result.steps.length,2);
  const events=result.steps.map(step=>parseRoundHistory(env.saveDir,step.historyPath!).r2!.engagements[0]!);
  assert.equal(events[0]!.dice.origin!.diceDigest,rounds[0]!.r2!.engagements[0]!.dice.digest);
  assert.deepEqual(events[0]!.dice,events[1]!.dice);
  assert.deepEqual(events[1]!.lossInputs,rounds[1]!.r2!.engagements[0]!.lossInputs);
  assert.deepEqual(loadPublishedChain(env.saveDir).rounds.map(r=>r.history.digest),rounds.map(r=>r.digest));
});

test('节点续战：主持地图显示本段有效时长、累计时长和原判，桌面与窄屏可见',async t=>{
  if(!findChromium() || typeof WebSocket==='undefined') return t.skip('Chromium 或 WebSocket 不可用');
  const {env}=twoNodes();
  const viewer=await listenViewerServer({saveDir:env.saveDir,runtime:env.getService(),port:0});
  t.after(()=>viewer.close());
  const browser=await launchChromium();t.after(()=>browser.close());
  await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await browser.waitFor(`document.querySelector('#loading')?.hidden && document.querySelector('#timeline button[data-hour="8"]')`,20000);
  await browser.evaluate(`document.querySelector('#timeline button[data-hour="8"]').click()`);
  await browser.waitFor(`document.querySelector('#map').dataset.battleMarkers==='1'`);
  await browser.evaluate(`document.querySelector('#battle-count').click()`);
  for(const width of [1366,390]) {
    await browser.viewport(width,800);
    await browser.waitFor(`(()=>{
      const row=[...document.querySelectorAll('#battle-map .front-key strong')].find(el=>el.textContent.includes('续战 · 沿用首次战果'));
      const c=document.querySelector('#map');
      if(innerWidth!==${width} || c.width!==Math.round(c.clientWidth*Math.min(2,devicePixelRatio)) || !row ||
        !row.textContent.includes('新增战损系数 0.9375') || !row.textContent.includes('累计 7:30:00'))return false;
      row.scrollIntoView({block:'center'});
      const p=row.getBoundingClientRect();return p.height>0 && document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)===row;
    })()`).catch(async error=>{
      t.diagnostic(JSON.stringify(await browser.evaluate(`(()=>{
        const c=document.querySelector('#map'),p=document.querySelector('#battle-map .front-key strong')?.getBoundingClientRect();
        return [innerWidth,c.width,c.clientWidth,p?.toJSON(),p && document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)?.tagName];
      })()`)));
      throw error;
    });
  }
  assert.deepEqual(browser.getExceptions(),[]);
});
