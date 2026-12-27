import assert from 'node:assert/strict';
import test from 'node:test';
import {effectiveSeat} from '../src/formations/assignment.js';
import {deployFormationNode} from '../src/deployment/state-ops.js';
import {reassessLane} from '../src/simulation/r2-isolated-routes.js';
import {r2CampaignRules} from '../src/simulation/r2-campaign-rules.js';
import {initializeStore} from '../src/storage/campaign-store.js';
import {writeCombatManifest} from '../src/storage/combat-resources.js';
import {makeTempDir} from './helpers.js';
import {a} from './r2-isolated-helpers.js';
import {createR2CampaignSample,openR2Round,publishR2Recon,submitR2Order} from './r2-campaign-helpers.js';
import {SHARED_TOOL_DEFINITIONS} from '../src/runtime/shared-tools.js';
import {openTimelineRuntime} from './timeline-helpers.js';

test('大批分遣：跨百项分页清点部署和受令编制，发布后旧基线失效',()=>{
  const sample=createR2CampaignSample({groundFronts:{radius:5,durationBands:[[0,0],[14400,1]]}});
  let state=structuredClone(sample.openingState);
  const node=state.formations.nodes.find(n=>n.id===a)!;
  const {location}=state.deployments!.entities.find(e=>e.id===a)!;
  for(let i=0;i<102;i++){
    const id=`wing-${i}`;
    state.formations.nodes.push({...structuredClone(node),id,parent_id:a});
    state=deployFormationNode(state,{nodeId:id,location,side:'blue',carryingCapacity:{mode:'simplified',reserve:0.125}});
  }
  const saveDir=makeTempDir('detachment-pages');
  state.combatRules=writeCombatManifest(saveDir,sample.service.getCombatRules(sample.host).selection!);
  initializeStore(saveDir,state);
  const {service,host,principals}=openTimelineRuntime({saveDir,openingState:state,rounds:[],frozenOrdersDigests:[],historyDigests:[]});
  const seat='blue:fulda',dm=principals[seat]!;
  openR2Round(service,host,state.hour);
  const page=SHARED_TOOL_DEFINITIONS.find(t=>t.name==='seat_deployment_page')!;
  const read=(offset=0,baseline?:string)=>page.execute(service,dm,{seat,limit:100,offset,baseline}) as {
    baseline:string;nextOffset?:number;items:{deploymentId:string;formationNodeId:string}[]};
  const check=()=>{
    const first=read();assert.equal(first.nextOffset,100);
    const rows=[...first.items,...read(100,first.baseline).items];
    assert.deepEqual(rows.map(r=>[r.deploymentId,r.formationNodeId]).sort(),state.deployments!.entities.filter(e=>effectiveSeat(state.formations,state.commandAssignments,e.formationNodeId)===seat).map(e=>[e.id,e.formationNodeId]).sort());
    return first.baseline;
  };
  const before=check();
  for(const role of sample.seatIds)submitR2Order(service,principals[role]!,role,state.hour,'recon');
  publishR2Recon(service,host,state.hour);
  assert.throws(()=>read(100,before));check();
});

test('独立分遣队续轮：侦察按部署，路线和原令按编制，单席与联合预演定位同一分遣队',async()=>{
  const {seatContext}=await import(new URL('../../scripts/fulda-brief.mjs',import.meta.url).href);
  const sample=createR2CampaignSample({groundFronts:{radius:5,durationBands:[[0,0],[14400,1]]}});
  const original=structuredClone(sample.openingState);
  const node=structuredClone(original.formations.nodes.find(n=>n.id===a)!);
  const id='wing';original.formations.nodes.push({...node,id,parent_id:a});
  const parent=original.deployments!.entities.find(e=>e.id===a)!;
  const openingState=deployFormationNode(original,{nodeId:id,location:parent.location,side:'blue',carryingCapacity:{mode:'simplified',reserve:20}});
  const unit=openingState.deployments!.entities.find(e=>e.formationNodeId===id)!;
  assert.notEqual(unit.id,id);
  const saveDir=makeTempDir('detachment-orders');
  const selection=sample.service.getCombatRules(sample.host).selection!;
  const lanes=r2CampaignRules.parse(selection.rules.r2Campaign).lanes;
  for(const deploymentId of [parent.id,unit.id]) reassessLane(openingState,lanes,deploymentId,'blue-route-1',false);
  openingState.combatRules=writeCombatManifest(saveDir,selection);
  initializeStore(saveDir,openingState);
  const {service,host,principals}=openTimelineRuntime({saveDir,openingState,rounds:[],frozenOrdersDigests:[],historyDigests:[]});
  const hour=openingState.hour, seat='blue:fulda', dm=principals[seat]!;
  openR2Round(service,host,hour);
  const page=SHARED_TOOL_DEFINITIONS.find(t=>t.name==='seat_deployment_page')!;
  const read=(offset=0,baseline?:string)=>page.execute(service,dm,{seat,limit:1,offset,baseline}) as {
    baseline:string;nextOffset?:number;items:{deploymentId:string;formationNodeId:string}[]};
  const first=read(),entries=[...first.items];
  let next=first.nextOffset;
  while(next!==undefined){const part=read(next,first.baseline);entries.push(...part.items);next=part.nextOffset}
  assert.ok(entries.some(e=>e.deploymentId===unit.id && e.formationNodeId===id));
  const observers=seatContext(service,dm,'recon',hour).authorizedUnitIds;
  assert.ok(observers.includes(unit.id) && !observers.includes(id));
  for(const role of sample.seatIds) submitR2Order(service,principals[role]!,role,hour,'recon');
  publishR2Recon(service,host,hour);
  assert.throws(()=>read(1,first.baseline));
  assert.deepEqual(entries.map(e=>e.deploymentId).sort(),[...observers].sort());
  const orders=seatContext(service,dm,'orders',hour);
  assert.ok(orders.authorizedUnitIds.includes(id) && !orders.authorizedUnitIds.includes(unit.id));
  assert.ok(orders.movementOptions.some((r:{unitId:string})=>r.unitId===id));
  const enemy=seatContext(service,principals['red:fulda']!,'orders',hour);
  assert.ok(!enemy.authorizedUnitIds.includes(id) && !enemy.movementOptions.some((r:{unitId:string})=>r.unitId===id));
  const action={actionId:'wing-move',type:'move',targetUnit:id,parameters:{routeLaneIds:['blue-route-1'],engagementAuthorization:'avoid'}};
  const {intentId,contentDigest}=await service.submitCommandIntent(dm,{operationId:'detached',seat,stage:'orders',
    candidate:{kind:'command',units:[id],actions:[action]}});
  const preview=service.previewCommand(dm,{intentId,openingHour:hour});
  assert.deepEqual(preview.errors,[]);
  assert.deepEqual(preview.unitPositions.map(p=>p.unitId),[unit.id]);
  service.confirmCommandIntent(dm,{operationId:'confirm',intentId,intentVersion:1,expectedVersion:1,contentDigest});
  const joint=service.previewCommandGroup(host,{openingHour:hour,stage:'orders',scope:'campaign'});
  assert.deepEqual(joint.errors,[]);assert.deepEqual(joint.unitPositions.map(p=>p.unitId),[unit.id]);
  for(const role of sample.seatIds) if(role!==seat) submitR2Order(service,principals[role]!,role,hour,'orders');
  service.freezeOrders(host,{operationId:'freeze'});
  assert.deepEqual(service.store.readRound(hour)!.frozenOrders!.decisions[seat]!.units,[id]);
  const result=service.runTrial(host,{operationId:'test',refereeInput:sample.referee(hour)});
  assert.equal(result.status,'completed',JSON.stringify(result));
  const trial=service.store.readTrial(hour,result.trialId!)!.result;
  assert.equal(trial.r2!.movement[0]!.deploymentId,unit.id);
  assert.deepEqual(trial.candidateState.units[a]!.location,parent.location);
});
