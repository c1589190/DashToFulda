import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { loadScenario } from '../src/scenario/index.js';
import { initializeStore } from '../src/storage/campaign-store.js';
import { listenViewerServer } from '../src/viewer/server.js';
import { projectPublicState } from '../src/review/timeline.js';
import { commandableUnitsForSeat } from '../src/runtime/briefing.js';
import { makeTempDir } from './helpers.js';
import { findChromium, launchChromium } from './browser-helpers.js';

test('富尔达 1980 开局、席位、场外预备队与单位总表共享战局编制', async t => {
  const { openingState: state, meta } = loadScenario(resolve('assets'));
  assert.equal(meta.synthetic, false);
  assert.match(meta.version!, /^\d+\.\d+\.\d+$/);
  assert.equal(state.scenarioVersion, meta.version);
  const roster = projectPublicState(state);
  const airports = Object.values(state.airbases);
  assert.equal(airports.length, 92);
  assert.equal(roster.airbases.filter(a => a.location).length, 72);
  assert.equal(airports.filter(a => a.main).length, 76);
  assert.equal(airports.filter(a => a.side === 'civilian').length, 4);
  const users = airports.flatMap(a => a.users ?? []);
  assert.equal(users.length, 79);
  assert.equal(new Set(users).size, 19);
  for (const id of users) assert.ok(state.commandAssignments[id]);
  assert.equal(roster.units.length, 88 + 6);
  assert.equal(roster.reserves?.length, 23);
  assert.ok(roster.reserves?.some(u => u.id === 'NATO-4ID'));
  assert.equal(state.units['NATO-4ID'], undefined);
  assert.equal(state.units['blue-3ad'], undefined);
  assert.equal(state.formations.nodes.length, 26657 + 7);
  assert.ok(commandableUnitsForSeat(state, 'blue:fulda').some(u => u.id === 'NATO-3AD'));
  const saveDir = makeTempDir('fulda');
  initializeStore(saveDir, state);
  const server = await listenViewerServer({ saveDir, port: 0 });
  t.after(() => server.close());
  for (const path of ['/legacy', '/api/legacy', '/api/orbat?source=sample']) {
    assert.equal((await fetch(new URL(path, server.url))).status, 404);
  }
  const executable = findChromium();
  if (!executable || typeof WebSocket === 'undefined') return;
  const browser = await launchChromium(executable);
  t.after(() => browser.close());
  await browser.evaluate(`location.href = ${JSON.stringify(server.url)}`);
  await browser.waitFor(`document.querySelector('#current-time')?.textContent === 'H+0'`, 15000);
  await browser.evaluate(`document.querySelector('#roster').click()`);
  const ids = await browser.evaluate<string[]>(`Array.from(document.querySelectorAll('#state-list button'), b => b.dataset.id)`);
  assert.ok(airports.every(a => ids.includes(a.id)));
  await browser.evaluate(`document.querySelector('#state-list [data-id="NATO-11ACR"]').click()`);
  await browser.waitFor(`Number(document.querySelector('#map').dataset.radiusKm) > 0`);
  await browser.evaluate(`document.querySelector('#state-list [data-id="NATO-MIL"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('#map').hasAttribute('data-radius-km')`), false);
  await browser.waitFor(`document.body.innerText.includes('NATO-MIL · 场外')`);
  await browser.evaluate(`document.querySelector('#formation-toggle').click()`);
  assert.equal(await browser.evaluate(`document.querySelectorAll('#formation tbody tr').length`), 117);
  for (const id of ['NATO-4ID', 'NATO-3AD']) {
    await browser.evaluate(`document.querySelector('#formation [data-id="${id}"] button').click()`);
    await browser.waitFor(`document.querySelector('#formation .attributes')?.dataset.nodeId==='${id}'`, 15000);
    assert.equal(await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').disabled`), id === 'NATO-4ID');
    if (id === 'NATO-4ID') await browser.evaluate(`document.querySelector('#formation [data-mode="table"]').click()`);
  }
  await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').click()`);
  await browser.waitFor(`document.querySelector('#formation').hidden`);
});
