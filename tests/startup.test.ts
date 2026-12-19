import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openGame, readStartup } from '../src/config/startup.js';
import { loadPublishedCampaign } from '../src/storage/campaign-store.js';

test('配置选择剧本，存档保留加成，续局拒绝更换参数', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fulda-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  const config = { ...readStartup('config/startup.json'), assetsDir: 'tests/fixtures', saveDir: join(dir, 'game'),
    groundPowerBonusPct: { red: 12.5, blue: 0 } };
  writeFileSync(path, JSON.stringify(config));
  const game = openGame(readStartup(path), config.saveDir);
  assert.equal(game.hour, 0);
  assert.deepEqual(openGame(config, config.saveDir), game);
  const saved = loadPublishedCampaign(config.saveDir).state;
  assert.ok(saved.units['blue-11acr']);
  assert.deepEqual(saved.groundPowerBonusPct, config.groundPowerBonusPct);
  config.groundPowerBonusPct.red = 0;
  assert.throws(() => openGame(config, config.saveDir), /不一致/);
  assert.deepEqual(loadPublishedCampaign(config.saveDir).state, saved);
});

test('启动配置拒绝无效端口、加成和拼错的字段', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fulda-invalid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  const config = readStartup('config/startup.json');
  for (const patch of [{ play: { ...config.play, port: 65536 } }, { assetDir: 'typo' },
    ...[-1, 101, '10'].map(red => ({ groundPowerBonusPct: { red, blue: 0 } }))]) {
    writeFileSync(path, JSON.stringify({ ...config, ...patch }));
    assert.throws(() => readStartup(path), /配置无效/);
  }
});
