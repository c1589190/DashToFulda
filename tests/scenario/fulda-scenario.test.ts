import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { loadScenario } from '../../src/scenario/index.js';
import { initializeStore } from '../../src/storage/campaign-store.js';
import { listenViewerServer } from '../../src/viewer/server.js';
import { projectPublicState } from '../../src/review/timeline.js';
import { commandableUnitsForSeat } from '../../src/runtime/briefing.js';
import { makeTempDir } from '../helpers.js';
import { findChromium, launchChromium } from '../browser-helpers.js';

test('富尔达 1980 开局、席位、场外预备队与单位总表共享战局编制', async t => {
  const { openingState: state, meta } = loadScenario(resolve('assets'));
  assert.equal(meta.synthetic, false);
  assert.match(meta.version!, /^\d+\.\d+\.\d+$/);
  assert.equal(state.scenarioVersion, meta.version);
  const roster = projectPublicState(state);
  const airports = Object.values(state.airbases);
  assert.equal(airports.length, 110);
  assert.equal(roster.airbases.filter(a => a.location).length, 90);
  assert.equal(airports.filter(a => a.main).length, 94);
  assert.equal(airports.filter(a => a.side === 'civilian').length, 4);
  const users = airports.flatMap(a => a.users ?? []);
  assert.equal(users.length, 98);
  assert.equal(new Set(users).size, 29);
  for (const id of users) assert.ok(state.commandAssignments[id]);
  assert.equal(roster.units.length, 125 + 10);
  assert.equal(roster.reserves?.length, 24);
  assert.ok(roster.reserves?.some(u => u.id === 'NATO-4ID'));
  assert.equal(state.units['NATO-4ID'], undefined);
  assert.equal(state.units['blue-3ad'], undefined);
  const {readFileSync} = await import('node:fs');
  const additions = meta.files.southAllies!.flatMap(({file,side,country}) => {
    const cards = JSON.parse(readFileSync(resolve('assets/scenario',file),'utf8'));
    return cards.map((card: {id:string;children:unknown[]}) => ({...card,side,country}));
  });
  assert.equal(additions.length,29);
  const followOnNodes = meta.files.southFollowOn!.flatMap(({file}) => JSON.parse(readFileSync(resolve('assets/scenario',file),'utf8')) as Array<{children:unknown[]}>)
    .reduce((n,c)=>n+1+c.children.length,0);
  assert.equal(state.formations.nodes.length, 26542 + additions.reduce((n,c)=>n+1+c.children.length,0) + followOnNodes);
  for (const card of additions) assert.equal(state.formations.nodes.find(n=>n.id===card.id)?.country,card.country);
  for (const id of ['NATO-WG26AB','NATO-WG27AB']) assert.equal(state.commandAssignments[id],'blue:northag');
  assert.ok(commandableUnitsForSeat(state, 'blue:fulda').some(u => u.id === 'NATO-3AD'));
  assert.deepEqual([...meta.seats].sort(), [
    'blue:fulda', 'blue:hq', 'blue:northag', 'blue:south',
    'red:fulda', 'red:hq', 'red:northag', 'red:south',
  ]);
  assert.equal(state.units["NATO-1CAG"]?.personnel, 132);
  assert.equal(state.units["WP-CS13TD"]?.personnel, 4680);
  assert.equal(state.units["WP-CS14TD"]?.personnel, 4680);
  assert.equal(state.units["WP-CS16TD"]?.personnel, 1925);
  for (const side of ['blue','red'] as const) {
    const ids = commandableUnitsForSeat(state, `${side}:south`).map(u=>u.id);
    const data = JSON.parse(readFileSync(resolve('assets/scenario',meta.files.south![side]),'utf8'));
    data.push(...additions.filter(c=>c.side===side));
    const transferred = side === 'blue' ? ['NATO-2ACR','NATO-3ID','NATO-12PD','NATO-1CAG','NATO-2LWD'] : [];
    assert.deepEqual(ids, [`${side}-south-hq`,...data.map((c:{id:string})=>c.id),...transferred].sort((a,b)=>a.localeCompare(b)));
    for (const card of data) {
      const unit = state.units[card.id]!;
      const mobilization = state.mobilization?.plans.find(p=>p.motherId===card.id && p.approval==='approved');
      assert.equal(unit.personnel,mobilization?.arrived?.personnel ?? card.personnel,card.id);
      assert.deepEqual(unit.equipment,card.equipment);
      assert.deepEqual(unit.location,{lat:card.lat,lon:card.lon});
      assert.equal(unit.combatRadiusKm,card.radius);
    }
    for (const id of transferred) assert.equal(state.formations.nodes.find(n=>n.id===id)?.parent_id, 'blue-south-hq');
  }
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
  assert.equal(await browser.evaluate(`document.querySelectorAll('#formation tbody tr').length`), 159);
  for (const id of ['NATO-4ID', 'NATO-3AD']) {
    await browser.evaluate(`document.querySelector('#formation [data-id="${id}"] button').click()`);
    await browser.waitFor(`document.querySelector('#formation .attributes')?.dataset.nodeId==='${id}'`, 15000);
    assert.equal(await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').disabled`), id === 'NATO-4ID');
    if (id === 'NATO-4ID') await browser.evaluate(`document.querySelector('#formation [data-mode="table"]').click()`);
  }
  await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').click()`);
  await browser.waitFor(`document.querySelector('#formation').hidden`);
});
