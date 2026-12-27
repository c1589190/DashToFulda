import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { listenViewerServer } from '../../src/viewer/server.js';
import { readCurrentPointer } from '../../src/storage/campaign-store.js';
import { findChromium,launchChromium } from '../browser-helpers.js';
import { setupRuntime, prepareFrozenRound0, TOKENS } from '../runtime-helpers.js';

function fixture(){
  const env=setupRuntime('gm-timeline');
  const {referee,host}=prepareFrozenRound0(env,{withAction:true});
  const s=env.getService();
  for(const trialId of ['first','second']){
    const r=s.runTrial(host,{operationId:`run-${trialId}`,trialId,refereeInput:referee as never});
    assert.equal(r.status,'completed');
  }
  s.signTrial(host,{operationId:'sign-second',trialId:'second'});
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:true});
  return {s,host,saveDir:env.saveDir};
}
const headers={'sec-fetch-site':'same-origin','x-fulda-workbench':'local'};
async function connect(url:string,token:string){
  const login=await fetch(new URL('/api/viewer-session',url),{method:'POST',headers:{...headers,origin:new URL(url).origin,authorization:`Bearer ${token}`}});
  assert.equal(login.status,204);
  const cookie=login.headers.get('set-cookie')!.split(';')[0]!;
  return (path:string,extra={})=>fetch(new URL(path,url),{headers:{...headers,cookie,...extra}});
}

test('GM 未获分派也可只读核查候选；签署、缺档、版本、撤权与正式发布分离',async t=>{
  const {s,host,saveDir}=fixture();
  const viewer=await listenViewerServer({saveDir,port:0,runtime:s,readOnly:true});
  t.after(async()=>{await viewer.close();rmSync(saveDir,{recursive:true,force:true})});
  const get=await connect(viewer.url,TOKENS.gm2);
  const api='/api/gm-timeline';
  assert.equal((await fetch(new URL(api,viewer.url),{headers})).status,401);
  for(const extra of [{authorization:'Bearer invalid'},{'sec-fetch-site':'cross-site'}])assert.equal((await get(api,extra)).status,403);
  assert.equal((await get('/api/runtime/timeline/nodes')).status,403);
  const before=readFileSync(s.store.roundPath(0));
  const projection=await (await get('/api/projection')).json();
  assert.equal(projection.capabilities.role,'GM');
  assert.equal(projection.capabilities.manage,false);
  assert.equal(projection.currentHour,0);
  const index=await (await get(api)).json();
  const trials=index.entries.filter((e:{trial?:string})=>e.trial);
  assert.deepEqual(trials.map((e:{title:string})=>e.title),['H+4 · 已被替代','H+4 · 已签署待发布']);
  const query=`${api}?version=${index.version}&key=`;
  assert.equal((await get(query+'../foo')).status,404);
  const secondSession=await connect(viewer.url,TOKENS.gm2);
  assert.equal((await secondSession(query+trials[1].key)).status,409);
  const detail=await (await get(query+trials[1].key)).json();
  assert.equal(detail.node.trace.signed,true);
  assert.equal(detail.node.state.hour,4);
  assert.equal((await (await get(query+trials[0].key)).json()).node.trace.signed,false);
  assert.deepEqual(readFileSync(s.store.roundPath(0)),before);
  assert.equal(readCurrentPointer(saveDir).hour,0);
  const file=s.store.trialPath(0,'second'),saved=readFileSync(file);
  rmSync(file);
  assert.equal((await get(query+trials[1].key)).status,404);
  const damaged=JSON.parse(saved.toString());damaged.result.openingDigest='invalid';
  writeFileSync(file,JSON.stringify(damaged));
  assert.equal((await get(query+trials[1].key)).status,404);
  writeFileSync(file,saved);
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:false});
  s.publishRound(host,{operationId:'publish-tested'});
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:true});
  assert.equal((await get(query+trials[1].key)).status,409);
  const published=await (await get(api)).json();
  assert.equal(published.entries.filter((e:{linked?:string})=>e.linked).length,1);
  assert.equal(published.entries.at(-1).key,trials[1].key);
  writeFileSync(s.store.roundPath(0),before);
  const interrupted=await (await get(api)).json();
  assert.match(interrupted.entries.at(-1).note,/待恢复/);
  assert.deepEqual(readFileSync(s.store.roundPath(0)),before);
  s.revokeParticipant(host,{operationId:'remove-gm',participantId:'gm-2',reason:'测试换任'});
  assert.equal((await get(api)).status,401);
});

test('同一工作台：GM 桌面与窄屏复核、切换、发布跟进与撤权',async t=>{
  if(!findChromium()||typeof WebSocket==='undefined')return t.skip('需 Chromium 及 WebSocket');
  const {s,host,saveDir}=fixture();
  const viewer=await listenViewerServer({saveDir,port:0,runtime:s});
  const browser=await launchChromium();
  t.after(async()=>{await browser.close();await viewer.close();rmSync(saveDir,{recursive:true,force:true})});
  const js=(body:string)=>browser.evaluate(`(()=>{const q=s=>document.querySelector(s);${body}})()`);
  const wait=(body:string)=>browser.waitFor(`(()=>{const q=s=>document.querySelector(s);return ${body}})()`,15000);
  await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await wait(`q('form input[type=password]')`);
  await js(`q('input').value=${JSON.stringify(TOKENS.gm2)};q('form').requestSubmit()`);
  await wait(`q('#loading')?.hidden && q('#timeline [data-review-key]')`);
  for(const width of [1366,390]){
    await browser.viewport(width,800);
    await js(`q('#branch-toggle').click()`);
    await wait(`q('#branch-desk[open] [data-kind=candidate]')`);
    assert.equal(await js(`return q('#gm-status b').textContent==='GM' && !q('#tl-fork') && q('#ops-toggle').hidden && !q('#chat-toggle').offsetWidth`),true);
    await js(`const buttons=document.querySelectorAll('[data-kind=candidate]');buttons[0].click();buttons[1].click()`);
    await wait(`q('#gm-evidence').textContent.includes('已签署待发布') && q('#gm-evidence details')`);
    assert.equal(await js(`return q('#branch-desk').getBoundingClientRect().top>=0 && q('#tl-close').getBoundingClientRect().right<=innerWidth && q('#timeline .active').textContent.includes('second')`),true);
    await js(`q('#gm-review [data-event]').click()`);
    await wait(`q('#gm-event') && !q('#branch-desk').open`);
    assert.equal(await js(`return q('#gm-status').textContent.includes('底图 H+0') && q('#current-time').textContent==='H+0'`),true);
    await js(`q('#latest').click()`);
    await wait(`!q('#gm-event') && q('#timeline .active')?.dataset.hour==='0.25'`);
  }
  await js(`q('#branch-toggle').click();document.querySelectorAll('[data-kind=candidate]')[1].click()`);
  await wait(`q('#gm-evidence').textContent.includes('已签署待发布')`);
  await js(`q('#gm-review [data-event]').click()`);
  const view=await js(`return q('#map').dataset.view`);
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:false});
  s.publishRound(host,{operationId:'browser-publish'});
  s.store.writeCampaign({...s.store.readCampaign()!,externalCommand:true});
  await wait(`q('#current-time').textContent==='H+4' && q('#gm-event') && q('#gm-evidence').textContent.includes('转到对应正式战果')`);
  assert.equal(await js(`return q('#map').dataset.view`),view);
  assert.deepEqual(browser.getExceptions(),[]);
  s.revokeParticipant(host,{operationId:'gm-out',participantId:'gm-2',reason:'换任'});
  await wait(`!q('#map') && !q('#gm-evidence')`);
});

test('禁阅私令时不返回冻结引用和确认明细；独审不能借时间线取得候选',async t=>{
  const {s,saveDir}=fixture();
  const viewer=await listenViewerServer({saveDir,port:0,runtime:s,privateOrders:false});
  t.after(async()=>{await viewer.close();rmSync(saveDir,{recursive:true,force:true})});
  const get=await connect(viewer.url,TOKENS.gm);
  const failed=s.store.readRound(0)!;
  const {createdAt,createdBy}=failed.trials[0]!;
  failed.trials.push({trialId:'no-file',createdAt,createdBy,status:'failed',errorCode:'NEEDS_RULING',errorPhase:'3B',missing:['PRIVATE_MESSAGE']});
  s.store.writeRound(failed);
  const index=await (await get('/api/gm-timeline')).json();
  assert.equal(index.entries.length,3);
  assert.match(index.entries[2].note,/3B.*待裁/);
  assert.doesNotMatch(JSON.stringify(index),/PRIVATE_MESSAGE/);
  const detail=await (await get(`/api/gm-timeline?version=${index.version}&key=${index.entries[1].key}`)).json();
  assert.equal(detail.orders,undefined);
  assert.deepEqual(detail.node.trace.confirmations,[]);
  const round=s.store.readRound(0)!;
  round.review={reviewerId:'gm-1'} as typeof round.review;
  s.store.writeRound(round);
  assert.equal((await get('/api/gm-timeline')).status,401);
});
