import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTempDir } from './helpers.js';
import { createR2CampaignSample, openR2Round, publishR2Recon } from './r2-campaign-helpers.js';
import { openTimelineRuntime } from './timeline-helpers.js';
import { a, b } from './r2-isolated-helpers.js';
import { addReport } from '../src/intelligence/operations.js';
import { isSeatId, type SeatId } from '../src/model/types.js';
import type { OrderAction } from '../src/orders/types.js';
import { syncUnitProjection } from '../src/deployment/projection.js';
import { initializeStore, readCurrentPointer } from '../src/storage/campaign-store.js';
import { writeCombatManifest } from '../src/storage/combat-resources.js';
import { digestOf } from '../src/storage/digest.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';

const p = (lon: number, lat = 0) => ({ lon, lat });
const t = (hour: number, second: number) => hour + second / 3600;
const flankBlue = 'sim-second-blue', flankRed = 'sim-second-red';
const touch = p(10.1, 2 * 180 / (6371 * Math.PI));
const attack = (id: string, targetUnit: string, startHour: number): OrderAction => ({ actionId: id, targetUnit, startHour,
  type: 'attack', parameters: { engagementAuthorization: 'active' } });
const defend = (id: string, targetUnit: string, startHour: number): OrderAction => ({ actionId: id, targetUnit, startHour, type: 'defend' });

function fixture(kind: 'follow-up' | 'withdraw', recognizesTraveler: boolean) {
  const sample = createR2CampaignSample();
  const saveDir = makeTempDir('r2-scheduled-follow-up');
  let opening = structuredClone(sample.openingState);
  delete opening.intelligence;
  const selection = sample.service.getCombatRules(sample.host).selection!;
  const config = r2CampaignRules.parse(selection.rules.r2Campaign);
  config.deploymentSeconds = 0;
  config.engagementSeconds = 120;
  const unit = (id: string) => opening.deployments!.entities.find(row => row.id === id)!;
  unit(b).location = p(10.01);
  for (const [base, id, location] of [[a, flankBlue, p(10.1, kind === 'follow-up' ? 0.006 : 0)],
    [b, flankRed, p(10.1, kind === 'follow-up' ? 0 : 0.006)]] as const) {
    const node = opening.formations.nodes.find(row => row.id === base)!;
    opening.formations.nodes.push({ ...structuredClone(node), id });
    opening.deployments!.entities.push({ ...structuredClone(unit(base)), id, formationNodeId: id, location });
    const seat = opening.commandAssignments[base]!;
    opening.commandAssignments[id] = seat;
    config.openingRoutes![id] = config.openingRoutes![base]!;
  }
  function report(seat: SeatId, id: string, position: ReturnType<typeof p>, radius: number) {
    opening = addReport(opening, { side: seat.startsWith('blue') ? 'blue' : 'red', intelUnitId: `synthetic-${id}`, description: '合成接触依据',
      identification: 'full', observedAtHour: 16, targetUnitIds: [id], linkKind: 'true', estimatedPosition: { ...position, errorRadiusKm: radius },
      recipients: [{ seat, availableAtHour: 16 }] }).state;
  }
  report('blue:fulda', b, p(10.01), 0.1);
  if (kind === 'follow-up') {
    report('red:fulda', flankBlue, unit(flankBlue).location, 0.1);
    if (recognizesTraveler) report('red:fulda', a, p(10.1), 2.1);
  } else {
    report('blue:fulda', flankRed, unit(flankRed).location, 0.1);
    if (recognizesTraveler) report('blue:fulda', b, p(10.1), 2.1);
  }
  const lane = (id: string, from: ReturnType<typeof p>, to: ReturnType<typeof p>, durationSeconds: number, side: 'blue' | 'red' = 'blue') =>
    ({ id, from, to, durationSeconds, passable: true, access: config.lanes.find(row => row.access?.side === side)!.access,
      ...(side === 'red' ? { withdrawalFor: side } : {}) });
  config.lanes.push(lane('follow-first', p(10), p(10.05), 480), lane('follow-cross', p(10.05), p(10.15), 900),
    lane('follow-clear', p(10.05), p(10.05, 0.08), 900), lane('touch-apron', p(10.05), p(10.05, 0.08), 120),
    lane('follow-touch', p(10.05, 0.08), touch, 180), lane('withdraw-cross', p(10.01), p(10.16), 2400, 'red'));
  selection.rules.r2Campaign = JSON.parse(JSON.stringify(config));
  opening.combatRules = writeCombatManifest(saveDir, selection);
  opening = syncUnitProjection(opening);
  initializeStore(saveDir, opening);
  const env = openTimelineRuntime({ saveDir, openingState: opening, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  const { service, host } = env;
  const reviewer = env.principals.gm2!;
  function review(actor: typeof host, action: string, params: Record<string, unknown> = {}) {
    const view = service.reviewGet(actor);
    return service.reviewAct(actor, { action, openingHour: view.openingHour, expectedVersion: view.version,
      operationId: `review-${view.openingHour}-${view.version}-${action}`, ...params });
  }
  function orders(hour: number, blue: OrderAction[], red: OrderAction[], withReview = true) {
    openR2Round(service, host, hour);
    if (withReview) review(host, 'start', { judgeId: host.participantId, reviewerId: reviewer.participantId });
    const seats = Object.keys(env.principals).filter(isSeatId);
    for (const seat of seats) record('recon', seat);
    publishR2Recon(service, host, hour);
    for (const seat of seats) record('orders', seat, seat === 'blue:fulda' ? blue : seat === 'red:fulda' ? red : []);
    service.freezeOrders(host, { operationId: `freeze-${hour}` });
    if (withReview) review(reviewer, 'seal', { prediction: '核对合成时窗', checks: service.reviewGet(reviewer).orders.map(row => ({ id: row.id, note: '核对实际执行' })) });
    function record(stage: 'recon' | 'orders', seat: SeatId, actions: OrderAction[] = []) {
      const actor = env.principals[seat]!;
      const row = service.actionRecord(actor, { operationId: `record-${hour}-${seat}-${stage}`, seat, stage, candidate: stage === 'recon' ? { kind: 'none' } :
        actions.length ? { kind: 'command', units: actions.map(action => action.targetUnit!), actions } : { kind: 'hold', units: [] } });
      service.actionConfirm(actor, { operationId: `confirm-${hour}-${seat}-${stage}`, intakeId: row.intakeId, expectedVersion: row.version });
    }
  }
  const input = (turn: number) => ({ ...sample.referee(turn), rules: selection.rules, rulesDigest: digestOf(selection.rules) });
  const approve = () => { review(reviewer, 'review', { issues: [] }); review(host, 'approve'); };
  return { ...env, service, review, approve, orders, input, restart: env.getService };
}

function assertConflict(trial: ReturnType<ReturnType<typeof fixture>['service']['runTrial']>, lane: string, earliest: number, latest: number, mode: string) {
  assert.equal(trial.status, 'needs_ruling', JSON.stringify({ status: trial.status, missing: 'missing' in trial && trial.missing }));
  assert.ok('missing' in trial && Array.isArray(trial.missing));
  assert.ok(trial.missing.includes('R2_FOLLOW_UP_CONTACT_CONFLICT'));
  assert.ok(trial.missing.includes(`锁定路段 ${JSON.stringify(lane)}`));
  assert.ok(trial.missing.includes(`行动 ${mode}`));
  const clock = trial.missing.find(value => /^游戏秒 \d+$/.test(String(value)));
  assert.ok(clock);
  const second = Number(String(clock).split(' ')[1]);
  assert.ok(second >= earliest && second <= latest, String(second));
}

test('正式合成局：GM 战后长路线穿过并行战场先待裁，改走合法无冲突路线才可签署', () => {
  const env = fixture('follow-up', true), { service, host } = env;
  env.orders(16, [attack('main-attack', a, 16), defend('flank-guard', flankBlue, 16)],
    [defend('main-guard', b, 16), attack('flank-attack', flankRed, t(16, 1740))]);
  const first = service.runTrial(host, { operationId: 'initial-follow-up', refereeInput: env.input(16) });
  assert.equal(first.status, 'completed');
  const original = service.store.readTrial(16, first.trialId)!.result.r2!.engagements;
  assert.deepEqual(original.map(row => row.effects.motion.a.deploymentId), [a, flankRed]);
  const [main, other] = original;
  env.approve();
  env.review(host, 'revise', { scope: 'local', eventIds: [main!.contest], reason: '核对合成战后路线' });
  const revise = (lane: string, destination: ReturnType<typeof p>, lanes = ['follow-first', lane]) => service.runTrial(host, { operationId: `try-${lane}`, refereeInput: {
    ...env.input(16), r2Adjudications: [{ eventId: main!.contest, operationId: `ruling-${lane}`, basis: '合成战后路线',
      decision: { mode: 'outcome', outcome: 'a-limited' }, motion: [{ deploymentId: a, mode: 'advance', laneIds: lanes, position: destination }] }],
  } });
  const bad = revise('follow-cross', p(10.15));
  assertConflict(bad, 'follow-cross', other!.contact.fromSecond, other!.contact.toSecond, 'advance');
  assert.throws(() => service.signTrial(host, { operationId: 'blocked-route-sign' }));
  assert.throws(() => service.publishRound(host, { operationId: 'blocked-route-publish' }));
  assert.equal(readCurrentPointer(env.saveDir).hour, 16);
  const endpoint = revise('follow-touch', touch, ['follow-first', 'touch-apron', 'follow-touch']);
  assertConflict(endpoint, 'follow-touch', 16 * 3600 + 1799, 16 * 3600 + 1800, 'advance');
  const clear = revise('follow-clear', p(10.05, 0.08));
  assert.equal(clear.status, 'completed', JSON.stringify({ status: clear.status, missing: 'missing' in clear && clear.missing }));
  const result = service.store.readTrial(16, clear.trialId)!.result;
  const path = result.r2!.movement.filter(row => row.deploymentId === a);
  assert.equal(path[0]?.fromSecond, main!.contact.toSecond);
  assert.deepEqual([...new Set(path.map(row => row.laneId))], ['follow-first', 'follow-clear']);
  assert.equal(path.reduce((sum, row) => sum + row.toSecond - row.fromSecond, 0), 1380);
  assert.ok(path.some(row => row.toSecond === other!.contact.toSecond)); // 与并行战斗同一调度边界
  assert.deepEqual(result.candidateState.units[a]?.location, p(10.05, 0.08));
  env.approve();
  service.signTrial(host, { operationId: 'clear-route-sign' });
  assert.equal(service.publishRound(host, { operationId: 'clear-route-publish' }).closingHour, 20);
});

test('正式合成局：跨轮撤退从实到位置续算；有接敌依据停审，无依据不免费截断', () => {
  for (const recognizes of [true, false]) {
    const env = fixture('withdraw', recognizes), { service, host } = env;
    const start = t(20, -180);
    env.orders(16, [attack('withdraw-main-attack', a, start)], [defend('withdraw-main-guard', b, start)]);
    const initial = service.runTrial(host, { operationId: 'withdraw-opening', refereeInput: env.input(16) });
    assert.equal(initial.status, 'completed');
    const first = service.store.readTrial(16, initial.trialId)!.result.r2!.engagements[0]!;
    env.approve();
    env.review(host, 'revise', { scope: 'local', eventIds: [first.contest], reason: '核对合成跨轮撤退' });
    const revise = service.runTrial(host, { operationId: 'set-decisive', refereeInput: { ...env.input(16), r2Adjudications: [{ eventId: first.contest,
      operationId: 'set-decisive-outcome', basis: '合成跨轮撤退起点', decision: { mode: 'outcome', outcome: 'a-decisive' } }] } });
    assert.equal(revise.status, 'completed');
    env.approve();
    service.signTrial(host, { operationId: 'first-withdraw-sign' });
    service.publishRound(host, { operationId: 'first-withdraw-publish' });
    const at20 = env.state();
    assert.equal(at20.r2PendingWithdrawals?.[0]?.elapsed, 60);
    const startPosition = at20.units[b]!.location;
    env.orders(20, [attack('intercept-active', flankBlue, t(20, 1050))], [defend('parallel-defend', flankRed, 20)], false);
    const after = service.runTrial(host, { operationId: 'try-resume-withdraw', refereeInput: env.input(20) });
    if (recognizes) {
      assertConflict(after, 'withdraw-cross', 20 * 3600 + 1050, 20 * 3600 + 1170, 'withdraw');
      assert.throws(() => service.signTrial(host, { operationId: 'danger-withdraw-sign' }));
      assert.throws(() => service.publishRound(host, { operationId: 'danger-withdraw-publish' }));
      assert.equal(readCurrentPointer(env.saveDir).hour, 20);
      assert.deepEqual(env.state().units[b]?.location, startPosition);
    } else {
      assert.equal(after.status, 'completed', JSON.stringify({ status: after.status, missing: 'missing' in after && after.missing }));
      const result = service.store.readTrial(20, after.trialId)!.result;
      const path = result.r2!.movement.filter(row => row.deploymentId === b);
      assert.deepEqual(path[0]?.from, startPosition);
      assert.equal(path[0]?.fromSecond, 20 * 3600);
      assert.equal(path.reduce((sum, row) => sum + row.toSecond - row.fromSecond, 0), 2340);
      assert.equal(result.r2!.engagements.length, 1);
      assert.equal(result.r2!.engagements[0]?.effects.motion.b.deploymentId, flankRed);
      assert.deepEqual(result.candidateState.units[b]?.location, p(10.16));
      assert.equal(result.candidateState.r2PendingWithdrawals, undefined);
      const restarted = env.restart();
      restarted.signTrial(host, { operationId: 'continued-withdraw-sign' });
      assert.equal(restarted.publishRound(host, { operationId: 'continued-withdraw-publish' }).closingHour, 24);
    }
  }
});
