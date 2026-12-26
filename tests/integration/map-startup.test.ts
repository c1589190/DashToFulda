import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setupTimelineRuntime, upgradeEnv } from '../timeline-helpers.js';
import { launchViewer } from '../../src/viewer/startup.js';
import { hashFiles } from '../helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';

test('本机身份核对、未知服务不发请求、同局不重复初始化', async (t) => {
  const e = setupTimelineRuntime('startup');
  const other = setupTimelineRuntime('startup-other');
  const host = '127.0.0.1';
  let requests = 0,
    prepared = 0;
  const unknown = createServer((_q, r) => {
    requests++;
    r.end();
  });
  unknown.listen(0, host);
  await once(unknown, 'listening');
  t.after(() => {
    unknown.close();
  });
  const port = (unknown.address() as { port: number }).port;
  const options = { port, host, saveDir: e.saveDir };
  const init = () => {
    prepared++;
  };
  await assert.rejects(launchViewer(options, 'reuse', undefined, init), { code: 'EADDRINUSE' });
  assert.equal(prepared, 0);
  const service = await launchViewer(options, 'alternate', undefined, init);
  t.after(() => service.close());
  assert.notEqual(service.port, port);
  assert.equal((await launchViewer(options, 'reuse', undefined, init)).url, service.url);
  await assert.rejects(launchViewer({ ...options, port: 0 }, 'alternate', undefined, init), { code: 'CAMPAIGN_IN_USE' });
  for (const extra of [{ saveDir: other.saveDir }, { readOnly: true }])
    await assert.rejects(launchViewer({ ...options, port: service.port, ...extra }, 'reuse', undefined, init), {
      code: 'EADDRINUSE',
    });
  assert.equal(requests, 0);
  assert.equal(prepared, 1);
  assert.ok(unknown.listening);
  assert.equal((await fetch(service.url)).status, 200);
});

test('复用工作台后桌面及窄屏下钻、平移、切换时间线不改变存档', { skip: !findChromium() }, async (t) => {
  const e = setupTimelineRuntime('map-switch');
  upgradeEnv(e);
  const before = hashFiles(e.saveDir);
  const options = { saveDir: e.saveDir, runtime: e.getService(), port: 0 };
  const live = await launchViewer(options, 'cancel');
  t.after(() => live.close());
  const reuse = await launchViewer({ ...options, port: live.port }, 'reuse');
  assert.ok(reuse.reused);
  const browser = await launchChromium();
  t.after(() => browser.close());
  const { evaluate, waitFor } = browser;
  await evaluate(`location.href=${JSON.stringify(reuse.url)}`);
  await waitFor(`document.querySelector('#map')?.dataset.detail==='side'`, 15000);
  await evaluate(`window.q=id=>document.getElementById(id);window.m=q('map');window.ctx=m.getContext('2d');window.rr=ctx.roundRect;
 ctx.roundRect=function(...args){if(args[0]===-16&&args[1]===-10){const v=this.getTransform(),r=m.getBoundingClientRect();window.hit=[r.x+v.e*r.width/m.width,r.y+v.f*r.height/m.height]};return rr.apply(this,args)};`);
  for (const w of [1366, 390]) {
    await browser.viewport(w, w === 390 ? 780 : 820);
    await evaluate(`window.hit=null;q('reset').click()`);
    await waitFor(`m.dataset.detail==='side'&&window.hit`);
    assert.ok(await evaluate(`Number(m.dataset.units)>0&&q('counter-key').querySelector('span')!==null`));
    const [hx, hy] = await evaluate<[number, number]>('window.hit');
    await browser.drag(hx, hy, 0, 0);
    assert.equal(await evaluate('m.dataset.detail'), 'seat', `width=${w} hit=${hx},${hy}`);
    await evaluate(`for(let i=0;i<4;i++)q('in').click()`);
    await waitFor(`m.dataset.detail==='unit'`);
    const pos = await evaluate<number[]>(`(()=>{const r=m.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    const view = await evaluate('m.dataset.view');
    await browser.drag(pos[0]!, pos[1]!, 25, 17);
    await waitFor(`m.dataset.view!==${JSON.stringify(view)}`);
    await evaluate(`q('branch-toggle').click()`);
    await waitFor(`document.querySelector('[data-node]')`);
    await evaluate(`document.querySelector('[data-node]').click()`);
    await waitFor(`q('selected-time').textContent.includes('16')`);
    await evaluate(`q('tl-close').click();q('latest').click()`);
    await waitFor(`q('selected-time').textContent.includes('24')`);
  }
  assert.deepEqual(browser.getExceptions(), []);
  assert.deepEqual(hashFiles(e.saveDir), before);
});
