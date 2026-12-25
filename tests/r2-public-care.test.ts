import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { handoff, type Scope } from '../src/care/handoff.js';
import { inventory } from '../src/care/files.js';
import { loadPublishedChain } from '../src/storage/campaign-store.js';
import { listenViewerServer } from '../src/viewer/server.js';
import { makeTempDir } from './helpers.js';
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from './r2-campaign-helpers.js';
import { a } from './r2-isolated-helpers.js';

const scopeFor = (openingHour: number): Scope => ({ kind: 'public', recipient: 'public', reportId: `r2-round-h${openingHour}` });
const publicNote = 'R2 合成推演公开轮次简讯：仅公布游戏时钟，不含战况。';

test('公开 R2 简讯只来自指定已签发布轮；重新审批、隔离席位与只读入口', async t => {
  const { saveDir, service, host, seatIds, principals, tokens, referee } = createR2CampaignSample();
  const base = makeTempDir('r2-public-care');
  const oldScope = scopeFor(16), newScope = scopeFor(20);
  await assert.rejects(handoff(saveDir, tokens.host!, oldScope), /NO_REPORT/);
  function sign(hour: number) {
    openR2Round(service, host, hour);
    for (const seat of seatIds) submitR2Order(service, principals[seat]!, seat, hour, 'recon');
    publishR2Recon(service, host, hour);
    for (const seat of seatIds) submitR2Order(service, principals[seat]!, seat, hour, 'orders', seat === 'blue:fulda' ? {
      actionId: 'synthetic-private-action', targetUnit: a, type: 'defend',
    } : undefined);
    service.freezeOrders(host, { operationId: `public-freeze-${hour}` });
    assert.equal(service.runTrial(host, { operationId: `public-trial-${hour}`, refereeInput: referee(hour) }).status, 'completed');
    service.signTrial(host, { operationId: `public-sign-${hour}` });
  }
  sign(16);
  await assert.rejects(handoff(saveDir, tokens.host!, oldScope), /NO_REPORT/);
  service.publishRound(host, { operationId: 'public-publish-16' });
  const version = inventory(saveDir).version;
  const old = await handoff(saveDir, tokens.host!, oldScope);
  assert.deepEqual(old.preview, { openingHour: 16, closingHour: 20, notice: publicNote });
  assert.equal(inventory(saveDir).version, version);
  const signed = loadPublishedChain(saveDir).rounds[0]!.history;
  const nodeId = service.listTimelineNodes(host).formal.headNodeId;
  assert.deepEqual(service.publicR2Bulletin(host, { nodeId }), { preview: old.preview, approval: old.approval });
  assert.deepEqual(service.publicR2Bulletin(host, { nodeId, approval: old.approval }), { bulletin: old.preview });
  for (const reportId of ['synthetic-private-action', signed.trialId, signed.digest, 'r2-round-h016', 'r2-round-h24']) {
    await assert.rejects(handoff(saveDir, tokens.host!, { ...oldScope, reportId }), /NO_REPORT/);
  }
  await assert.rejects(handoff(saveDir, tokens['blue:fulda']!, oldScope), /HOST_REQUIRED/);
  await assert.rejects(handoff(saveDir, tokens.host!, { ...oldScope, recipient: 'dm-blue-fulda' }), /APPROVAL_REQUIRED/);
  const invalid = join(base, 'invalid');
  await assert.rejects(handoff(saveDir, tokens.host!, oldScope, undefined, { target: invalid, approval: 'not-approved' }), /STALE_APPROVAL/);
  assert.equal(existsSync(invalid), false);
  sign(20);
  await assert.rejects(handoff(saveDir, tokens.host!, newScope), /NO_REPORT/);
  service.publishRound(host, { operationId: 'public-publish-20' });
  assert.throws(() => service.publicR2Bulletin(host, { nodeId, approval: old.approval }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(handoff(saveDir, tokens.host!, oldScope, undefined, { target: invalid, approval: old.approval! }), /STALE_APPROVAL/);
  assert.equal(existsSync(invalid), false);
  const destination = join(base, 'approved');
  const current = await handoff(saveDir, tokens.host!, oldScope);
  const next = await handoff(saveDir, tokens.host!, newScope);
  assert.deepEqual(next.preview, { openingHour: 20, closingHour: 24, notice: publicNote });
  await assert.rejects(handoff(saveDir, tokens.host!, oldScope, undefined, { target: invalid, approval: next.approval! }), /STALE_APPROVAL/);
  await handoff(saveDir, tokens.host!, oldScope, undefined, { target: destination, approval: current.approval! });
  assert.deepEqual(readdirSync(join(destination, 'data')), ['public.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(destination, 'data/public.json'), 'utf8')), old.preview);
  const manifest = JSON.parse(readFileSync(join(destination, 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['entries', 'hour', 'kind', 'recipient', 'reportId', 'schema']);
  assert.equal(manifest.hour, 20);
  assert.doesNotMatch(JSON.stringify(manifest), /synthetic-private-action|blue:fulda|campaignId|referee|signature|rulesDigest/);
  const readOnly = await listenViewerServer({ saveDir, port: 0, runtime: service, readOnly: true });
  t.after(() => readOnly.close());
  const response = await fetch(new URL('/api/runtime/timeline/public-round', readOnly.url), { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: `Bearer ${tokens.host}`,
  }, body: JSON.stringify({ nodeId, approval: current.approval }) });
  assert.equal(response.status, 405);
  assert.doesNotMatch(await response.text(), /synthetic-private-action|R2 合成推演公开轮次简讯/);
});
