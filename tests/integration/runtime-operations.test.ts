import test from 'node:test';
import assert from 'node:assert/strict';
import { listenViewerServer } from '../../src/viewer/server.js';
import { runtimeLogger } from '../../src/logging/index.js';
import { openDecisionRuntime } from '../../src/runtime/service.js';
import { RuntimeError } from '../../src/runtime/errors.js';
import { agentJobs } from '../../src/runtime/agent-jobs.js';
import { jobFixture, input, seats, reply } from '../job-fixture.js';
import { TOKENS } from '../runtime-helpers.js';
import { makeTempDir } from '../helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';

async function launch(readOnly = false) {
  const e = jobFixture();
  const logger = runtimeLogger(makeTempDir('diag-browser'), 'campaign');
  const runtime = openDecisionRuntime({ saveDir: e.saveDir, logger });
  const server = await listenViewerServer({
    saveDir: e.saveDir,
    runtime,
    readOnly,
    port: 0,
    terrainDir: 'assets/terrain',
    scenarioDir: 'assets/scenario',
  });
  return { ...e, logger, runtime, server };
}

test('运行接口拒绝跨站、席位、独审和只读复盘，主持处置按版本生效一次', async (t) => {
  for (const readOnly of [true, false]) {
    const e = await launch(readOnly);
    t.after(() => {
      e.jobs.stopPolling();
      return e.server.close();
    });
    const url = e.server.url + 'api/runtime/operations/';
    e.jobs.configure({
      seats,
      model: {
        generate() {
          throw new RuntimeError('AGENT_MODEL_FAILED', '失败');
        },
      },
    });
    e.jobs.start(e.host, input);
    const job = await e.until((j) => j.status === 'paused');
    for (const path of ['jobs', 'diagnostics', 'export']) {
      for (const token of [TOKENS.gm, seats[0]!.token, TOKENS.host]) {
        const r = await fetch(url + path, { headers: { authorization: `Bearer ${token}` } });
        assert.equal(r.ok, token === TOKENS.host && !readOnly);
      }
      const cross = await fetch(url + path, { headers: { 'Sec-Fetch-Site': 'cross-site', 'X-Fulda-Workbench': 'local' } });
      assert.equal(cross.ok, false);
    }
    const action = () =>
      fetch(url + 'jobs', {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKENS.host}`, 'content-type': 'application/json' },
        body: JSON.stringify({ operationId: 'run', version: job.version, action: 'cancel' }),
      });
    assert.equal((await action()).ok, !readOnly);
    assert.equal((await action()).ok, false);
    assert.equal(e.jobs.status(e.host, 'run').status, readOnly ? 'paused' : 'cancelled');
  }
});

test('主持诊断：窄屏任务处置、桌面筛选、归档和下载脱敏报告', { skip: !findChromium() }, async (t) => {
  const e = await launch();
  t.after(() => e.server.close());
  const jobs = agentJobs(e.runtime);
  t.after(() => jobs.stopPolling());
  let ok = false;
  jobs.configure({
    seats: seats.slice(0, 1),
    retryDelaysMs: [],
    model: {
      generate(c) {
        if (!ok) throw new RuntimeError('AGENT_MODEL_TIMEOUT', 'PRIVATE_RAW');
        return reply(c);
      },
    },
  });
  jobs.start(e.host, input);
  await e.until((j) => j.status === 'paused');
  const browser = await launchChromium();
  t.after(() => browser.close());
  const { evaluate, waitFor } = browser;
  await browser.viewport(390, 780);
  await evaluate(`location.href=${JSON.stringify(e.server.url)}`);
  await waitFor(`document.querySelector('#ops-toggle:not([hidden])')`, 15000);
  await evaluate(`window.q=s=>document.querySelector(s); window.confirm=()=>true;q('#ops-toggle').click()`);
  await waitFor(`q('[data-act=retry]')`);
  assert.equal(await evaluate(`q('#ops-desk').scrollWidth<=q('#ops-desk').clientWidth+1`), true);
  ok = true;
  await evaluate(`q('[data-act=retry]').click()`);
  await e.until((j) => j.status === 'finished');
  await evaluate(`q('#ops-refresh').click()`);
  await waitFor(`q('#ops-content').textContent.includes('已完成')`);
  jobs.configure({
    seats: seats.slice(1),
    retryDelaysMs: [60000],
    model: {
      generate() {
        throw new RuntimeError('AGENT_MODEL_TIMEOUT', 'PRIVATE_RAW');
      },
    },
  });
  jobs.start(e.host, { ...input, operationId: 'cancel-demo' });
  await waitFor(`q('#ops-content').textContent.includes('等待重试')`, 10000);
  await evaluate(`q('[data-act=cancel]').click()`);
  await waitFor(`q('#ops-content').textContent.includes('已取消')`);
  await evaluate(`q('#ops-logs').click()`);
  await waitFor(`q('.ops-record')`);
  assert.equal(await evaluate(`q('#ops-desk').scrollWidth<=q('#ops-desk').clientWidth+1`), true);
  await browser.viewport(1366, 820);
  await evaluate(`const form=q('#ops-filter');form.elements.hour.value='0';form.elements.level.value='warn';form.elements.operation.value='runtime';
    form.elements.errorCode.value='AGENT_MODEL_TIMEOUT';form.requestSubmit()`);
  await waitFor(
    `q('.ops-record') && [...document.querySelectorAll('.ops-record')].every(r=>r.textContent.includes('AGENT_MODEL_TIMEOUT'))`,
  );
  await evaluate(
    `window.downloaded='';URL.createObjectURL=blob=>{blob.text().then(s=>window.downloaded=s);return 'blob:fixture'};HTMLAnchorElement.prototype.click=()=>{};q('#ops-export').click()`,
  );
  await waitFor('window.downloaded.length>0');
  const data = await evaluate<string>('window.downloaded');
  assert.doesNotMatch(data, /PRIVATE_RAW|credential|Bearer/);
  assert.ok(JSON.parse(data).stats.total > 0);
  await evaluate(`q('#ops-archive').click()`);
  await waitFor(`q('#ops-note').textContent.includes('已归档')`);
  await evaluate(`q('#ops-close').click()`);
  await waitFor(`!q('#ops-desk').textContent`);
  assert.deepEqual(browser.getExceptions(), []);
});
