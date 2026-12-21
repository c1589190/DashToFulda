import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { summarizeNode } from '../../src/formations/summary.js';
import type { FormationDocument } from '../../src/formations/model.js';

const doc = (id: string): FormationDocument =>
  JSON.parse(readFileSync(resolve('assets/legacy/units', id, 'formation.json'), 'utf8'));
const total = (formation: FormationDocument, nodeId: string, equipmentId: string) =>
  summarizeNode(formation, nodeId).equipment[equipmentId]?.total ?? 0;
const TANK_IDS = ['t-62', 't-64a', 't-64', 't-64a-b', 't-64b', 't-55', 't-54-t-55', 't-72',
  'leopard-1', 'leopard-1-nl', 'leopard-1-be', 'leopard-1a3-dk', 'leopard-2', 'm60-tank',
  'm60a1-a3', 'm60a1-us', 'chieftain', 'chieftain-uk', 'centurion', 'centurion-mk-5-2',
  'amx-30-fr', 'soviet-mbt-est'];

test('第27近卫摩步师：混装车族归位，合成团装备不再被坦克团独占', () => {
  const formation = doc('WP-27GMRD');
  const nodes = new Map(formation.nodes.map(n => [n.id, n]));
  assert.equal(total(formation, 'WP-27GMRD:1', 'bmp-1'), 103);
  assert.equal(total(formation, 'WP-27GMRD:1', 'btr-60pb'), 0);
  assert.equal(total(formation, 'WP-27GMRD:2', 'btr-60pb'), 90);
  assert.equal(total(formation, 'WP-27GMRD:2', 'bmp-1'), 0);
  assert.equal(total(formation, 'WP-27GMRD:3', 'btr-60pb'), 90);
  assert.equal(total(formation, 'WP-27GMRD:5', 't-64a'), 44);
  assert.equal(total(formation, 'WP-27GMRD:7', 'sa-7'), 60);
  assert.equal(total(formation, 'WP-27GMRD:8', '9k52'), 4);
  assert.equal(total(formation, 'WP-27GMRD:10', 'pt-76'), 15);
  assert.equal(total(formation, 'WP-27GMRD:10', 'brdm-2'), 24);
  for (const node of formation.nodes) {
    if (node.echelon !== 'company' || node.branch !== 'armor') continue;
    const models = TANK_IDS.filter(id => total(formation, node.id, id) > 0);
    assert.equal(models.length, 1, `${node.name} 应在同一连内保持单一坦克型号`);
  }
  const firstMechBattalion = 'WP-27GMRD:1:1';
  assert.equal(total(formation, firstMechBattalion, 'bmp-1'), 35);
  assert.equal(total(formation, firstMechBattalion, 'btr-60pb'), 0);
  assert.equal(total(formation, firstMechBattalion, '120-pm-43'), 6);
  assert.ok(formation.nodes.some(n => n.parent_id === firstMechBattalion && n.branch === 'antiTank'));
  for (const id of ['WP-27GMRD:1:4', 'WP-27GMRD:1:5', 'WP-27GMRD:1:7']) {
    const branch = nodes.get(id)!.branch;
    assert.ok(Object.keys(summarizeNode(formation, id).equipment).length > 0, `${id} ${branch}`);
  }
});

test('全量旧账：每份编制都记录按岗位重分配，且战车不再按旧模板跨型号均摊', () => {
  const manifest = JSON.parse(readFileSync(resolve('assets/legacy/manifest.json'), 'utf8'));
  for (const row of manifest.units) {
    const formation = JSON.parse(readFileSync(resolve('assets/legacy', row.path, 'formation.json'), 'utf8')) as FormationDocument;
    const allocation = formation.metadata?.equipmentAllocation as { method?: string } | undefined;
    assert.equal(allocation?.method, 'role-coherent-v1', row.motherId);
    for (const node of formation.nodes) {
      if (node.echelon !== 'company' || node.branch !== 'armor') continue;
      const models = TANK_IDS.filter(id => total(formation, node.id, id) > 0);
      assert.ok(models.length <= 1, `${row.motherId} ${node.name}: ${models.join(',')}`);
    }
  }
});
