import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeEquipmentCatalog, resolveEquipmentId } from '../../src/formations/equipment.js';
import { summarizeFormationDocument } from '../../src/formations/summary.js';
import { validateFormationTree } from '../../src/formations/validate.js';
import type { FormationDocument } from '../../src/formations/model.js';
import { validateDeployments } from '../../src/deployment/validate.js';
import { digestOf } from '../../src/storage/digest.js';

const sample = 'assets/samples/unit-completion';
const catalog = normalizeEquipmentCatalog(JSON.parse(readFileSync('assets/orbat/equipment-catalog.json', 'utf8')));

test('11ACR 摘录保留母账数量和旧型号，未标记为可开局', () => {
  const source = JSON.parse(readFileSync(`${sample}/legacy-extract.json`, 'utf8'));
  assert.equal(source.motherId, 'NATO-11ACR');
  assert.equal(source.readyForPlay, false);
  const tank = source.totals.equipment[0];
  assert.equal(resolveEquipmentId(catalog, tank.originalModel), tank.equipmentId);
  assert.deepEqual(tank.quantity, { status: 'known', value: 123 });
});

test('示例坦克连递归汇总不重复，区分估算、缺报、明确零值和冲突', () => {
  const doc: FormationDocument = JSON.parse(readFileSync(`${sample}/formation.json`, 'utf8'));
  assert.equal(doc.metadata?.synthetic, true);
  for (const node of doc.nodes) {
    for (const key of Object.keys(node.direct.equipment ?? {})) assert.equal(resolveEquipmentId(catalog, key), key);
  }
  const { personnel, equipment } = summarizeFormationDocument(doc).actual;
  assert.equal(personnel.knownValue, 46);
  assert.equal(personnel.estimatedValue, 16);
  assert.deepEqual({ personnel: personnel.total, equipment: { 'm60-tank': equipment['m60-tank']!.total } }, doc.metadata?.controlTotals);
  assert.equal(equipment['m60-tank']!.total, 14);
  assert.equal(equipment['m35-truck']!.complete, false);
  assert.deepEqual(equipment['m35-truck']!.missing.map(m => m.nodeId), ['demo-tank-co']);
  assert.deepEqual(doc.nodes.find(n => n.id === 'demo-tank-p1')?.direct.equipment?.['m35-truck'], { status: 'known', value: 0 });
  assert.equal(equipment['m88-recovery']!.hasAmbiguous, true);
});

test('111 个母建制补齐目录完整、逐型号对账一致且部署可验证', () => {
  const manifest = JSON.parse(readFileSync('assets/legacy/manifest.json', 'utf8'));
  const catalogRaw = JSON.parse(readFileSync('assets/orbat/equipment-catalog.json', 'utf8'));
  const normalizedCatalog = normalizeEquipmentCatalog(catalogRaw);
  assert.equal(manifest.counts.total, 111);
  assert.equal(manifest.counts.red, 50);
  assert.equal(manifest.counts.blue, 61);
  assert.equal(manifest.counts.fulda, 43);
  assert.equal(manifest.counts.northag, 51);
  assert.equal(manifest.counts.hq, 17);
  assert.equal(manifest.counts.withNumericCoordinates, 95);
  assert.equal(manifest.counts.legacyEquipmentGroups, 1466);
  assert.equal(manifest.counts.legacyNumericStocks, 1948);
  assert.equal(manifest.counts.legacyModelStrings, 417);
  assert.equal(manifest.counts.onMapDeployments + manifest.counts.offMap, 111);
  assert.equal(manifest.counts.readyForPlay, 0);
  assert.equal(Object.keys(normalizedCatalog.equip).length, manifest.counts.equipmentCatalogItems);
  assert.equal(digestOf(normalizedCatalog), manifest.equipmentCatalog.digest);
  assert.equal(manifest.units.length, 111);
  const ids = new Set<string>();
  let nodes = 0;
  let withPlatoons = 0;
  for (const summary of manifest.units) {
    const id = summary.motherId as string;
    assert.equal(ids.has(id), false, `duplicate ${id}`);
    ids.add(id);
    const dir = resolve('assets/legacy', summary.path as string);
    for (const file of ['legacy-extract.json', 'formation.json', 'deployments.json', 'review.md']) {
      assert.equal(existsSync(resolve(dir, file)), true, `${id}/${file}`);
    }
    const extract = JSON.parse(readFileSync(resolve(dir, 'legacy-extract.json'), 'utf8'));
    assert.equal(extract.motherId, id);
    assert.equal(extract.readyForPlay, false);
    assert.equal(extract.source.kind, 'legacy');
    assert.equal(extract.aliases.includes(id), true);
    const formation = JSON.parse(readFileSync(resolve(dir, 'formation.json'), 'utf8')) as FormationDocument;
    assert.equal(formation.schemaVersion, 2);
    assert.equal(formation.root_id, summary.rootId);
    assert.equal(formation.equipmentCatalogRef?.digest, manifest.equipmentCatalog.digest);
    validateFormationTree(formation);
    assert.equal(formation.nodes.length, summary.formationNodes);
    nodes += formation.nodes.length;
    if (formation.nodes.some((node) => node.echelon === 'platoon')) withPlatoons += 1;
    for (const node of formation.nodes) {
      assert.equal(['legacy', 'historic', 'standard', 'estimate', 'synthetic'].includes(node.source?.kind ?? ''), true, `${id} ${node.id} source`);
      for (const key of Object.keys(node.direct.equipment ?? {})) {
        assert.equal(resolveEquipmentId(normalizedCatalog, key), key, `${id} ${key}`);
      }
    }
    const deployments = JSON.parse(readFileSync(resolve(dir, 'deployments.json'), 'utf8'));
    validateDeployments(formation, deployments);
    if (extract.position.status === 'on_map') {
      assert.equal(deployments.entities.length, 1, id);
      assert.equal(deployments.entities[0].formationNodeId, formation.root_id);
      assert.equal(deployments.entities[0].location.lon, extract.position.lon);
      assert.equal(deployments.entities[0].location.lat, extract.position.lat);
      assert.equal(deployments.metadata.offMap ?? null, null);
    } else {
      assert.equal(deployments.entities.length, 0, id);
      assert.ok(deployments.metadata.offMap, id);
      assert.equal(summary.deploymentEntityId, null);
    }
    const aggregate = summarizeFormationDocument(formation, { catalog: normalizedCatalog }).actual;
    const legacyTotals = new Map<string, number>();
    for (const item of extract.totals.equipment) {
      legacyTotals.set(item.equipmentId, (legacyTotals.get(item.equipmentId) ?? 0) + item.quantity.value);
    }
    for (const [equipmentId, expected] of legacyTotals) {
      const actual = aggregate.equipment[equipmentId];
      if (!actual) {
        assert.equal(expected, 0, `${id} missing ${equipmentId}`);
        continue;
      }
      assert.equal(actual.total, expected, `${id} ${equipmentId}`);
      assert.equal(actual.complete, true, `${id} ${equipmentId} incomplete`);
    }
    for (const [equipmentId, item] of Object.entries(aggregate.equipment)) {
      if (!legacyTotals.has(equipmentId)) assert.equal(item.total, 0, `${id} extra ${equipmentId}`);
    }
    assert.equal(aggregate.personnel.complete, true, `${id} personnel`);
    if (extract.personnel.status === 'known') {
      assert.equal(aggregate.personnel.total, extract.personnel.value, `${id} personnel total`);
    } else {
      assert.equal(aggregate.personnel.total > 0, true, `${id} estimated personnel`);
    }
    const review = readFileSync(resolve(dir, 'review.md'), 'utf8');
    for (const heading of ['## 原始出处与资料', '## 人员与逐型号对账', '## 分配方法、模板与来源', '## 冲突与口径记录', '## 部署与入场条件', '## 战备、动员、补给与 R1 初值', '## 待裁项与完成度']) {
      assert.match(review, new RegExp(heading));
    }
    assert.match(review, /readyForPlay = false/);
  }
  assert.equal(nodes, manifest.counts.formationNodes);
  assert.equal(nodes > 20000, true);
  assert.equal(withPlatoons > 50, true);
});

test('扩展装备目录覆盖旧账型号并保留既有基础条目', () => {
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync('assets/orbat/equipment-catalog.json', 'utf8')),
  );
  assert.equal(Object.keys(catalog.equip).length >= 421, true);
  assert.equal(resolveEquipmentId(catalog, 'M60A1'), 'm60-tank');
  assert.equal(resolveEquipmentId(catalog, 'T-64A/B'), 't-64a-b');
  assert.equal(resolveEquipmentId(catalog, 'M1 Abrams'), 'm1-tank');
  assert.equal(resolveEquipmentId(catalog, 'TOW 车载') !== null, true);
  assert.equal(resolveEquipmentId(catalog, '2S1 122mm') !== null, true);
});
