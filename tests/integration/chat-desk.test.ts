import test from 'node:test';
import assert from 'node:assert/strict';
import { listenViewerServer } from '../../src/viewer/server.js';
import { findChromium, launchChromium } from '../browser-helpers.js';
import { setupRuntime, TOKENS, RECON_RULES } from '../runtime-helpers.js';

test('主持人切换频道时清空旧消息并忽略迟到响应，关闭后清场', { skip: !findChromium() }, async t => {
  const { service, saveDir, host, principals } = setupRuntime('chat-browser');
  service.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
  for (const side of ['blue', 'red']) {
    service.chatSend(principals[`${side}:hq`]!, { operationId: side, text: `${side}-only` });
  }
  const viewer = await listenViewerServer({ saveDir, runtime: service, port: 0,
    terrainDir: 'assets/terrain', scenarioDir: 'assets/scenario' });
  t.after(() => viewer.close());
  const browser = await launchChromium();
  t.after(() => browser.close());
  const { evaluate, waitFor } = browser;
  await browser.viewport(1440, 900);
  await evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await waitFor(`document.querySelector('#loading')?.hidden`, 15000);
  await evaluate(`window.q=s=>document.querySelector(s); q('#review-desk-toggle').click()`);
  assert.equal(await evaluate(`q('#review-desk').open && q('#review').hidden`), true);
  await evaluate(`q('#review-close').click(); q('#chat-toggle').click();
    q('#chat-token').value=${JSON.stringify(TOKENS.host)}; q('#chat-login').requestSubmit()`);
  await waitFor(`q('#chat-stream').textContent.includes('blue-only')`);
  assert.equal(await evaluate(`q('#chat-sidebar').getBoundingClientRect().right <= q('#chat-main').getBoundingClientRect().left &&
    q('#chat-main').getBoundingClientRect().right <= q('#chat-members-pane').getBoundingClientRect().left &&
    q('#chat-stream').clientWidth > q('#chat-sidebar').clientWidth`), true);
  await evaluate(`const originalFetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      if (init?.body && JSON.parse(init.body).method === 'chat_history') {
        window.fetch = originalFetch;
        const response = await originalFetch(url, init);
        await new Promise(resolve => window.releaseHistory = resolve);
        return response;
      }
      return originalFetch(url, init);
    }; q('#chat-refresh').click()`);
  await waitFor(`!!window.releaseHistory`);
  assert.equal(await evaluate(`q('.chat-channel[aria-pressed="false"]').click(); q('#chat-stream').textContent.includes('blue-only')`), false);
  await waitFor(`q('#chat-stream').textContent.includes('red-only')`);
  await evaluate(`window.releaseHistory(); new Promise(resolve => setTimeout(resolve, 100))`);
  assert.equal(await evaluate(`q('#chat-stream').textContent.includes('red-only')`), true);
  await browser.viewport(780, 780);
  await waitFor(`innerWidth === 780 && q('#chat-stream').clientWidth > 500 && q('#chat-stream').clientHeight > 0`);
  await evaluate(`q('#chat-close').click()`);
  await waitFor(`q('#chat-app').hidden && !q('#chat-stream').textContent && !q('#chat-token').value`);
  assert.deepEqual(browser.getExceptions(), []);
});
