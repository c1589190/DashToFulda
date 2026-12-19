import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScenario } from '../src/scenario/loader.js';
import { enterReinforcements, reinforcementOverview } from '../src/simulation/reinforcement-entry.js';
import { projectPublicState } from '../src/review/timeline.js';
import { mobilizationReferee, runMobilizationTrial } from './mobilization-helpers.js';
import { initializeStore, loadPublishedCampaign } from '../src/storage/campaign-store.js';
import { makeTempDir } from './helpers.js';
import { signTrial } from '../src/simulation/signing.js';
import { commitTrial } from '../src/storage/commit.js';

test('正式开局首轮试算、签署、提交、读取，后续每四小时检查所有增援', () => {
  const {openingState: state} = loadScenario();
  const plan = reinforcementOverview(state);
  assert.equal(plan.length,23);
  assert.equal(plan.filter(x => x.arrived).length,0);
  const refereeInput = mobilizationReferee(state);
  const {result,frozenOrders} = runMobilizationTrial(state,refereeInput);
  assert.equal(reinforcementOverview(state).filter(x=>x.arrived).length,0);
  const saveDir = makeTempDir('entry');
  initializeStore(saveDir,state);
  const signature = signTrial(result,{id:'gm-entry',role:'gm'});
  commitTrial({saveDir,signature,result,frozenOrders,refereeInput});
  const saved = loadPublishedCampaign(saveDir,{log:false}).state;
  assert.equal(saved.hour,4);
  assert.equal(reinforcementOverview(saved).filter(x=>x.arrived).length,2);
  assert.equal(saved.commandAssignments['NATO-USUKAIR'],'blue:hq');
  for(let hour=4;hour<=312;hour+=4) {
    saved.hour = hour;
    enterReinforcements(saved,hour);
    const rows = reinforcementOverview(saved);
    assert.equal(rows.length,23);
    for(const row of rows) {
      assert.equal(row.remaining,Math.max(0,row.hour-hour));
      assert.equal(row.arrived,row.hour<=hour,row.unitId);
      if(!row.arrived) { assert.equal(saved.units[row.unitId],undefined); continue; }
      const u = saved.units[row.unitId]!;
      assert.equal(u.side,row.side);
      assert.equal(saved.commandAssignments[row.unitId],`${row.side}:hq`);
      assert.equal(u.location.lon,saved.reinforcementPlan![row.unitId]!.lon);
      assert.ok(Object.keys(u.equipment).length,row.unitId);
    }
  }
  assert.equal(saved.units['NATO-4ID']!.equipment['m60-tank'],260);
  assert.equal(saved.units['WP-AIR-PVO']!.equipment['su-15'],42);
  assert.equal(projectPublicState(saved).units.length,117);
  saved.commandAssignments['NATO-US1CD']='blue:fulda';
  assert.deepEqual(enterReinforcements(saved,316),[]);
  assert.equal(reinforcementOverview(saved).find(x=>x.unitId==='NATO-US1CD')!.seat,'blue:fulda');
});
