import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { listenViewerServer } from '../../src/viewer/server.js';
import { openOrdersStage, setupRuntime, TOKENS } from '../runtime-helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';

const options = { port: 0, terrainDir: 'assets/terrain', scenarioDir: 'assets/scenario' };
const seat = 'blue:fulda';

test('浏览器跨轮机动、长文、慢响应和撤权清场', { skip: !findChromium() }, async t => {
  const env = setupRuntime('workbench-lifecycle');
  const { service, host } = openOrdersStage(env);
  const to = { lon: 6.2, lat: 50.6 };
  const candidate = { kind: 'command', publicIntent: 'redeploy', units: ['blue-11acr'],
    actions: [{ actionId: 'move', type: 'move', targetUnitIds: ['blue-11acr'], parameters: {
      to, route: [{ lon: 9.64, lat: 50.56 }, to], baseSpeedKmPerHour: 40, terrain: 'paved',
    } }] };
  await service.submitCommandIntent(env.principals[seat]!, { seat, operationId: 'move', stage: 'orders',
    originalText: '合成演练。'.repeat(160) + '<img onerror="window.injected=true" src=x>', candidate });
  await service.submitCommandIntent(env.principals[seat]!, { seat, operationId: 'conflict', stage: 'orders',
    candidate: { ...candidate, id: 'parallel' } });
  const viewer = await listenViewerServer({ ...options, saveDir: env.saveDir, runtime: service });
  t.after(() => viewer.close());
  for (const authorization of ['Basic invalid', 'Bearer bad', 'Bearer ']) {
    const res = await fetch(viewer.url + 'api/runtime/commands', { headers: { authorization } });
    assert.equal(res.ok, false);
  }
  const browser = await launchChromium();
  t.after(() => browser.close());
  const { evaluate, waitFor } = browser;
  await browser.viewport(1440, 900);
  await evaluate(`location.href=${JSON.stringify(viewer.url + '?token=' + TOKENS.gm)}`);
  await waitFor(`document.querySelector('#loading')?.hidden`, 15000);
  await evaluate(`window.q=s=>document.querySelector(s);q('#review-toggle').click()`);
  await waitFor(`q('#review').dataset.state==='ready'`);
  assert.equal(await evaluate(`!window.injected && !q('#review img') && q('.command-original p').scrollHeight>q('.command-original p').clientHeight`), true);
  await evaluate(`q('[data-key="blue:fulda"]').click();q('.run-seat').click()`);
  await waitFor(`q('.preview-result')?.innerText.includes('UNIT_REUSED')`);
  await evaluate(`q('.preview-run').click()`);
  await waitFor(`q('#map').dataset.previewMoves==='1' && q('#map').dataset.previewTargets==='1'`);
  assert.match(await evaluate<string>(`q('.preview-result').innerText`), /余 [1-9][\d.]* km/);
  await evaluate(`window.startImage=q('#map').toDataURL();q('.preview-result .locate').click()`);
  await waitFor(`startImage!==q('#map').toDataURL()`);
  await evaluate(`q('#out').click();q('#out').click()`);
  await browser.drag(270, 330, 65, 55);
  await browser.viewport(780, 780);
  await browser.viewport(1440, 900);
  await waitFor(`q('#map').dataset.previewScope==='single' && innerWidth===1440`);
  await evaluate(`q('.locate-route').click();new Promise(resolve=>setTimeout(resolve,400))`);
  if (process.env.REVIEW_SCREENSHOTS === '1') {
    mkdirSync('.runtime/review-acceptance', { recursive: true });
    writeFileSync('.runtime/review-acceptance/movement.png', await browser.screenshot());
  }
  await evaluate(`q('#reset').click()`);
  await waitFor(`q('#map').dataset.preview==='none'`);
  // 故意忽略 abort 模拟已经离开网络栈的旧响应。
  await evaluate(`window.rawFetch=fetch;window.fetch=async(url,opts)=>{
    if(!String(url).includes('command-preview?')) return rawFetch(url,opts);
    const reply=await rawFetch(url,{...opts,signal:undefined});
    await new Promise(resolve=>window.release=resolve);return reply;
  }`);
  for (const next of ['[data-key="red:fulda"]', '.review-refresh', '#timeline button', '#review .heading button']) {
    await evaluate(`window.release=null;q('[data-key="blue:fulda"]').click();q('.preview-run').click()`);
    await waitFor('!!window.release');
    await evaluate(`q('${next}').click();release();new Promise(resolve=>setTimeout(resolve,80))`);
    assert.equal(await evaluate(`q('#map').dataset.preview==='none' && !q('#map').dataset.previewIntent && !q('.preview-result')`), true);
    if (next.includes('heading')) break;
    await waitFor(`q('#review').dataset.state==='ready'`);
    assert.equal(await evaluate(`q('#review-seat').options.length`), env.scenario.meta.seats.length + 1);
  }
  assert.equal(await evaluate(`q('#review').hidden && !q('.command-intent') && !JSON.stringify([localStorage,sessionStorage]).includes('合成演练')`), true);
  await evaluate(`window.fetch=rawFetch;q('#review-toggle').click()`);
  await waitFor(`!!q('.preview-run')`);
  service.revokeParticipant(host, { operationId: 'revoke', participantId: 'gm-1', reason: '验收' });
  await evaluate(`q('.preview-run').click()`);
  await waitFor(`q('#review').dataset.state==='error'`);
  assert.equal(await evaluate(`!q('.command-intent') && q('#map').dataset.preview==='none'`), true);
  assert.deepEqual(browser.getExceptions(), []);
  const publicViewer = await listenViewerServer({ ...options, saveDir: env.saveDir });
  t.after(() => publicViewer.close());
  await evaluate(`location.href=${JSON.stringify(publicViewer.url)}`);
  await waitFor(`location.origin===${JSON.stringify(new URL(publicViewer.url).origin)} && document.querySelector('#loading')?.hidden`);
  assert.equal(await evaluate(`document.querySelector('#review-toggle').hidden`), true);
});

test('模型调用预算的最后一次请求保留给 JSON 结论', async () => {
  const env = setupRuntime('workbench-final-reply');
  const { service } = openOrdersStage(env);
  const counts: number[] = [];
  service.setCommandToolBudget({ maxModelRequests: 2 });
  service.setCommandTranslationModel({ name: 'final', translate() { throw Error(); }, async chat({ tools }) {
    counts.push(tools.length);
    return tools.length ? { toolCalls: [{ id: 'work', name: 'get_work_context', arguments: '{}' }] }
      : { text: JSON.stringify({ candidate: { kind: 'hold', units: [] } }), toolCalls: [] };
  } });
  const result = await service.submitCommandIntent(env.principals[seat]!, { seat, stage: 'orders', operationId: 'hold', originalText: '待命' });
  assert.equal(result.status, 'awaiting_confirmation');
  assert.deepEqual(counts.map(Boolean), [true, false]);
});
