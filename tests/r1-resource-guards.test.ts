import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { loadScenario } from '../src/scenario/index.js';
import { runR1StrikePhase, applyDueR1StrikeLossesUpTo, createR1StrikeRuntime } from '../src/simulation/r1-strike.js';
import { runR1AirPhase } from '../src/simulation/r1-air-phase.js';
import { runR1GroundPhase } from '../src/simulation/ground-phase.js';
import type { FrozenAirShare, RefereeInput } from '../src/simulation/types.js';
import { digestOf } from '../src/storage/digest.js';

const window = { startHour: 0, endHour: 4 };
const rules = { version: 'R1' };
function fixture() {
  const state = loadScenario(resolve('assets')).openingState;
  const share: FrozenAirShare = {
    shareId: 'S', side: 'blue', theater: 'fulda', mission: 'independent-strike',
    baseId: 'blue-fulda-ab', sorties: 4, coefficient: 1, effectiveSorties: 4,
    consumed: false, consumedPhase: null, status: 'reserved',
  };
  const referee: RefereeInput = {
    turn: 0, targetTurn: 4, synthetic: true, rules, rulesVersion: 'R1', rulesDigest: digestOf(rules),
    air: { shares: [] }, ground: { movements: [], engagements: [] },
    strikes: [{ id: 'strike', side: 'blue', theater: 'fulda', shareIds: ['S'],
      targetAirbaseId: 'red-werra-ab', startHour: 1, endHour: 2,
      losses: [{ unitId: 'red-1st-armor', personnel: 1 }] }],
  };
  return { state, share, referee, strike: referee.strikes[0]!, shares: new Map([['S', share]]) };
}

for (const status of ['aborted', 'cancelled'] as const) {
  test(`R1 ${status} 未出动的空袭在提前回放和正式核销中都不产生战损`, () => {
    const { state, referee, strike, shares, share } = fixture();
    strike.status = status;
    const before = state.units['red-1st-armor']!.personnel;
    const runtime = createR1StrikeRuntime();
    applyDueR1StrikeLossesUpTo(state, referee, window, rules, runtime, 2);
    assert.equal(state.units['red-1st-armor']!.personnel, before);
    runR1StrikePhase(state, referee, window, shares, {}, { runtime });
    assert.equal(state.units['red-1st-armor']!.personnel, before);
    assert.equal(share.releasedSorties, 4);
  });
}

test('R1 空袭效果不能在起飞前或任务结束后生效', () => {
  for (const hour of [0.75, 2.25]) {
    const { state, referee, strike, shares } = fixture();
    strike.effectiveHour = hour;
    assert.throws(() => runR1StrikePhase(state, referee, window, shares), {code: 'OUTSIDE_TIME_WINDOW'});
  }
});

test('R1 空袭按整数秒回放并且只扣一次', () => {
  const { state, referee, strike, shares } = fixture();
  strike.effectiveHour = 1.50001;
  const runtime = createR1StrikeRuntime();
  const before = state.units['red-1st-armor']!.personnel;
  applyDueR1StrikeLossesUpTo(state, referee, window, rules, runtime, 1.5);
  assert.equal(state.units['red-1st-armor']!.personnel, before - 1);
  runR1StrikePhase(state, referee, window, shares, {}, {runtime});
  assert.equal(state.units['red-1st-armor']!.personnel, before - 1);
});

test('R1 空袭不得使用过期份额，失败不扣账', () => {
  const { state, referee, shares, share } = fixture();
  share.windowEndHour = 1;
  assert.throws(() => runR1StrikePhase(state, referee, window, shares), {code: 'OUTSIDE_TIME_WINDOW'});
  assert.equal(share.consumed, false);
});

test('R1 近援份额和交战时段不相交时拒绝支援', () => {
  const { state, referee, shares, share } = fixture();
  share.mission = 'close-support';
  share.windowStartHour = 2;
  for (const unit of Object.values(state.units)) unit.initialCombatPower = 100;
  referee.ground.engagements.push({ id: 'E', theater: 'fulda', attackerUnit: 'blue-11acr',
    defenderUnit: 'red-1st-armor', startHour: 1, endHour: 2, shareIds: ['S'],
    baseLossRate: 0, outcome: 'encounter', dice: [3,4] });
  assert.throws(() => runR1GroundPhase(state, referee, window, shares), {code: 'OUTSIDE_TIME_WINDOW'});
});

function capFixture() {
  const { state, referee } = fixture();
  referee.air.cards = [{ cardId: 'card', side: 'blue', baseId: 'blue-fulda-ab', maxSorties: 40, strengthPercent: 100, baseRate: 0.5 }];
  referee.air.capCommitments = [
    { cardId: 'card', theater: 'fulda', sorties: 3, startHour: 0.25, endHour: 1, shareId: 'cap1' },
    { cardId: 'card', theater: 'northag', sorties: 1, startHour: 1, endHour: 2 },
  ];
  return { state, referee, first: referee.air.capCommitments[0]! };
}

test('R1 制空任务不能在正式决策生效前起飞', () => {
  const { state, referee, first } = capFixture();
  first.startHour = 0;
  const options = { decisionEffectiveHour: 0.25, reconShareIds: [] };
  assert.throws(() => runR1AirPhase(referee, state, window, options), {code: 'OUTSIDE_TIME_WINDOW'});
});

test('R1 单方制空只扣实际 CAP 架次，支援系数不能反向改变制空投入', () => {
  const { state, referee, first } = capFixture();
  first.sorties = 10;
  const result = runR1AirPhase(referee, state, window);
  assert.equal(result.supportCoefficients!.blue.northag, 1.3);
  assert.equal(result.availableSorties.blue, 20);
  assert.equal(result.allocatedEffectiveSorties.blue, 11);
  assert.equal(result.balance.blue, 9);
  for (const share of result.shares) assert.equal(share.consumedPhase, '3A');
  for (const row of result.allocations!) {
    assert.equal(row.executedSorties, row.baseSorties);
    assert.equal(row.status, 'executed');
  }
});

test('R1 不能将侦察份额或同一张制空份额重复列入 CAP 承诺', () => {
  const { state, referee, first } = capFixture();
  assert.throws(() => runR1AirPhase(referee, state, window, { reconShareIds: ['cap1'] }),
    { code: 'DUPLICATE_ALLOCATION' });
  referee.air.capCommitments![1]!.shareId = 'cap2';
  referee.air.shares.push(
    { shareId: 'cap1', mission: 'cap', theater: 'fulda', side: 'blue',
      baseId: 'blue-fulda-ab', cardId: 'card', sorties: 3 },
    { shareId: 'cap2', mission: 'cap', theater: 'northag', side: 'blue',
      baseId: 'blue-fulda-ab', cardId: 'card', sorties: 1 },
  );
  assert.equal(runR1AirPhase(referee, state, window).shares.length, 2);
  referee.air.capCommitments!.push({ ...first });
  assert.throws(() => runR1AirPhase(referee, state, window), { code: 'INVALID_REFEREE_INPUT' });
});

test('R1 已部分出动后中止，实际损失只记一次，释放剩余架次', () => {
  const { state, referee, strike, shares, share } = fixture();
  strike.status = 'aborted';
  strike.flownSorties = 1;
  const runtime = createR1StrikeRuntime();
  const before = state.units['red-1st-armor']!.personnel;
  applyDueR1StrikeLossesUpTo(state, referee, window, rules, runtime, 2);
  runR1StrikePhase(state, referee, window, shares, {}, {runtime});
  assert.equal(state.units['red-1st-armor']!.personnel, before - 1);
  assert.equal(share.executedSorties, 1);
  assert.equal(share.releasedSorties, 3);
});
