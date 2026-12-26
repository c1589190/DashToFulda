import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, symlinkSync, unlinkSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTempDir } from './helpers.js';
import { doubleLine } from './care-fixture.js';
import { advanceFormalRound, setupTimelineRuntime, TIMELINE_R1_RULES, upgradeEnv } from './timeline-helpers.js';
import type { CombatSelection } from '../src/model/combat-rules.js';
import { loadCombatManifest } from '../src/storage/combat-resources.js';
import { parseTacticRules } from '../src/tactics/rules.js';
import { readTacticResource, writeTacticResource } from '../src/tactics/resources.js';
import { restoreLegacyBackup } from '../src/timeline/upgrade.js';
import { inventory, sizes } from '../src/care/files.js';
import { inspect } from '../src/care/inspect.js';
import { createScratch, space, clean } from '../src/care/scratch.js';
import { migrate } from '../src/care/copy.js';
import { handoff, restore, type Scope } from '../src/care/handoff.js';
import { openDecisionRuntime } from '../src/runtime/service.js';
import { readJsonFile, writeJsonAtomic } from '../src/storage/io.js';
import { hydrateState } from '../src/storage/resources.js';
import type { TrialResultFile } from '../src/runtime/work-types.js';
import { readTimelineView } from '../src/timeline/store.js';
import { loadPublishedChain, parseRoundHistory, readCurrentPointer } from '../src/storage/campaign-store.js';
const base = makeTempDir('care-test');
const env = doubleLine(),
  root = env.saveDir,
  token = env.tokens.host!;
const backup: Scope = { kind: 'backup', recipient: 'host-1' };
test('双线侦察旧试算副本迁移、显式清理、主持恢复与续推', async () => {
  const trials = inventory(root).entries.filter((e) => e.name.includes('/trials/'));
  assert.equal(trials.length, 2);
  for (const t of trials) {
    const path = join(root, t.name);
    const f = readJsonFile<TrialResultFile>(path);
    f.result.candidateState = hydrateState(root, f.result.candidateState);
    writeJsonAtomic(path, f);
  }
  const old = sizes(root),
    start = performance.now(),
    before = inspect(root),
    elapsed = performance.now() - start;
  assert.deepEqual(before.issues, []);
  const copy = join(base, 'copy');
  migrate(root, copy);
  const at = performance.now(),
    after = inspect(copy);
  console.log({ old, new: sizes(copy), elapsed, after: performance.now() - at, digest: after.stateDigest });
  assert.equal(before.stateDigest, after.stateDigest);
  assert.equal(inventory(root).version, before.version);
  assert.ok(sizes(copy).trial! < old.trial!);
  assert.equal(readdirSync(join(copy, 'resources/formations')).length, 1);
  const tmp = createScratch(copy, 'trial');
  writeFileSync(join(tmp.dir, 'notes'), 'a');
  assert.throws(() => clean(copy, tmp.name));
  tmp.close();
  const preview = () => space(copy).directories[0]!.confirmation!;
  const stale = preview();
  writeFileSync(join(tmp.dir, 'notes'), 'ab');
  assert.throws(() => clean(copy, tmp.name, stale));
  const ref = join(copy, 'audit.json');
  writeJsonAtomic(ref, { path: tmp.dir });
  assert.equal(preview(), null);
  unlinkSync(ref);
  symlinkSync(root, join(tmp.dir, 'redirect'));
  assert.throws(preview);
  unlinkSync(join(tmp.dir, 'redirect'));
  assert.throws(() => clean(copy, '../history'));
  clean(copy, tmp.name, preview());
  assert.ok(!existsSync(tmp.dir));
  const child = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import {createScratch} from './dist/src/care/scratch.js';createScratch(process.argv[1],'recon');process.kill(process.pid,'SIGKILL')`,
    copy,
  ]);
  assert.ok(child.signal);
  assert.equal(space(copy).directories[0]?.state, 'interrupted');
  assert.equal(space(copy).directories[0]?.allowed, false);
  const target = join(base, 'backup');
  const approval = (await handoff(copy, token, backup)).approval!;
  const receipt = (await handoff(copy, token, backup, undefined, { approval, target })).receipt!;
  const restored = join(base, 'restored');
  const host = restore(target, restored, receipt);
  assert.equal(inspect(restored).stateDigest, before.stateDigest);
  assert.equal(readTimelineView(restored, true).branches.size, 2);
  const s = openDecisionRuntime({ saveDir: restored });
  assert.throws(() => s.authenticate(token));
  assert.equal(s.authenticate(host.credential).participantId, host.id);
  advanceFormalRound({ ...env, saveDir: restored });
  assert.equal(readCurrentPointer(restored).hour, 28);
  writeFileSync(join(target, 'data/current.json'), '{}');
  assert.throws(() => restore(target, join(base, 'bad'), receipt));
  assert.ok(!existsSync(join(base, 'bad')));
});
test('两席只读投影、侧限战报拒绝公开与诊断独立授权', async () => {
  const history = parseRoundHistory(root, readCurrentPointer(root).historyPaths.at(-1)!);
  const reportId = history.r1!.reports![0]!.reportId;
  for (const scope of [
    { kind: 'seat', recipient: 'dm-red-fulda', seat: 'red:fulda' },
    { kind: 'seat', recipient: 'dm-blue-fulda', seat: 'blue:fulda' },
    { kind: 'diagnostic', recipient: 'host-1' },
  ] as Scope[]) {
    const target = join(base, scope.recipient);
    const { approval } = await handoff(root, token, scope);
    await handoff(root, token, scope, undefined, { target, approval: approval! });
    const text = readFileSync(join(target, 'data', scope.kind + '.json'), 'utf8');
    assert.doesNotMatch(text, /credential|frozenOrders|refereeInput/);
    if (scope.seat) {
      const red = scope.seat.startsWith('red');
      assert.ok(text.includes(red ? 'red-1st-armor' : 'blue-11acr'));
      assert.ok(!text.includes(red ? 'blue-11acr' : 'red-1st-armor'));
    }
  }
  await assert.rejects(handoff(root, token, { kind: 'public', recipient: 'public', reportId }), /NO_REPORT/);
  await assert.rejects(handoff(root, token, { kind: 'seat', recipient: 'dm-red-fulda', seat: 'blue:fulda' }));
  await assert.rejects(handoff(root, 'bad', backup));
});
test('损坏、并发、越界与敏感字段拒绝且不改源', async () => {
  const tmp = join(base, 'fault');
  migrate(root, tmp);
  const dest = join(base, 'blocked');
  const approve = async () => (await handoff(tmp, token, backup)).approval!;
  const approval = await approve();
  const flag = join(tmp, 'test.lock');
  assert.equal(inspect(tmp, () => writeFileSync(flag, '')).blocked, true);
  assert.ok(inspect(tmp).blocked);
  unlinkSync(flag);
  const work = join(tmp, 'work/campaign.json');
  const old = readFileSync(work);
  const record = JSON.parse(String(old));
  record.participants['host-1'].apiKey = 'never';
  writeJsonAtomic(work, record);
  for (const a of [approval, await approve()])
    await assert.rejects(handoff(tmp, token, backup, undefined, { approval: a, target: dest }));
  assert.ok(!existsSync(dest));
  writeFileSync(work, old);
  for (const pattern of [/^history\//, /^timeline\/receipts\//, /\/trials\//, /^timeline\/branches\/main/]) {
    const f = join(tmp, inventory(tmp).entries.find((e) => pattern.test(e.name))!.name);
    const original = readFileSync(f);
    writeFileSync(f, '{}');
    assert.ok(inspect(tmp).blocked);
    assert.equal(readFileSync(f, 'utf8'), '{}');
    writeFileSync(f, original);
  }
  const resource = join(tmp, inventory(tmp).entries.find((e) => e.name.startsWith('resources/'))!.name);
  writeFileSync(resource, '{}');
  const v = inventory(tmp).version;
  assert.ok(inspect(tmp).blocked);
  assert.equal(inventory(tmp).version, v);
  unlinkSync(resource);
  assert.throws(() => migrate(tmp, dest));
  assert.ok(!existsSync(dest));
  symlinkSync(root, resource);
  assert.ok(inspect(tmp).blocked);
});

const lockedRules: CombatSelection = {
  schemaVersion: 1, version: 'R1', synthetic: true, rules: JSON.parse(JSON.stringify(TIMELINE_R1_RULES)),
  components: [{ kind: 'tactic', version: 'care.1', visibility: 'host', value: { cardName: 'PRIVATE_CARE_CARD' } }],
};

test('规则资源跨双线迁移和主持恢复；席位和公开包不带私有卡库', async () => {
  const env = doubleLine(lockedRules);
  const root = env.saveDir;
  const hostToken = env.tokens.host!;
  const tactics = parseTacticRules(JSON.parse(readFileSync('tests/fixtures/tactics-r2.json', 'utf8')));
  const access = { campaignId: env.openingState.campaignId, seat: 'blue:fulda' as const };
  const privateRef = writeTacticResource(root, { campaignId: access.campaignId, ownerSeat: access.seat, rules: tactics,
    source: { id: 'PRIVATE_CARE_CARD_FILE' } });
  const before = inspect(root);
  assert.equal(before.blocked, false);
  const ref = env.openingState.combatRules!;
  const manifest = loadCombatManifest(root, ref);
  const component = manifest.components[0]!;
  assert.ok(before.references.has(component.path));
  const copy = join(base, 'rules-copy');
  migrate(root, copy);
  assert.equal(inspect(copy).stateDigest, before.stateDigest);
  assert.deepEqual(loadCombatManifest(copy, ref), manifest);
  assert.equal(readTimelineView(copy, true).branches.size, 2);
  assert.equal(readdirSync(join(copy, 'resources/combat-components')).length, 1);
  const target = join(base, 'rules-backup');
  const { approval } = await handoff(copy, hostToken, backup);
  const { receipt } = await handoff(copy, hostToken, backup, undefined, { approval: approval!, target });
  const restored = join(base, 'rules-restored');
  restore(target, restored, receipt!);
  assert.equal(inspect(restored).stateDigest, before.stateDigest);
  assert.equal(readTimelineView(restored, true).branches.size, 2);
  assert.deepEqual(loadCombatManifest(restored, ref), manifest);
  assert.equal(readTacticResource(restored, privateRef, tactics, access).instructions.id, 'PRIVATE_CARE_CARD_FILE');
  assert.throws(() => readTacticResource(restored, privateRef, tactics, { ...access, seat: 'red:fulda' }), { code: 'NEEDS_RULING' });
  advanceFormalRound({ ...env, saveDir: restored }, { rulePath: 'R1' });
  assert.equal(readCurrentPointer(restored).hour, 28);
  const last = loadPublishedChain(copy).rounds.at(-1)!.history;
  await assert.rejects(handoff(copy, hostToken, { kind: 'public', recipient: 'public', reportId: last.r1!.reports![0]!.reportId }), /NO_REPORT/);
  const seatScope = { kind: 'seat', recipient: 'dm-blue-fulda', seat: 'blue:fulda' } satisfies Scope;
  const seatTarget = join(base, 'rules-seat');
  const { approval: seatApproval } = await handoff(copy, hostToken, seatScope);
  await handoff(copy, hostToken, seatScope, undefined, { approval: seatApproval!, target: seatTarget });
  assert.deepEqual(readdirSync(join(seatTarget, 'data')), ['seat.json']);
  assert.doesNotMatch(readFileSync(join(seatTarget, 'data', 'seat.json'), 'utf8'), /PRIVATE_CARE_CARD|combatRules|combat-components/);
  await assert.rejects(handoff(copy, env.tokens['blue:fulda']!, backup), /HOST_REQUIRED/);
  assert.equal(inventory(root).version, before.version);
  const copyPointer = readCurrentPointer(copy);
  unlinkSync(join(copy, component.path));
  const lost = inspect(copy);
  assert.equal(lost.blocked, true);
  assert.ok(lost.issues.some(issue => issue.code === 'RULE_RESOURCE_MISSING' && issue.location.endsWith(':combat-components')));
  assert.deepEqual(readCurrentPointer(copy), copyPointer);
  assert.equal(loadPublishedChain(copy).rounds.at(-1)!.history.digest, last.digest);
});

test('带规则清单的时间线升级可中断、重试并回退到原单线', () => {
  const env = setupTimelineRuntime('rules-upgrade', { rulePath: 'R1', combatRules: lockedRules });
  const ref = env.openingState.combatRules!;
  const pointer = readCurrentPointer(env.saveDir);
  const history = loadPublishedChain(env.saveDir).rounds.map(round => round.history.digest);
  env.restart({ timelineFaultInjector(stage: string) {
    if (stage === 'upgrade-before-pointer-swap') throw new Error('synthetic upgrade interruption');
  } });
  assert.throws(() => upgradeEnv(env, 'rules-upgrade-interrupted'));
  assert.deepEqual(readCurrentPointer(env.saveDir), pointer);
  assert.equal(loadCombatManifest(env.saveDir, ref).version, 'R1');
  env.restart();
  const upgraded = upgradeEnv(env, 'rules-upgrade-complete');
  assert.equal(readCurrentPointer(env.saveDir).schemaVersion, 2);
  restoreLegacyBackup(env.saveDir, upgraded.backupPath!);
  assert.deepEqual(readCurrentPointer(env.saveDir), pointer);
  assert.deepEqual(loadPublishedChain(env.saveDir).rounds.map(round => round.history.digest), history);
  assert.equal(loadCombatManifest(env.saveDir, ref).version, 'R1');
  advanceFormalRound(env, { rulePath: 'R1' });
  assert.equal(readCurrentPointer(env.saveDir).hour, 28);
});
