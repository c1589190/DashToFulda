import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScenario } from './fixture-scenario.js';
import { freezeOrders, validateSingleOrder } from '../src/orders/freeze.js';
import type { OrderCandidate } from '../src/orders/types.js';
import { activeSeats } from '../src/model/types.js';
import { mobilizationReferee } from './mobilization-helpers.js';
import { runTrial } from '../src/simulation/trial.js';

test('增援入场后总部调拨，下一轮由受领席发令，位置与上级不变', () => {
  const state = loadScenario().openingState;
  const id = 'blue-3ad';
  const node = state.formations.nodes.find(n => n.id === id)!;
  node.parent_id = 'blue-command';
  state.commandAssignments[id] = 'blue:hq';
  const candidates: OrderCandidate[] = activeSeats(state.formations).map(seat => ({
    id: `order-${seat}`, seat, campaignId: state.campaignId, turn: state.hour, units: [],
    preparedBy: { id: `dm-${seat}`, role: 'dm', seat },
    ...(seat === 'blue:hq' ? { kind: 'transfer', transfer: {nodeId: id, toSeat: 'blue:northag'} } : {kind: 'hold'}),
  }));
  const hq = candidates.find(d => d.seat === 'blue:hq')!;
  const denied = (edits: Partial<OrderCandidate>) => assert.throws(
    () => validateSingleOrder({...hq, ...edits}, state), { code: 'TRANSFER_FORBIDDEN' });
  denied({ kind: 'hold' });
  denied({ transfer: {nodeId: 'red-1st-armor', toSeat: 'blue:fulda'} });
  denied({ transfer: {nodeId: id, toSeat: 'red:fulda'} });
  denied({ seat: 'blue:northag' });
  node.metadata = {offMap: {status: 'off_map'}};
  denied({});
  delete node.metadata.offMap;
  const frozen = freezeOrders({campaignId: state.campaignId, turn: state.hour, candidates,
    confirmations: candidates.map(c => ({candidateId: c.id, confirmedBy: c.preparedBy, decision:'confirm'})),
    tree: state.formations, assignments: state.commandAssignments});
  const next = runTrial(state, frozen, mobilizationReferee(state)).candidateState;
  assert.equal(state.commandAssignments[id], 'blue:hq');
  assert.equal(next.commandAssignments[id], 'blue:northag');
  assert.equal(next.formations.nodes.find(n => n.id === id)?.parent_id, 'blue-command');
  assert.deepEqual(next.units[id]?.location, state.units[id]?.location);
  const order = candidates.find(c => c.seat === 'blue:northag')!;
  validateSingleOrder({...order, kind:'command', units:[id], turn:next.hour}, next);
});
