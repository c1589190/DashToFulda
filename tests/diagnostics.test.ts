import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync, appendFileSync, symlinkSync, readdirSync } from 'node:fs';
import { diagnosticReport } from '../src/logging/diagnostics.js';
import { makeTempDir } from './helpers.js';

test('日志按局与时刻分页、归档、过滤；损坏、轮转及旧格式报告证据不足', async () => {
  const dir = makeTempDir('diagnostics'),
    path = join(dir, 'campaign.log');
  const row = {
    campaignId: 'fixture',
    event: 'agent.request.completed',
    gameHour: 4,
    operation: 'runtime',
    level: 'info',
    ts: '2026-01-01T00:00:00.000Z',
    phase: 'recon',
    durationMs: 12,
    trialId: 'trial-H004-1',
    result: 'completed',
    usageKnown: true,
    usageTokens: 5,
    message: 'PRIVATE_TEXT',
    debug: { seat: 'SECRET_USER' },
    counts: { other: 'PRIVATE_TOKEN' },
    credential: 'hidden',
    board: { unit: 'PRIVATE_UNIT' },
    modelConversation: ['PRIVATE_CHAT'],
  };
  const read = (query = '', mode: 'archive' | 'page' | 'export' = 'page') =>
    diagnosticReport(dir, 'fixture', new URLSearchParams(query), mode);
  const sample = (extra: object) => JSON.stringify({ ...row, ...extra }) + '\n';
  writeFileSync(path, Array.from({ length: 51 }, (_, i) => sample({ durationMs: i })).join(''));
  writeFileSync(
    path + '.1',
    'broken\n' +
      sample({ campaignId: 'other' }) +
      sample({ gameHour: 8 }) +
      sample({ trialId: 'PRIVATE_KEY', phase: 'PRIVATE_ORDER', errorCode: 'SECRET_KEY' }),
  );
  symlinkSync(path, join(dir, 'mcp.log'));
  const page = await read('hour=4');
  assert.deepEqual(page.warnings.sort(), ['INVALID_LINE', 'REQUEST_GAP', 'ROTATED']);
  assert.equal(page.records.length, 50);
  assert.equal(page.stats.total, 52);
  assert.equal(page.stats.knownTokens, 260);
  const end = await read('hour=4&cursor=' + page.next);
  assert.equal(end.records.length, 2);
  assert.equal(end.next, undefined);
  const report = await read('hour=4', 'export');
  assert.equal(report.records.length, 52);
  assert.doesNotMatch(JSON.stringify(report), /hidden|SECRET|PRIVATE|credential|modelConversation|board/);
  const a = await read('hour=4', 'archive');
  assert.ok(a.archiveId);
  const b = await read('hour=4', 'archive');
  assert.equal(a.archiveId, b.archiveId);
  appendFileSync(path, sample({ level: 'warn', errorCode: 'TEST_ERROR' }));
  await assert.rejects(read('hour=4&cursor=' + page.next), { code: 'VERSION_CONFLICT' });
  assert.equal((await read('level=warn&errorCode=TEST_ERROR&operation=runtime&trialId=trial-H004-1')).stats.total, 1);
  assert.equal((await read('from=2026-02-01')).stats.total, 0);
  writeFileSync(path, '');
  assert.equal((await read('archive=' + a.archiveId)).stats.total, 52);
  appendFileSync(
    join(
      dir,
      readdirSync(dir).find((n) => n.endsWith('.jsonl'))!,
    ),
    sample({ gameHour: 9 }),
  );
  await assert.rejects(read('archive=' + a.archiveId + '&hour=4', 'export'), { code: 'ARCHIVE_CHANGED' });
  await assert.rejects(read('archive=../bad'), { code: 'INVALID_RUNTIME_INPUT' });
  await assert.rejects(read('', 'archive'), { code: 'INVALID_RUNTIME_INPUT' });
});
