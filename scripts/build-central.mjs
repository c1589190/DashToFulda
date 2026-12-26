// 生成独立配置；正式剧本是只读的编制来源，规则与路网是测试估值。
import {readFileSync,writeFileSync} from 'node:fs';
import {loadScenario} from '../dist/src/scenario/loader.js';
import {selectSector} from '../dist/src/scenario/sector.js';
import {haversineKm} from '../dist/src/intelligence/contact.js';
import {defineFormationCombat} from '../dist/src/formations/combat-definition.js';
import {formationCombatView} from '../dist/src/deployment/combat-power.js';
import {withFormationIndex} from '../dist/src/formations/validate.js';
const read = id=>JSON.parse(readFileSync(`assets/central/${id}.json`,'utf8'));
const sector=read('scenario');
const state=selectSector(loadScenario(),sector).openingState;
const entities=state.deployments.entities;
const basis='中央战区测试估值，按用途分组，非史实标定';
const vector=([antiArmor,infantry,fireSupport,airDefense,breakthrough,defense])=>({antiArmor,infantry,fireSupport,airDefense,breakthrough,defense});
const equipment={schemaVersion:1,basis,templates:{},models:{}};
const personnel={schemaVersion:1,basis,defaultTraining:{level:2,progress:35},templates:{}};
const models=new Set(state.formations.nodes.flatMap(n=>Object.keys(n.direct.equipment??{})));
const types=new Set(state.formations.nodes.map(n=>n.type));
for(const [key,pattern,role,crew,capacity,armor,penetration,stats] of [
  ['tank',/^(t-\d|m60|leopard|pt-76)/,'vehicle',3,0,7,9,[11,4,1,0,12,8]],
  ['ifv',/^(bmp|marder)/,'vehicle',3,7,3,7,[6,5,1,0,6,4]],
  ['apc',/^(btr|m113-apc|mt-lb|brdm|luchs)/,'vehicle',2,8,2,2,[1,3,0,0,4,3]],
  ['at',/^(atgm|9k111|9m14|tow|dragon|milan|mt-12|9p148)/,'weapon-team',2,0,0,9,[8,0,0,0,1,3]],
  ['aa',/^(sa-|zsu|zu-|m163|gepard|i-hawk|nike|redeye|chaparral)/,'weapon-team',3,0,0,0,[0,0,0,8,0,1]],
  ['guns',/^(2s|d-30|bm-21|rm-70|m10[69]|m110|m125|m-46|120|lars|scud|9k52)/,'weapon-team',4,0,0,0,[0,0,12,0,1,2]],
  ['light',/^(ags|m203)/,'weapon-team',1,0,0,0,[0,3,1,0,1,2]],
  ['transport',/truck|tractor|cargo|tanker|utility|fuel|transport|ifa-|uaz-/,'transport',1,6,0,0,[0,0,0,0,0,0]],
  ['aux',/^(mi-|ah-|oh-|uh-|mig-|ch-|legacy-|m113-ambulance|m88|armoured|tracked|mtu|avlb|m577|bts-|biber|p-12|prv-|engineer)/,'support',0,0,0,0,[0,0,0,0,0,0]],
]) {
  equipment.templates[key]={role,vector:vector(stats)};
  for(const id of models) if(pattern.test(id)) {
    equipment.models[id]={template:key,crew,capacity,basis,measure:role==='weapon-team'?'team':role==='vehicle'||role==='transport'?'vehicle':'item',
      ...(role==='vehicle'||role==='transport'?{armor}:{}),...(penetration?{penetration}:{}),priority:role==='transport'?500:10};
    models.delete(id);
  }
}
if(models.size) throw Error(`未归类型号 ${[...models]}`);
for(const type of types) personnel.templates[type]={personnelPerUnit:10,vector:vector(
  ['mechanizedInfantry','airborne','cavalry','recon'].includes(type)?[0,5,0,0,2,4]:[0,1,0,0,0,1])};
const definitions=defineFormationCombat(equipment,personnel);
withFormationIndex(state.formations,()=>{
  for(const entity of entities){
    const view=formationCombatView(state,entity.id,definitions,{scope:'deployed'});
    if(!view.trainedPower || view.gaps.length) throw Error(JSON.stringify(view.gaps.slice(0,2)));
  }
});
const cities=[{id:'Frankfurt',owner:'blue',point:{lon:8.6821,lat:50.1109}},{id:'Leipzig',owner:'red',point:{lon:12.3731,lat:51.3397}}];
const hubs=[...cities.map(c=>c.point),{lon:9.19,lat:50.32},{lon:9.67,lat:50.55},{lon:10.23,lat:50.56},
  {lon:10.92,lat:50.91},{lon:11.59,lat:51.0},{lon:9.48,lat:51.25},{lon:10.32,lat:51.0},{lon:11.03,lat:50.52}];
const graph={revision:'central-1',coverage:{supply:true,withdrawal:true},lanes:[],nodes:[{id:'supply',depotCapacity:100,withdrawalExit:true}]};
const access={nodeId:'supply',normalCapacity:100,graph};
const lanes=[];
for(const side of ['blue','red']){
  const link=(from,to,withdrawal=false)=>lanes.push({id:`${side}-${lanes.length}`,from,to,passable:true,
    durationSeconds:Math.max(60,Math.ceil(haversineKm(from,to)/30*3600)),...(withdrawal?{withdrawalFor:side}:{}),
    access:{side,transit:'supply',arrival:'supply',normalCapacity:100,graph}});
  const points=[...hubs,...entities.map(e=>e.location)];
  for(const from of points){
    const near=hubs.filter(p=>p!==from).sort((a,b)=>haversineKm(a,from)-haversineKm(b,from));
    for(const to of near.slice(0,3)){link(from,to);if(!hubs.includes(from))link(to,from);}
    const home=cities.find(c=>c.owner===side).point;
    link(from,near.slice(0,3).sort((a,b)=>haversineKm(a,home)-haversineKm(b,home))[0],true);
  }
}
const rules={readiness:read('readiness-r2').rules.readiness,tactics:read('tactics-r2'),dynamicGround:read('dynamic-r2'),
  r2Campaign:{schemaVersion:1,enabled:true,scene:'plain',deploymentSeconds:300,distanceModel:'range-v1',engagementSeconds:900,pointsPerEffectiveSortie:1,lanes,
    openingRoutes:Object.fromEntries(entities.map(d=>[d.id,access])),objectives:cities.map(({id,point})=>({id,point})),
    cityControl:{radiusKm:5,cities,eligible:entities.filter(d=>d.kind==='formation'&&!['WP-EGAF','NATO-SAM'].includes(d.id)).map(d=>d.id)}}};
const components=Object.entries({equipment,personnel}).map(([kind,value])=>({kind,value,version:sector.version,visibility:'scenario'}));
const saveDir='.runtime/central/game';
const config={assetsDir:'assets',saveDir,logDir:'.runtime/central/logs',sector,play:{host:'127.0.0.1',port:4183},preview:{saveDir:'.runtime/central/preview',port:4184},
  viewer:{host:'127.0.0.1',port:4185,saveDir},mcp:{host:'127.0.0.1',port:8775},groundPowerBonusPct:{blue:0,red:0},
  combatRules:{schemaVersion:1,version:'R2',synthetic:false,rules,components}};
const continuation=process.argv.includes('--ground-fronts-v3');
const midline=continuation || process.argv.includes('--ground-fronts-v2');
const fronts=midline || process.argv.includes('--ground-fronts');
const name=continuation?'central-fronts-v3':midline?'central-fronts-v2':fronts?'central-fronts':'central';
if(fronts){
  const table=JSON.parse(readFileSync('assets/scenario/combat-radii.json','utf8'));
  const radii={};
  for(const node of state.formations.nodes){
    const own=node.combatRadiusKm ?? state.units[node.id]?.combatRadiusKm;
    const value=own ?? table[node.id]?.combatRadiusKm;
    if(value==null)continue; // 清单外节点统一使用估值下限，含后续分遣。
    if(!Number.isFinite(value)||value<0)throw Error('INVALID_GROUND_RADIUS');
    radii[node.id]={km:value,source:own!=null?'formation':'scenario'};
  }
  for(const e of entities)radii[e.formationNodeId]??={km:5,source:'estimate'};
  delete rules.r2Campaign.distanceModel;
  // 试推用累计有效交火秒数与系数；数据点不触发调度。
  const durationBands=[[0,0],[900,0.3],[1800,0.5],[3600,0.8],[7200,1.2],[14400,1.8]];
  rules.r2Campaign.groundFronts={...(continuation ? {version:'ground-fronts-v3',meleeLossMultiplier:3,durationBands} :
    midline ? {version:'ground-fronts-v2',meleeLossMultiplier:3} : {version:'ground-fronts-v1'}),
    latitude:50.75,minimumKm:5,discoveryKm:20,maxLengthKm:2*Math.PI*30,pointWeightKm:0.1,radii};
  const root=`.runtime/${name}`;
  config.saveDir=config.viewer.saveDir=`${root}/game`;
  config.logDir=`${root}/logs`; config.preview.saveDir=`${root}/preview`;
  config.play.port=continuation?4223:midline?4203:4193;config.preview.port=config.play.port+1;
  config.viewer.port=config.play.port+2;config.mcp.port=continuation?8815:midline?8795:8785;
}
if ((!fronts || continuation) && !process.argv.includes('--legacy-withdrawal')) {
  const {centralRetreat}=await import('./central-retreat.mjs');
  rules.r2Campaign.retreat=await centralRetreat(lanes,hubs);
}
if(process.argv.includes('--stdout')) process.stdout.write(JSON.stringify(config));
else {
writeFileSync(`config/${name}.json`,JSON.stringify(config,null,1)+'\n');
console.log('部署',entities.length,'编制',state.formations.nodes.length,'型号',Object.keys(equipment.models).length,'路段',lanes.length);
}
