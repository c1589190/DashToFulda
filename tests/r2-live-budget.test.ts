import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { makeTempDir } from './helpers.js';
import { bindLiveBudget } from './r2-live-budget.js';

test('联网验收按授权目录跨进程锁定总请求数，另开临时局不能复用额度', () => {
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
  for (const reserve of [request, resume, bindLiveBudget(budget, first, true)]) {
    assert.throws(reserve, { code: 'AGENT_BUDGET_EXHAUSTED' });
  }
});
