import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { listenViewerServer } from '../../src/viewer/server.js';
import { setupTimelineRuntime, upgradeEnv, forkFromOpening } from '../timeline-helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';

const dispose = (dir: string) => rmSync(dir, { recursive:true, force:true, maxRetries:3 });

test('只读复盘禁止主持分支 GET、POST 和通用调用；待签期间阻止分支更正', async t => {
  const env = setupTimelineRuntime('tl-readonly');
  const { service, host, saveDir } = env;
  const viewer = await listenViewerServer({saveDir, port:0, runtime:service, readOnly:true});
  t.after(async () => { await viewer.close(); dispose(saveDir); });
  for (const [method,path,code] of [['GET','timeline/nodes',403],['POST','timeline/upgrade',405],['POST','call',405]] as const) {
    const result = await fetch(new URL('/api/runtime/'+path,viewer.url), {method, headers:{Authorization:`Bearer ${env.tokens.host}`}});
    assert.equal(result.status,code);
  }
  const projection = await fetch(new URL('/api/projection',viewer.url));
  assert.equal((await projection.json() as {timelineDesk:boolean}).timelineDesk,false);
  assert.equal(service.listTimelineNodes(host).upgradeRequired,true);
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  const replay = service.startTimelineReplay(host,{operationId:'pending',branchId:branch.branchId,
    targetNodeId:service.listTimelineNodes(host).formal.headNodeId});
  assert.ok(replay.review);
  assert.throws(() => service.applyTimelineCorrection(host,{operationId:'stale-edit',branchId:branch.branchId,
    changes:[{target:{kind:'unit.morale',unitId:'blue-11acr'}, expectedValue:'high',newValue:'low'}],reason:'复核'}),
    {code:'ACTIVE_CANDIDATES'});
});

test('时间线浏览器：权限、旧档升级、同刻更正、断线重连、两轮审签及切换', async t => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === 'undefined') return t.skip('缺少 Chromium 或 WebSocket');
  const env = setupTimelineRuntime('tl-browser', {rulePath:'R1',recon:true});
  const {service,saveDir,host} = env;
  const viewer = await listenViewerServer({saveDir,port:0,runtime:service});
  t.after(async () => { await viewer.close(); dispose(saveDir); });
  const browser = await launchChromium(executable);
  const js = (s:string) => browser.evaluate(`(() => {const q = s => document.querySelector(s); ${s}})()`);
  const wait = async (s:string) => {
    try { await browser.waitFor(`document.querySelector('${s}') && !document.querySelector('#branch-desk').hasAttribute('aria-busy')`,15000); }
    catch { throw Error(`${s}: ${await js('return q("#tl-message")?.textContent')} ${browser.getExceptions().join(';')}`); }
  };
  const click = async (id:string) => { await wait('#'+id); await js(`q('#${id}').click()`); };
  for (const site of ['cross-site','same-site','none']) {
    const response = await fetch(new URL('/api/runtime/timeline/nodes',viewer.url),{
      headers:{'Sec-Fetch-Site':site,'X-Fulda-Workbench':'local'},
    });
    assert.equal(response.status,401);
  }
  try {
    await browser.viewport(1366,820);
    await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
    await wait('#branch-toggle:not([hidden])');
    await click('branch-toggle');
    assert.equal(await js(`return document.querySelectorAll('input[type=password]').length`),0);
    await wait('#tl-upgrade');
    await js(`window.confirm=()=>true; q('#tl-upgrade').click()`);
    await wait('#tl-fork');
    await js(`q('[data-node]').click()`);
    assert.equal(await js(`return q('#branch-desk').getBoundingClientRect().bottom > innerHeight - 80 && !q('#branch-desk').matches(':modal')`),true);
    await click('tl-fork'); await click('tl-create');
    // 模拟另一位主持客户端在界面预览前改变目标分支头。
    await wait('#tl-correct');
    const other = service.listTimelineNodes(host).branches.find(x => !x.isFormal)!;
    service.applyTimelineCorrection(host,{operationId:'concurrent',branchId:other.branchId,
      changes:[{target:{kind:'unit.morale',unitId:'blue-11acr'},expectedValue:'high',newValue:'low'}],reason:'并行更正'});
    await click('tl-correct'); await wait('#tl-edit');
    await js(`q('#tl-add').click(); q('#tl-reason').value='过期请求'`);
    await click('tl-preview'); await wait('#tl-message.tl-warn');
    assert.equal(await js(`return q('#tl-apply') === null`),true);
    await click('tl-refresh'); await wait('#tl-history:not([hidden])');
    assert.equal(await js(`return document.querySelectorAll('.tl-lane:last-child [data-node]').length`),1);
    await click('tl-history'); await wait('[data-node]:nth-child(2)[aria-pressed=true]');
    await click('tl-correct'); await wait('#tl-edit');
    await js(`q('#tl-search').value='blue-11acr'; q('#tl-search').dispatchEvent(new Event('input')); q('#tl-after select').value='medium'; q('#tl-add').click(); q('#tl-reason').value='合成更正';`);
    await click('tl-preview'); await click('tl-apply');
    await wait('[data-node]:nth-child(3)[aria-pressed=true]');
    await browser.key('ArrowLeft');
    assert.equal(await js(`return q('.tl-lane:last-child [data-node]:nth-child(2)').getAttribute('aria-pressed')`),'true');
    await browser.key('ArrowRight');
    await click('tl-replay'); await click('tl-start');
    await wait('#tl-resume');
    const original = service.listTimelineNodes(host).formal.headNodeId;
    assert.equal(await js(`return q('#tl-resume').textContent.includes('20')`),true);
    await click('tl-close'); await wait('#tl-body[hidden]');
    assert.equal(await js(`return q('#tl-body').textContent`),'');
    await click('branch-toggle'); await wait('.tl-lane:nth-child(2) [data-branch]');
    await js(`q('.tl-lane:nth-child(2) [data-branch]').click()`);
    await js(`const realFetch=window.fetch; window.fetch=()=>Promise.reject(new TypeError('offline')); q('#tl-progress').click(); window.fetch=realFetch;`);
    await wait('#tl-message.tl-warn');
    await click('tl-progress'); await wait('#tl-resume');
    await browser.viewport(390,780);
    assert.equal(await js(`return q('.tl-main').scrollWidth <= q('.tl-main').clientWidth+1`),true);
    await js(`q('#tl-resume').click();q('#tl-resume').click()`);
    await wait('#tl-resume');
    assert.equal(await js(`return q('#tl-resume').textContent.includes('24')`),true);
    await click('tl-resume'); await wait('#tl-activate');
    assert.equal(service.listTimelineNodes(host).formal.headNodeId,original);
    await js(`q('#tl-diff .tl-row button').click()`);
    await wait('#tl-return'); await browser.key('Escape');
    assert.equal(await js(`return q('#branch-desk').open && !q('#tl-return')`),true);
    await js(`q('#tl-approval input[name=reason]').value='批准合成分支';q('#tl-approval input[type=checkbox]').click();q('#tl-activate').click()`);
    await browser.waitFor(`document.querySelector('#branch-toggle:not([hidden])') && !document.querySelector('#branch-desk').open`,20000);
    assert.notEqual(service.listTimelineNodes(host).formal.headNodeId,original);
    await wait('#timeline button:nth-child(5)');
    assert.equal(await js(`return q('#timeline button:last-child small').textContent`),'第 2 轮');
    await js(`q('#timeline button:nth-child(3)').click()`);
    assert.match(String(await js('return q("#round").textContent')), /同刻更正/);
    await click('branch-toggle'); await wait('.tl-live');
    assert.equal(await js(`return document.querySelectorAll('.tl-lane').length`),1);
    assert.equal(await js(`return document.querySelectorAll('.tl-live [data-node]').length`),3);
    await js(`q('.tl-live [data-node]').click()`);
    assert.match(String(await js(`return q('#tl-panel').textContent`)),/并行更正.*合成更正/s);
    await click('tl-hide'); await click('tl-history'); await wait('.tl-retired');
    assert.equal(await js(`return document.querySelectorAll('.tl-live [data-node]').length`),5);
    await js(`q('.tl-retired [data-branch]').click()`); await click('tl-history');
    assert.equal(await js(`return !q('.tl-retired') && !!q('.tl-live [data-node][aria-pressed=true]')`),true);
    assert.deepEqual(browser.getExceptions(),[]);
  } finally { await browser.close(); }
});
