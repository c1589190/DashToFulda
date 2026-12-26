import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { listenMcpHttpServer } from '../../src/mcp/http.js';
import { listenViewerServer } from '../../src/viewer/server.js';
import { allNoneReconReferee, RECON_RULES, setupRuntime } from '../runtime-helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';
import { hashFiles } from '../helpers.js';

const hold = { kind: 'hold', units: [] };
const prefix = '.runtime/review-acceptance';

test('八席 MCP 独立局 · 双阶段收单、翻译、审核、采纳、重确认、地图与发布恢复', async t => {
  const env = setupRuntime('workbench-eight');
  const { service, host, tokens } = env;
  service.grantDelegation(host, { operationId: 'delegate', delegateParticipantId: 'ga-1', seats: ['blue:fulda'] });
  service.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
  let translations = 0, assessments = 0;
  service.setCommandTranslationModel({ name: 'controlled', translate() { translations++; return { candidate: hold }; } });
  service.setCommandAssessmentModel({ name: 'controlled', assess() {
    assessments++;
    return { findings: [{ code: 'NOTE', category: 'missing_condition', message: '补记通信检查' }],
      suggestedCandidate: { ...hold, text: '待命，检查通信' } };
  } });
  const server = await listenMcpHttpServer({ service, port: 0 });
  const clients = new Map<string, Client>();
  t.after(async () => {
    await Promise.all([...clients.values()].map(client => client.close()));
    server.server.closeAllConnections?.();
    await server.close();
  });
  let seq = 0;
  async function call(actor: string, name: string, args: Record<string, unknown> = {}) {
    let client = clients.get(actor);
    if (!client) {
      client = new Client({ name: 'workbench-test', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: { Authorization: `Bearer ${tokens[actor]}` } },
      }));
      clients.set(actor, client);
    }
    const reply = await client.callTool({ name, arguments: { operationId: `accept-${++seq}`, ...args } });
    const result = JSON.parse((reply.content as {text: string}[])[0]!.text);
    assert.ok(!reply.isError, `${name} ${result.errorCode}`);
    return result;
  }
  for (const stage of ['recon', 'orders']) {
    for (const seat of env.scenario.meta.seats) {
      const input = stage === 'recon' ? { candidate: { kind: 'none' } } : seat === 'blue:fulda'
        ? { originalText: '原地待命，检查通信。', candidate: hold }
        : seat === 'red:fulda' ? { originalText: '原地待命。' } : { candidate: hold };
      const intent = await call(seat, 'command_intent_submit', { seat, stage, ...input });
      assert.equal(intent.inputKind, 'originalText' in input ? ('candidate' in input ? 'combined' : 'natural') : 'structured');
      const binding = { intentId: intent.intentId, expectedVersion: 1, contentDigest: intent.contentDigest };
      assert.equal((await call(seat, 'command_intent_confirm', binding)).status, 'confirmed');
      if (stage === 'orders' && seat === 'blue:fulda') {
        const assessment = await call('ga', 'command_intent_assess', binding);
        const revision = await call('ga', 'command_intent_adopt', { ...binding, assessmentId: assessment.assessmentId });
        assert.equal(revision.status, 'awaiting_confirmation');
        assert.equal((await call(seat, 'command_intent_confirm', { intentId: intent.intentId,
          expectedVersion: 2, contentDigest: revision.contentDigest })).status, 'confirmed');
      }
    }
    if (stage === 'recon') {
      await call('host', 'recon_freeze');
      await call('host', 'recon_publish', { referee: allNoneReconReferee(0) });
    }
  }
  assert.deepEqual([translations, assessments], [1, 1]);
  await call('host', 'round_freeze');
  const refereeInput = structuredClone(env.scenario.rounds[0]!.referee);
  refereeInput.ground.movements = [];
  refereeInput.ground.engagements = [];
  refereeInput.air.shares = [];
  refereeInput.strikes = [];
  const task = await call('host', 'task_assign', { assigneeParticipantId: 'gm-1', phase: '3B', theater: 'fulda' });
  const trial = await call('gm', 'trial_run', { refereeInput, taskId: task.taskId });
  const assigned = service.getWorkContext(host).tasks?.find(item => item.taskId === task.taskId);
  assert.ok(assigned);
  await call('gm', 'task_update', { taskId: task.taskId, expectedVersion: assigned.version, status: 'completed' });
  assert.equal(trial.status, 'completed', trial.errorCode);
  await t.test('八席只读地图 · 四种范围、版本审核和视口', { skip: !findChromium() }, async () => {
    const before = hashFiles(env.saveDir);
    const viewer = await listenViewerServer({ saveDir: env.saveDir, runtime: service, port: 0,
      terrainDir: 'assets/terrain', scenarioDir: 'assets/scenario' });
    const browser = await launchChromium();
    try {
      const { evaluate, waitFor } = browser;
      await browser.viewport(1440, 900);
      await evaluate(`location.href=${JSON.stringify(viewer.url)}`);
      await waitFor(`document.querySelector('#loading')?.hidden`, 15000);
      await evaluate(`window.q=s=>document.querySelector(s); q('#review-toggle').click()`);
      await waitFor(`q('#review')?.dataset.state==='ready'`);
      assert.equal(await evaluate(`q('#review-seat').options.length`), env.scenario.meta.seats.length + 1);
      assert.equal(await evaluate(`q('#review').innerText.includes('结构化直交，未附原话')`), true);
      await evaluate(`q('[data-key="blue:fulda"]').click();q('.version-btn').click()`);
      assert.equal(await evaluate(`q('.command-intent').innerText.includes('补记通信检查') && q('.preview-run').disabled`), true);
      await evaluate(`q('[data-version="2"].version-btn').click()`);
      assert.equal(await evaluate(`q('.command-intent').innerText.includes('补记通信检查')`), false);
      for (const scope of ['single', 'seat', 'side', 'campaign']) {
        await evaluate(`q('${scope === 'single' ? '.preview-run' : '.run-' + scope}').click()`);
        await waitFor(`q('#map').dataset.previewScope==='${scope}'`);
        assert.equal(await evaluate(`document.querySelectorAll('.preview-result').length`), 1);
      }
      await evaluate(`q('.review-trials summary').click()`);
      await waitFor(`q('#map').dataset.preview==='none'`);
      assert.equal(await evaluate(`q('.review-trials').innerText.includes('completed')`), true);
      await evaluate(`q('.review-trials summary').click();q('#review .contents').scrollTop=0`);
      for (const [width, height] of [[1440, 900], [780, 780]] as const) {
        await browser.viewport(width, height);
        await waitFor(`innerWidth===${width} && q('#review').offsetWidth ${width === 780 ? '>' : '<'} innerWidth/2`);
        assert.equal(await evaluate(`q('#review .contents').scrollWidth<=q('#review .contents').clientWidth`), true);
        if (process.env.REVIEW_SCREENSHOTS === '1') {
          mkdirSync(prefix, { recursive: true });
          writeFileSync(`${prefix}/${width}.png`, await browser.screenshot());
        }
      }
      await evaluate(`q('#review-seat').focus()`);
      await browser.key('Escape');
      await waitFor(`q('#review').hidden && document.activeElement.id==='review-toggle'`);
      assert.deepEqual(browser.getExceptions(), []);
      assert.deepEqual(hashFiles(env.saveDir), before);
    } finally { await browser.close(); await viewer.close(); }
  });
  await call('gm2', 'trial_sign', { trialId: trial.trialId });
  const published = await call('host', 'round_publish', { operationId: 'publish', openingHour: 0 });
  assert.equal(published.closingHour, 4);
  await t.test('发布后直接在最新节点审阅上一轮，历史节点仍按开局时间读取', { skip: !findChromium() }, async t => {
    const viewer = await listenViewerServer({ saveDir: env.saveDir, runtime: service, port: 0,
      terrainDir: 'assets/terrain', scenarioDir: 'assets/scenario' });
    t.after(() => viewer.close());
    const browser = await launchChromium();
    t.after(() => browser.close());
    const { evaluate, waitFor } = browser;
    await evaluate(`location.href=${JSON.stringify(viewer.url)}`);
    await waitFor(`document.querySelector('#loading')?.hidden`, 15000);
    await evaluate(`window.q=s=>document.querySelector(s);q('#review-toggle').click()`);
    for (const action of ['', '#prev', '#latest', '.review-refresh']) {
      if (action) await evaluate(`q('${action}').click()`);
      await waitFor(`q('#review').dataset.state==='ready'`);
      assert.match(await evaluate<string>(`q('.review-nav summary').textContent`), /H\+0 → H\+4/);
      assert.match(await evaluate<string>(`q('.review-warning').textContent`), action === '#prev' ? /历史节点只读/ : /下一轮尚未开启/);
      assert.equal(await evaluate(`q('#review-seat').options.length`), env.scenario.meta.seats.length + 1);
      if (action === '#prev') {
        assert.equal(await evaluate(`q('#review-stage').value`), 'recon');
        assert.equal(await evaluate(`q('#timeline button.active').dataset.hour`), '0.25');
        await waitFor(`q('#stage #intel[open] #i-node')?.value==='0-recon' && q('#i-mode').textContent.includes('侦察发布')`);
        assert.equal(await evaluate(`q('#i-tabs [aria-pressed=true]').dataset.tab`), 'contacts');
        assert.equal(await evaluate(`q('#timeline button.active').getBoundingClientRect().width > 0`), true);
        assert.equal(await evaluate(`!!q('#review .preview-run:enabled')`), true);
        await evaluate(`q('#prev').click()`);
        assert.equal(await evaluate(`q('#intel').open`), false);
        await waitFor(`q('#review').dataset.state==='ready' && q('#review-stage').value==='orders'`);
      }
      assert.equal(await evaluate(`!!q('.command-intent') && !q('#review .preview-run:enabled')`), true);
    }
    await evaluate(`q('#review-toggle').click();q('#branch-toggle').click()`);
    await waitFor(`q('#branch-desk [data-recon-index]') && !q('#branch-desk').hasAttribute('aria-busy')`);
    assert.equal(await evaluate(`q('#branch-desk [data-recon-index] strong').textContent`), 'H+0.25');
    await evaluate(`q('#branch-desk [data-recon-index]').click()`);
    await waitFor(`q('#stage #intel[open]:not(.i-loading)') && q('#i-node').value==='0-recon'`);
    assert.equal(await evaluate(`q('#current-time').textContent`), 'H+4');
    await evaluate(`q('#next').click()`);
    assert.equal(await evaluate(`q('#intel').open`), false);
    assert.deepEqual(browser.getExceptions(), []);
  });
  const recovered = env.restart();
  const beforeReplay = hashFiles(env.saveDir);
  assert.deepEqual(recovered.publishRound(host, { operationId: 'publish', openingHour: 0 }), published);
  assert.equal(recovered.getWorkContext(host).officialHour, 4);
  assert.deepEqual(hashFiles(env.saveDir), beforeReplay);
});
