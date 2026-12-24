import test from 'node:test';
import assert from 'node:assert/strict';
import { Logger, QuerySummarySink, runtimeLogger } from '../src/logging/index.js';
import { MemorySink, makeTempDir, readLogLines } from './helpers.js';
import { createTimelineSave } from './timeline-helpers.js';
import { join } from 'node:path';

test('合成两轮侦察、收单、试算、签署和提交各记录一次', () => {
  const dir = makeTempDir('stage-log');
  createTimelineSave('stages', { rulePath: 'R1', recon: true }, undefined, runtimeLogger(dir, 'sample'));
  const logs = readLogLines(join(dir, 'sample.log'));
  for (const event of [
    'store.loaded',
    'recon.frozen',
    'recon.signed',
    'recon.published',
    'orders.frozen',
    'trial.started',
    'trial.complete',
    'trial.signed',
    'commit.validated',
    'commit.committed',
    'round.completed',
  ]) {
    assert.equal(logs.filter((r) => r.event === event).length, 2, event);
  }
  assert.equal(logs.filter((r) => r.event === 'trial.phase.complete').length, 6);
  assert.equal(logs.filter((r) => r.event === 'orders.confirmed').length, 16);
  assert.equal(new Set(logs.filter((r) => r.event === 'commit.validated').map((r) => r.trialId)).size, 2);
});

test('查询按战局合并，慢请求和失败不被吞掉', () => {
  const out = new MemorySink(),
    sink = new QuerySummarySink(out);
  const log = new Logger({ sink });
  for (const campaignId of ['a', 'a', 'b', 'a']) log.info('runtime.chat_history', { campaignId, durationMs: 3 });
  log.warn('runtime.chat_history', { campaignId: 'a', result: 'failed', durationMs: 1 });
  log.info('runtime.chat_history', { campaignId: 'a', durationMs: 500 });
  sink.flush();
  assert.deepEqual(
    out.records.map((r) => r.durationMs),
    [3, 3, 1, 500, 6],
  );
  assert.equal(out.records.at(-1)?.repetitions, 2);
});
