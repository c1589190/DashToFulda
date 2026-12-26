import { pendingOrActivePowerRuling } from '../deployment/combat-power-ruling.js';
import { reassessLane } from './r2-isolated-routes.js';
import { deployFormationNode } from '../deployment/state-ops.js';
import { deploymentStrength } from '../deployment/strength.js';
import type { CampaignState } from '../model/campaign.js';
import { MATERIALS, ReadinessError, type CarryingCapacity, type Material } from '../readiness/model.js';
import { supplyAccounts } from '../readiness/supply.js';
import { assessReadinessRoutes } from '../readiness/routes.js';
import { setReadinessRoute } from '../readiness/access.js';
import { digestOf } from '../storage/digest.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';
import type { EquipmentCatalog } from '../formations/equipment.js';

export interface GroundTarget { id:string; length:number; weight?:number }
export function groundQuotas(people:number, commit:number, targets:GroundTarget[], pointWeight=0.1) {
  if (!Number.isSafeInteger(people) || people<0 || !Number.isFinite(commit) || commit<0 || commit>1 ||
      !Number.isFinite(pointWeight) || pointWeight<=0 || new Set(targets.map(t=>t.id)).size!==targets.length) throw Error('INVALID_GROUND_QUOTA');
  const rows = [...targets].sort((a,b)=>a.id.localeCompare(b.id)).map(t=>{
    const weight=t.weight ?? 1;
    if (![weight,t.length].every(n=>Number.isFinite(n)&&n>=0)) throw Error('INVALID_GROUND_WEIGHT');
    return {id:t.id,weight:(t.length || pointWeight)*weight};
  });
  const budget=Math.floor(people*commit+1e-9), sum=rows.reduce((a,t)=>a+t.weight,0);
  const quotas=rows.map(t=>{
    const exact=sum ? budget*t.weight/sum : 0;
    return {id:t.id, quota:Math.floor(exact), remainder:exact-Math.floor(exact)};
  });
  const left=budget-quotas.reduce((a,t)=>a+t.quota,0);
  if(sum) for(const row of [...quotas].sort((a,b)=>b.remainder-a.remainder || a.id.localeCompare(b.id)).slice(0,left)) row.quota++;
  return quotas.map(({id,quota})=>({id,quota}));
}

function missing(code:string):never { throw new ReadinessError('NEEDS_RULING',code); }
export interface GroundGroup {
  id:string; face:string; source:string; node:string; quota:number; people:number; deploymentIds:string[];
  reason?:string;
}
/** 调用方传入试算副本。分遣先选互斥子树，再按拆前口径逐一过账。 */
export function assignGroundGroups(input:CampaignState, source:string, targets:GroundTarget[], commit:number,
  second:number, config:R2CampaignRules, catalog?:EquipmentCatalog, priority:readonly string[]=[], lane?:{id:string;arrived:boolean}) {
  let state=input;
  const entity=state.deployments!.entities.find(e=>e.id===source)!;
  const root=entity.formationNodeId;
  const balance=deploymentStrength(state,source,{catalog});
  const total=balance.personnel.total;
  if(total===null || !balance.personnel.complete || !entity.readiness) return missing('GROUND_STRENGTH_UNKNOWN');
  const groups:GroundGroup[]=groundQuotas(total,commit,targets,config.groundFronts?.pointWeightKm).map(({id,quota})=>({
    id:digestOf([source,id,second]),face:id,source,node:root,quota,people:0,deploymentIds:[],
  }));
  const positive=groups.filter(g=>g.quota>0);
  if (!positive.length) return {state,groups,reserve:total};
  if((positive.length===1 && positive[0]!.quota===total) || balance.includedNodeIds.length===1) {
    const chosen=[...positive].sort((a,b)=>b.quota-a.quota || a.face.localeCompare(b.face))[0]!;
    chosen.deploymentIds.push(source); chosen.people=positive.reduce((n,g)=>n+g.quota,0);
    for(const group of positive) if(group.people!==group.quota) group.reason='INDIVISIBLE_SOURCE';
    return {state,groups,reserve:total-chosen.people};
  }
  if(pendingOrActivePowerRuling(state,source,second/3600)) return missing('GROUND_POWER_RULING_REQUIRES_ALLOCATION');
  if(balance.unallocatedLoss.personnel || Object.values(balance.unallocatedLoss.equipment).some(Boolean)) return missing('UNRESOLVED_AGGREGATE_LOSS');
  const included=new Set(balance.includedNodeIds);
  const children=new Map<string,string[]>();
  const nodes=new Map(state.formations.nodes.filter(n=>included.has(n.id)).map(n=>[n.id,n]));
  for(const n of nodes.values()) if(n.parent_id && included.has(n.parent_id)) {
    const list=children.get(n.parent_id)??[]; list.push(n.id); children.set(n.parent_id,list);
  }
  const sizes=new Map<string,number>();
  function count(id:string):number {
    const p=nodes.get(id)!.direct.personnel;
    const size=(p?.value ?? 0)+(children.get(id)??[]).reduce((a,c)=>a+count(c),0);
    sizes.set(id,size); return size;
  }
  if(count(root)!==total) return missing('GROUND_SOURCE_MISMATCH');
  const rank=(id:string)=>{
    const type=nodes.get(id)!.type;
    const index=priority.indexOf(type==='armor'||type==='tank'?'armor':'infantry');
    return index<0 ? Infinity : index;
  };
  const available=new Set(children.get(root));
  const assignments:{nodeId:string;group:GroundGroup}[]=[];
  for(const group of positive) {
    const deferred:string[]=[];
    while(available.size && group.people<group.quota) {
      const remaining=group.quota-group.people;
      const choices=[...available].sort((a,b)=>rank(a)-rank(b) || sizes.get(b)!-sizes.get(a)! || a.localeCompare(b));
      const id=choices.find(k=>sizes.get(k)!<=remaining) ?? choices[0]!;
      available.delete(id);
      const size=sizes.get(id)!;
      if(!size) continue;
      if(size>remaining) {
        const descendants=children.get(id);
        if(descendants?.length) for(const child of descendants) available.add(child);
        else deferred.push(id);
        continue;
      }
      assignments.push({nodeId:id,group}); group.people+=size;
    }
    // 此面放不下的整建制，仍可供后续更大的面投入。
    for(const id of deferred) available.add(id);
  }
  let reserve=total;
  const access=config.openingRoutes?.[source];
  if(assignments.length) {
    state={...input,deployments:structuredClone(input.deployments!)};
    if (!lane && (!access || !entity.readiness.route || entity.readiness.route.source.revision!==(access.graph as {revision?:string})?.revision)) {
      return missing('GROUND_ROUTE_REASSESSMENT_REQUIRED');
    }
  }
  for(const {nodeId,group} of assignments) {
    const parent=state.deployments!.entities.find(e=>e.id===source)!;
    const ready=parent.readiness!;
    ready.flowShares??={};
    const share=sizes.get(nodeId)!/reserve, supply=ready.supply;
    const capacity:CarryingCapacity=supply.mode==='simplified' ? {mode:'simplified',reserve:supply.reserve.capacity*share} :
      {mode:'detailed',materials:Object.fromEntries(MATERIALS.map(item=>[item,supply.materials[item].capacity*share])) as Record<Material,number>};
    state=deployFormationNode(state,{nodeId,side:parent.side,location:parent.location,carryingCapacity:capacity,
      metadata:{groundSource:source,groundGroup:group.id}}, {catalog,readinessAtSecond:second});
    const child=state.deployments!.entities.find(e=>e.formationNodeId===nodeId)!;
    group.deploymentIds.push(child.id); reserve-=sizes.get(nodeId)!;
    for(const unit of [state.deployments!.entities.find(e=>e.id===source)!,child]) {
      if(lane) reassessLane(state,config.lanes,unit.id,lane.id,lane.arrived);
      else if(access) {
        const route=assessReadinessRoutes(access.graph,{nodeId:access.nodeId,normalCapacity:access.normalCapacity,second});
        unit.readiness=setReadinessRoute(unit.readiness!,route).state;
      }
    }
  }
  for(const group of groups) if(group.people<group.quota) group.reason='INDIVISIBLE_SOURCE';
  const ids=[source,...groups.flatMap(g=>g.deploymentIds)];
  const after=ids.map(id=>deploymentStrength(state,id,{catalog}));
  if(after.reduce((n,s)=>n+s.personnel.knownValue,0)!==total || Object.entries(balance.equipment).some(([key,value])=>
    after.reduce((n,s)=>n+(s.equipment[key]?.knownValue??0),0)!==value.knownValue)) return missing('GROUND_BALANCE_MISMATCH');
  for(const {item,stock} of supplyAccounts(entity.readiness)) for(const field of ['balance','capacity'] as const) {
    const sum=ids.reduce((n,id)=>n+supplyAccounts(state.deployments!.entities.find(e=>e.id===id)!.readiness!).find(r=>r.item===item)!.stock[field],0);
    if(Math.abs(sum-stock[field])>1e-8) return missing('GROUND_SUPPLY_MISMATCH');
  }
  return {state,groups,reserve};
}
