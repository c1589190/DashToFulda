import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadScenario } from '../src/scenario/index.js';
import { publishedOrbat } from '../src/viewer/orbat.js';
import { initializeStore } from '../src/storage/campaign-store.js';
import { executeScenarioRound } from '../src/campaign/service.js';
import { intelligenceReader } from '../src/viewer/intelligence.js';
import { SEAT_IDS } from '../src/model/types.js';
import { makeTempDir } from './helpers.js';

test('两轮演示保留五个节点的八席敌情、局部覆盖、延迟转报与失联范围', () => {
  const demo = loadScenario(resolve('assets'));
  const saveDir = makeTempDir('demo-intel');
  initializeStore(saveDir, demo.openingState);
  for (const round of demo.rounds) executeScenarioRound({ saveDir, round });
  const regiment = publishedOrbat(saveDir, 8, 'NATO-11ACR')!.nodes['NATO-11ACR']!;
  const initial = demo.openingState.units['NATO-11ACR']!;
  assert.equal(regiment.operational.personnel.total, initial.personnel - 14);
  assert.equal(regiment.operational.equipment['m60-tank']!.total, initial.equipment['m60-tank']! - 1);
  assert.deepEqual(regiment.deployment?.location, { lon: 9.66, lat: 50.57 });
  const read = intelligenceReader(saveDir);
  const frame = (key: string, view = 'gm') => read(key, view)!;
  const keys = ['0', '0-recon', '4', '4-recon', '8'];
  assert.deepEqual(frame('8').frames.map(f => f.key), keys);
  for (const key of keys) {
    for (const seat of SEAT_IDS) {
      const view = frame(key, seat);
      assert.ok(view.contacts.length && view.reports.length, `${key} ${seat}`);
      assert.equal(view.links, undefined);
      assert.ok(view.contacts.every(c => c.seats.includes(seat)));
    }
  }
  const first = frame('0-recon', 'blue:fulda').tasks[0]!;
  assert.ok(first.coveredFraction > 0 && first.coveredFraction < 1);
  assert.equal(frame('4-recon', 'red:northag').tasks[0]?.negativeFinding, true);
  const contact = (key: string, seat: string) => frame(key, seat).contacts.find(c => c.id === 'BL-017')!;
  assert.equal(contact('0', 'blue:fulda').identification, 'signs');
  assert.equal(contact('4', 'blue:fulda').identification, 'full');
  assert.equal(contact('4', 'blue:hq').identification, 'partial');
  const late = contact('8', 'blue:hq');
  assert.equal(late.designation, '第39近卫摩步师');
  assert.equal(late.stale, true);
  assert.equal(late.history.length, 3);
  assert.ok(late.possibleActivityArea?.kind === 'circle' && late.possibleActivityArea.radiusKm === 9);
});
