import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOperationalConsistency } from '../src/deployment/consistency.js';
import { syncUnitProjection } from '../src/deployment/projection.js';
import { withFormationIndex } from '../src/formations/validate.js';
import { r2CampaignRules } from '../src/simulation/r2-campaign-rules.js';
import { assignGroundGroups } from '../src/simulation/r2-ground-allocation.js';
import { reassessLane } from '../src/simulation/r2-isolated-routes.js';
import { createR2CampaignSample } from './r2-campaign-helpers.js';
import { a } from './r2-isolated-helpers.js';

function stopped(arrived:boolean) {
  const env=createR2CampaignSample({groundFronts:{radius:5,durationBands:[[0,0],[14400,1]]}});
  const config=r2CampaignRules.parse(env.service.getCombatRules(env.host).selection!.rules.r2Campaign);
  const opening=structuredClone(env.openingState);
  const root=opening.formations.nodes.find(n=>n.id===a)!;
  root.direct.personnel.value=40;
  for(const [id,parent,value] of [['wing',a,30],['section','wing',30]] as const) {
    const node=structuredClone(root);
    node.direct.personnel.value=value;
    opening.formations.nodes.push({...node,id,parent_id:parent});
  }
  const lane=config.lanes.find(l=>l.id==='blue-route-1')!;
  const graph={revision:'on-road',coverage:{supply:true,withdrawal:true},lanes:[],nodes:[
    {id:'road',depotCapacity:1,withdrawalExit:true},{id:'town',depotCapacity:2,withdrawalExit:true}]};
  lane.access={graph,side:'blue',transit:'road',arrival:'town',normalCapacity:2};
  config.lanes.push({...structuredClone(lane),id:'parallel',from:arrived ? {lon:10.08,lat:0} : lane.to,
    to:arrived ? lane.to : lane.from});
  const parent=opening.deployments!.entities.find(d=>d.id===a)!;
  parent.location=arrived ? lane.to : {lon:10.03,lat:0};
  reassessLane(opening,config.lanes,a,lane.id,arrived);
  const at=opening.hour*3600;
  const split=assignGroundGroups(syncUnitProjection(opening),a,[{id:'south',length:1}],0.6,at,config,undefined,[],{id:lane.id,arrived});
  const id=split.groups[0]!.deploymentIds[0]!;
  const state=structuredClone(split.state);
  state.hour+=4;
  for(const d of state.deployments!.entities) d.readiness!.settledSecond=at+14400;
  const wing=state.deployments!.entities.find(d=>d.id===id)!;
  const again=()=>assignGroundGroups(state,id,[{id:'north',length:1}],0.5,at+14400,config);
  return {again,config,state,wing,at};
}

for(const arrived of [false,true]) test(`续轮原地再分遣：${arrived?'抵达节点':'双向路段中途'}按唯一锁定依据重核，母子分摊流量`,()=>{
  const {again,state,wing,config,at}=stopped(arrived);
  assert.equal(config.openingRoutes![wing.id],undefined);
  const split=withFormationIndex(state.formations,again);
  const child=split.groups[0]!.deploymentIds[0]!;
  assert.equal(split.state.units[child]!.formationNodeId,'section');
  assert.equal(state.units[wing.id]!.personnel,60);
  assert.equal(wing.readiness!.route!.evaluatedSecond,at);
  for(const id of [wing.id,child]) {
    const unit=split.state.deployments!.entities.find(e=>e.id===id)!;
    assert.equal(split.state.units[id]!.personnel,30);
    assert.equal(unit.readiness!.flowShares!.reserve,0.3);
    assert.equal(unit.readiness!.route!.evaluatedSecond,at+14400);
    assert.equal(unit.readiness!.route!.supply,arrived?'normal':'limited');
  }
  assert.ok(checkOperationalConsistency(split.state).ok);
  config.lanes.reverse();
  assert.deepEqual(again(),split);
});

test('原地再分遣：无通路、错方、异图、节点歧义或与上次评估不符均拒绝，不能借用母体通路',()=>{
  const {again,config,wing}=stopped(false);
  const lanes=structuredClone(config.lanes);
  for(const mode of ['no-lane','wrong-side','wrong-revision','different-node','capacity','off-road']) {
    config.lanes=structuredClone(lanes);
    for(const lane of config.lanes) {
      if(mode==='no-lane') lane.passable=false;
      if(mode==='wrong-side') lane.access!.side='red';
      if(mode==='wrong-revision') (lane.access!.graph as {revision:string}).revision='old';
      if(mode==='different-node' && lane.id==='parallel') lane.access!.transit='town';
      if(mode==='capacity') lane.access!.normalCapacity=1;
    }
    if(mode==='off-road') wing.location.lat=0.01;
    assert.throws(again,/GROUND_ROUTE_REASSESSMENT_REQUIRED/,mode);
  }
});
