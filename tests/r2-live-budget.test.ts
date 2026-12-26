import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTempDir } from './helpers.js';
import { bindLiveBudget } from './r2-live-budget.js';

test('联网验收跨进程累计超过 128 次请求，另开临时局不能混入同一计数', () => {
  const first = makeTempDir('r2-budget-first');
  const second = makeTempDir('r2-budget-second');
  const budget = join(makeTempDir('r2-budget'), 'approval');
  assert.throws(() => bindLiveBudget('relative', first, false), { code: 'LIVE_BUDGET_PATH_REQUIRED' });
  const request = bindLiveBudget(budget, first, false);
  for (let index = 0; index < 10; index++) request();
  assert.throws(() => bindLiveBudget(budget, second, false), { code: 'LIVE_BUDGET_UNAVAILABLE' });
  assert.throws(() => bindLiveBudget(budget, second, true), { code: 'LIVE_BUDGET_MISMATCH' });
  const resume = bindLiveBudget(budget, first, true);
  resume(); request();
  for (let index = 0; index < 120; index++) (index % 2 ? request : resume)();
  assert.equal(readdirSync(budget).filter(name => name.startsWith('request-')).length, 132);
});
