import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScenario } from '../../src/scenario/loader.js';
import { issueSeconds, validateCurve } from '../../src/mobilization/curve.js';
import { prepareMobilizationRound } from '../../src/mobilization/prepare.js';
import { directStockOfFormationNode } from '../../src/mobilization/progress.js';
import { addStock, emptyStock } from '../../src/mobilization/stock.js';

test('曲线按有效时间插值，拒绝倒退，旧计划保持线性', () => {
  assert.equal(issueSeconds(50,100),50);
  assert.equal(issueSeconds(25,100,[[0,0],[500,700],[1000,1000]]),35);
  assert.throws(() => validateCurve([[0,0],[500,700],[500,800],[1000,1000]]));
  assert.throws(() => validateCurve([[0,0],[400,700],[600,600],[1000,1000]]));
});

test('1980正式局逐节点核对开局、两轮、集结与终值', () => {
  const state = loadScenario().openingState;
  assert.equal(state.scenarioVersion, '0.3.0');
  const plans = state.mobilization!.plans.filter(p => p.approval === 'approved');
  assert.equal(plans.length,15);
  assert.ok(!plans.some(p => p.motherId === 'WP-19MSD'));
  let startHour = 0;
  for (const endHour of [0,4,8,24,48,72,84,96,108]) {
    if (endHour) {
      const round = prepareMobilizationRound(state, {}, { startHour, endHour })!;
      round.finalize(state);
      state.hour = endHour;
      startHour = endHour;
    }
    const index = new Map(state.formations.nodes.map(n => [n.id,n]));
    for (const p of plans) {
      const nodes = Object.values(state.mobilization!.nodes).filter(n => n.planId === p.planId);
      const total = nodes.reduce((sum,n) => addStock(sum,directStockOfFormationNode(index.get(n.nodeId)!)),emptyStock());
      if (!endHour) assert.deepEqual(total,p.arrived,p.planId);
      if (endHour >= p.normalHours!) {
        assert.deepEqual(total,p.target,p.planId);
        assert.ok(nodes.every(n => n.status === 'completed'));
      } else if (endHour) {
        assert.ok(total.personnel > p.arrived!.personnel && total.personnel < p.target!.personnel,p.planId);
      }
      if (p.planId === 'WP-20MSD' && endHour === 24) {
        const expected = p.arrived!.personnel + 0.7 * (p.target!.personnel - p.arrived!.personnel);
        assert.ok(Math.abs(total.personnel - expected) < nodes.length);
      }
    }
  }
});
