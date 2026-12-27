import { deploymentStrength } from '../deployment/strength.js';
import { canCommand } from '../formations/assignment.js';
import type { CampaignState } from '../model/campaign.js';
import type { FrozenOrders } from '../orders/types.js';
import type { EquipmentCatalog } from '../formations/equipment.js';
import { advanceReadiness } from '../readiness/advance.js';
import { ReadinessError } from '../readiness/model.js';
import type { ReadinessRules } from '../readiness/rules.js';
import { digestOf } from '../storage/digest.js';
import { campaignContactEvidence, checkCampaignContact } from './r2-campaign-contact.js';
import type { Action } from './r2-campaign-movement.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';
import type { R2TrajectorySegment } from './r2-contacts.js';
import { groundScan } from './r2-ground-scan.js';
import { continuationSegments, matchGroundSeries, pairId, retainGroundContacts } from './r2-ground-continuation.js';
import { checkContinuingInterceptors, groundChanges } from './r2-ground-reinforcement.js';
import { localContact, weightedGroundDistance, groundDistance } from './r2-distance.js';
import { assignGroundGroups, type GroundGroup } from './r2-ground-allocation.js';
import type { GroundDisk, GroundFace } from './r2-ground-fronts.js';
import type { FrontParty, openR2Fronts } from './r2-open-fronts.js';

type Counts={people:number; equipment:Record<string,number>};
interface GroundLedger extends Counts {
  deploymentId:string; nodeIds:string[];
  estimated?:Counts; total?:Counts;
  supply:import('../readiness/model.js').SupplyStock; location:import('../model/types.js').GeoPoint;
  actionId:string; seat:string; candidateId:string; version?:number; tacticDigest?:string; lanes:string[];
}
export interface GroundLock {
  face:GroundFace; batch:string; groups:GroundGroup[]; meeting:boolean; latitude:number;
  meleeLossMultiplier?:number;
  mergedFrom?:string[];
  matchups:{deploymentId:string; opponents:string[]; distance:NonNullable<ReturnType<typeof groundDistance>>}[];
  distance:NonNullable<ReturnType<typeof groundDistance>>;
  sources:{deploymentId:string;source:string;node:string;implicit:boolean;support:boolean}[];
}
export interface GroundContext {
  catalog?:EquipmentCatalog;
  card:(action:Action)=>import('../tactics/compiler.js').CompiledTactic['instructions'];
  capable:(state:CampaignState,id:string)=>boolean;
}
function ruling(code:string):never { throw new ReadinessError('NEEDS_RULING',code); }
export function groundScheduler(config:R2CampaignRules, rules:ReadinessRules, frozen:FrozenOrders, context:GroundContext,
  actions:Map<string,Action>, fronts:ReturnType<typeof openR2Fronts>, closing:number) {
  const settings=config.groundFronts!;
  const node=settings.version==='ground-fronts-v3';
  const used=new Set<string>(), origins=new Map<string,string>();
  // 预约后轨迹暂时变成静止；以本次占位为界记住续行，释放后重新判断。
  const intercepted=new WeakSet<NonNullable<ReturnType<typeof fronts.held>>>();
  // 只沿本轮由冻结事项实际分出的授权链传递。跨轮独立部署须用本轮自己的受令节点。
  const orderNodes=new Map<string,string>();
  let bookedAt=-1;
  const records:{second:number;latitude:number;faces:GroundFace[];groups:GroundGroup[];contests:string[];disks:ReturnType<typeof groundScan>['disks'];
    reserves:string[]; ledger:GroundLedger[]; notes:Record<string,string>;batch?:string}[]=[];
  function schedule(state:CampaignState, paths:Map<string,R2TrajectorySegment>, second:number, until:number,
    actor:(id:string,at:number)=>Action|undefined, moving:ReadonlyMap<string,R2TrajectorySegment>) {
    const units=state.deployments!.entities;
    const scan=groundScan(units,moving,second,until,settings);
    retainGroundContacts(state,scan.pairs);
    const settled=new Set(state.r2GroundContacts?.map(p=>pairId(p.red,p.blue)));
    const changes=node && groundChanges(fronts,scan,second,paths,config.deploymentSeconds);
    if(node && bookedAt!==second) { used.clear();bookedAt=second; }
    const active=new Map<string,Action>();
    const entity=(id:string)=>units.find(u=>u.id===id)!;
    const key=(red:string,blue:string)=>pairId(origins.get(red)??red,origins.get(blue)??blue);
    const present=new Set(scan.pairs.map(p=>key(p.red,p.blue)));
    for(const old of used) if(!present.has(old)) used.delete(old);
    const notes:Record<string,string>={};
    // 同次扫描在分遣和核损之前，部署战力与对手无关。下一次扫描必须重取。
    const capabilities=new Map<string,boolean>();
    const capable=(id:string)=>{
      if(!capabilities.has(id)) capabilities.set(id,context.capable(state,id));
      return capabilities.get(id)!;
    };
    const interceptors=new Set<string>();
    const withdrawing=(id:string)=>{
      const current=actor(id,second);
      return current?.type==='withdraw' && current!==actions.get(id);
    };
    const eligible=scan.pairs.flatMap(p=>{
      const skip=(reason:string):never[]=>{notes[pairId(p.red,p.blue)]=reason;return [];};
      if(p.grazing) return skip('GRAZING');
      const existing=settled.has(pairId(p.red,p.blue));
      if(existing && !node) return skip('ALREADY_SETTLED');
      const left=fronts.held(p.red),right=fronts.held(p.blue);
      if(used.has(key(p.red,p.blue)) || (left || right) && (!node || left?.id===right?.id)) return skip('ALREADY_BOOKED');
      // 两端都已另有交战，续行时保留的旧接触并未恢复实投。新对位仍须检查跨场冲突。
      if(existing && left && right && (intercepted.has(left) || intercepted.has(right))) return skip('MOVING');
      const red=actor(p.red,second),blue=actor(p.blue,second);
      if(!red || !blue || !state.units[p.red]?.personnel || !state.units[p.blue]?.personnel) return skip('UNAVAILABLE');
      // 首次拦截已用去评估时间；执行获准的剩余路线时不把几何接触计作驻战。
      if(existing && [red,blue].some(a=>actions.get(a.deploymentId)!==a ||
        paths.has(a.deploymentId) && (a.encounters.length || a.type==='withdraw'))) return skip('MOVING');
      const observe=(a:Action,b:Action,local:boolean)=>{
        if(a.authorization!=='active' || ['withdraw','screen'].includes(a.type)) return;
        const target=entity(b.deploymentId);
        if(local) return localContact(key(p.red,p.blue),target.formationNodeId,second);
        const report=campaignContactEvidence(state,a,target.formationNodeId,second,target.location);
        const deploy=[a,b].some(row=>paths.has(row.deploymentId) && row.deployedAt!==second) ? config.deploymentSeconds : 0;
        if(!report || !deploy) return report;
        return campaignContactEvidence(state,a,target.formationNodeId,second+deploy,target.location)?.basisRef===report.basisRef ? report : undefined;
      };
      const r=observe(red,blue,p.redSees),b=observe(blue,red,p.blueSees);
      const evidence=r??b;
      if(!evidence) return skip(red.authorization==='active'||blue.authorization==='active'?'NO_IDENTIFICATION':'NO_INITIATOR');
      if(!capable(p.red) || !capable(p.blue)) return skip('NO_GROUND_POWER');
      const [first,other]=r?[red,blue]:[blue,red];
      const check={second,encounter:true,mode:'direct' as const,durationSeconds:Math.min(config.engagementSeconds,red.until-second,blue.until-second)};
      if(!checkCampaignContact(state,rules,first,{...check,observation:evidence,resourceRef:first.deploymentId}).direct ||
        !checkCampaignContact(state,rules,other,{...check,underAttack:true,resourceRef:other.deploymentId,
          observation:{...evidence,targetRef:first.deploymentId}}).direct) return skip('NOT_READY');
      if(actions.get(red.deploymentId)!==red || actions.get(blue.deploymentId)!==blue) {
        // 已锁退行不能当成参战增援，也不能让对面同时占两场。按本秒完整重排复核占用。
        if(!node || !withdrawing(other.deploymentId) || actions.get(first.deploymentId)!==first) return ruling('GROUND_TRAVEL_CONFLICT');
        if(!fronts.held(first.deploymentId)) interceptors.add(first.deploymentId);
        return skip('ALREADY_BOOKED');
      }
      if(changes && (changes.arrival(p,red,blue) || [red,blue].some(a=>(a.deployedAt ?? 0)>second))) return skip('REINFORCEMENT');
      active.set(p.red,red);active.set(p.blue,blue);
      const report=node && !((r && p.redSees) || (b && p.blueSees)) ?
        state.intelligence?.reports.find(row=>row.id===evidence.basisRef) : undefined;
      // 情报有效期含末秒；到期时重验其他报告，不能直接付至节点。
      const identifiedUntil=report?.validUntilHour===undefined ? closing : Math.floor(report.validUntilHour*3600)+1;
      return [{...p,attack:r?'red' as const:'blue' as const,meeting:!!r&&!!b,basis:evidence.basisRef,identifiedUntil}];
    });
    if(changes && changes.close()) return {state,boundary:second,booked:true};
    const associated=node && eligible.length ? [...eligible,...(state.r2GroundContacts ?? [])] : eligible;
    for(const p of associated) if(!scan.faces.some(f=>f.pairs.some(q=>q.red===p.red && q.blue===p.blue))) {
      // 内含圆可能双方都不贡献并集外弧。只在同一对覆盖群内唯一归面，不能靠遍历顺序猜。
      const connected=(id:string)=>scan.groups.find(g=>g.includes(id))!;
      const red=connected(p.red), blue=connected(p.blue);
      const related=scan.faces.filter(f=>f.pairs.some(q=>red.includes(q.red) && blue.includes(q.blue)));
      const touching=related.filter(f=>Object.hasOwn(f.contact,p.red)||Object.hasOwn(f.contact,p.blue));
      const candidates=touching.length ? touching : related;
      if(candidates.length!==1) return ruling('GROUND_INTERIOR_AMBIGUOUS');
      const face=candidates[0]!;
      face.pairs.push({red:p.red,blue:p.blue,length:0});
      face.contact[p.red]??=0; face.contact[p.blue]??=0;
    }
    scan.reserves=scan.reserves.filter(id=>!scan.faces.some(face=>Object.hasOwn(face.contact,id)));
    const owners=node ? continuationSegments(state,scan.faces,eligible) : undefined;
    const plans=scan.faces.flatMap(face=>{
      const pairs=eligible.filter(p=>{
        const owner=owners?.get(pairId(p.red,p.blue));
        return (!owner || owner===face.id) && face.pairs.some(q=>q.red===p.red && q.blue===p.blue);
      });
      if(!pairs.length) return [];
      const ids=[...new Set(pairs.flatMap(p=>[p.red,p.blue]))].sort();
      const moving=ids.some(id=>paths.has(id) && active.get(id)!.deployedAt!==second);
      const from=second+(moving?config.deploymentSeconds:0);
      const limit=node && !moving ? closing : from+Math.min(900,config.engagementSeconds);
      const to=Math.min(closing,limit,...pairs.map(p=>p.identifiedUntil),...ids.map(id=>active.get(id)!.until));
      if(from>=to) { notes[face.id]='NO_DEPLOYMENT_WINDOW';return []; }
      return [{face,pairs,ids,from,to}];
    });
    const groups:GroundGroup[]=[], contests:string[]=[];
    const ledger:GroundLedger[]=[];
    const record:typeof records[number]={second,latitude:settings.latitude,faces:scan.faces,disks:scan.disks,groups,contests,reserves:scan.reserves,notes,ledger};
    if(scan.faces.length && (plans.length || records.at(-1)?.second!==second)) records.push(record);
    if(!plans.length) {
      if(interceptors.size) return ruling('GROUND_TRAVEL_CONFLICT');
      return {state,boundary:scan.boundary,booked:false};
    }
    const sources=[...new Set(plans.flatMap(p=>p.ids))].sort();
    const estimatedSplits=new Set<string>();
    for(const id of sources) {
      const action=active.get(id)!;
      const unit=state.deployments!.entities.find(e=>e.id===id)!;
      const before=unit.readiness!;
      if(before.settledSecond<second) unit.readiness=advanceReadiness(before,rules,{id:`wait:${digestOf([id,second])}`,
        fromSecond:before.settledSecond,toSecond:second,activity:'hold'}).state;
      const card=context.card(action);
      const center=scan.disks.find(d=>d.id===id)!;
      const targets=plans.filter(p=>p.ids.includes(id)).map(({face})=>{
        const dx=face.point.x-center.x,dy=face.point.y-center.y;
        const direction=Math.abs(dx)>=Math.abs(dy) ? (dx>=0?'east':'west') : (dy>=0?'north':'south');
        return {id:face.id,length:face.contact[id]!,weight:card.frontWeights?.[direction]??1};
      });
      const lane=action.lanes[action.elapsed ? action.leg : action.leg-1];
      const allocation=assignGroundGroups(state,id,targets,card.commit,second,config,context.catalog,card.priority,
        lane && {id:lane.id,arrived:!action.elapsed});
      state=allocation.state;groups.push(...allocation.groups);
      if(allocation.estimatedSplit) {
        estimatedSplits.add(id);
        for(const g of allocation.groups) for(const child of g.deploymentIds) estimatedSplits.add(child);
      }
      for(const group of allocation.groups) for(const child of group.deploymentIds) if(child!==id) {
        const node=state.deployments!.entities.find(e=>e.id===child)!.formationNodeId;
        if(!action.implicit && !canCommand(state.formations,state.commandAssignments,action.seat,node)) return ruling('GROUND_DETACHMENT_AUTHORITY');
        origins.set(child,id);
        if(!action.implicit) orderNodes.set(child,orderNodes.get(id)??group.node);
        actions.set(child,{...action,deploymentId:child,encounters:[],contactNotes:[]});
      }
      if(allocation.groups.some(g=>g.deploymentIds.some(child=>child!==id))) action.stopped='ground-reserve';
    }
    for(const id of new Set([...sources,...groups.flatMap(g=>g.deploymentIds)])) {
      const action=actions.get(id)!, unit=state.deployments!.entities.find(e=>e.id===id)!;
      const strength=deploymentStrength(state,id,{catalog:context.catalog});
      const counts=(field:'knownValue'|'estimatedValue'|'total')=>({people:strength.personnel[field],
        equipment:Object.fromEntries(Object.entries(strength.equipment).map(([k,v])=>[k,v[field]]))});
      // 顶层仍是旧账的已知量。仅原先无法成功结算的估算人员拆分补列明细，不改变已有批次和骰稿键。
      ledger.push({deploymentId:id,nodeIds:[...strength.includedNodeIds].sort(),...counts('knownValue'),
        ...(estimatedSplits.has(id) ? {estimated:counts('estimatedValue'),total:counts('total')} : {}),
        supply:structuredClone(unit.readiness!.supply),location:{...unit.location},actionId:action.id,seat:action.seat,
        candidateId:action.candidateId,version:action.candidateVersion,tacticDigest:action.tacticDigest,lanes:action.lanes.map(l=>l.id)});
    }
    const batch=digestOf([settings.version,frozen.turn,second,groups,ledger,plans.map(p=>[p.face.id,p.from,p.to])]);
    record.batch=batch;
    const support=new Set<string>();
    const exclusive=new Set<string>(),claimed=new Set<string>();
    for(const {face,pairs,from,to} of plans) {
      for(const p of pairs) used.add(key(p.red,p.blue));
      const assigned=groups.filter(g=>g.face===face.id && g.deploymentIds.length);
      const actual=pairs.filter(p=>[p.red,p.blue].every(id=>assigned.some(g=>g.source===id)));
      const roster=assigned.filter(g=>actual.some(p=>p.red===g.source || p.blue===g.source));
      if(!actual.length) { notes[face.id]='NO_OPPOSITION';continue; }
      // 原对位仍获准接战时先保留其归属，随后按暴露复核。仅一端接替时必须是
      // 实投部署仍在本面，不能因为留守的母体碰到旧对手，就把原骰交给另一段的子群。
      const deployed=new Set(roster.flatMap(g=>g.deploymentIds));
      const match=node ? matchGroundSeries(state,face.pairs.filter(p=>{
        const owner=owners?.get(pairId(p.red,p.blue));
        if(owner && owner!==face.id) return false;
        if(actual.some(q=>q.red===p.red && q.blue===p.blue)) return true;
        // 一端仍在另一场实投时，并未从该正面撤下供人接替。仅有旧接触不能让
        // 对面的空闲部署携带该场原骰与新对手并行结算同一段时间。
        return !fronts.held(p.red) && !fronts.held(p.blue) && !withdrawing(p.red) && !withdrawing(p.blue) &&
          (deployed.has(p.red) || deployed.has(p.blue));
      }),claimed,{actual,deployed,origins,paths,actions}) : undefined;
      const prior=match && 'dice' in match ? match : undefined;
      // 新到的部署不能只因 ID 排在前面就把原有主力挤出正面。
      const lead=(prior && actual.find(p=>settled.has(pairId(p.red,p.blue)))) || actual[0]!;
      notes[face.id]='CONTEST';
      const meeting=actual.some(p=>p.meeting || p.attack!==lead.attack);
      const sources=roster.flatMap(g=>g.deploymentIds.map(deploymentId=>{
        const action=actions.get(deploymentId)!;
        const ref=JSON.stringify([action.seat,action.id]);
        const first=!support.has(ref) && !prior;support.add(ref);
        return {deploymentId,source:g.source,node:orderNodes.get(deploymentId)??g.node,implicit:!!action.implicit,support:first};
      }));
      const matchups=sources.map(({source,deploymentId})=>{
        const rows=actual.filter(p=>p.red===source || p.blue===source).map(p=>{
          const enemy=roster.find(g=>g.source===(p.red===source?p.blue:p.red))!;
          return {distance:p.receipt,weight:enemy.people,enemy};
        });
        return {deploymentId,opponents:rows.flatMap(r=>r.enemy.deploymentIds),distance:weightedGroundDistance(rows)};
      });
      const lock:GroundLock={batch,face,groups:roster,sources,meeting,latitude:settings.latitude,matchups,distance:lead.receipt};
      if(match && 'mergedFrom' in match) lock.mergedFrom=match.mergedFrom;
      if(settings.version!=='ground-fronts-v1' && face.contained) lock.meleeLossMultiplier=settings.meleeLossMultiplier;
      const basisRef=digestOf([batch,face.id,actual.map(p=>p.basis)]);
      const id=`r2-${digestOf([batch,face.id,sources.map(s=>[s.source,s.deploymentId,actions.get(s.deploymentId)!.id])]).slice(0,24)}`;
      // 首位必须是同一条有效接触对的两端；两边各取最小 ID 可能把互不接触者列为主力。
      const parties=(side:'red'|'blue')=>sources.filter(s=>entity(s.source).side===side)
        .sort((x,y)=>Number(y.source===lead[side])-Number(x.source===lead[side])).map(({deploymentId}):FrontParty=>{
        const action=actions.get(deploymentId)!;
        return {deploymentId,actionId:action.id,seat:action.seat,arrivedSecond:second,readySecond:from,untilSecond:action.until,
          observedSecond:second,basisRef,priority:action.priority??0,evidence:{observedFireFraction:1}};
      });
      const attack=prior?.attack ?? lead.attack;
      const a=parties(attack),b=parties(attack==='red'?'blue':'red');
      const objectives=config.objectives.flatMap(goal=>{
        const claimants=(['a','b'] as const).filter(side=>(side==='a'?a:b).some(p=>actions.get(p.deploymentId)?.objectives?.includes(goal.id)));
        if(!claimants.length) return [];
        if(exclusive.has(goal.id)) return ruling('GROUND_OBJECTIVE_CONFLICT');
        exclusive.add(goal.id);
        return [{...goal,claimants}];
      });
      fronts.start({id,contact:{fromSecond:from,toSecond:to},scene:config.scene,intensity:{intent:'deliberate'},objectives,
        fire:{basisRef,knownSecond:second,series:prior?.dice.contest.engagementId ?? id,ground:lock},a:a[0]!,b:b[0]!},a[0]!,b[0]!);
      for(const row of a.slice(1)) fronts.attach(id,'a',row);
      for(const row of b.slice(1)) fronts.attach(id,'b',row);
      if(node) for(const {deploymentId} of sources) {
        const held=fronts.held(deploymentId);
        if(held && paths.has(deploymentId) && actions.get(deploymentId)!.encounters.length) intercepted.add(held);
      }
      contests.push(id);
    }
    checkContinuingInterceptors(state,fronts,second,interceptors);
    for(const group of groups) for(const id of group.deploymentIds) {
      if(id!==group.source && !fronts.held(id)) actions.get(id)!.stopped='ground-reserve';
    }
    return {state,boundary:scan.boundary,booked:!!contests.length || groups.some(g=>g.deploymentIds.some(id=>id!==g.source))};
  }
  function finish(state:CampaignState) {
    if(state.r2GroundContacts) retainGroundContacts(state,groundScan(state.deployments!.entities,new Map(),closing,closing+1,settings).pairs);
  }
  return {schedule,records,finish};
}

/** 正面容量与战术回退可能只让部分编组上场。仅按实际对位份额计距离、核销和接战记忆。 */
export function exposedGroundMatchups(lock:GroundLock, disks:GroundDisk[], shares:Map<string,number>) {
  const byId=new Map(disks.map(d=>[d.id,d]));
  const origins=new Map(lock.sources.map(s=>[s.deploymentId,byId.get(s.source)!]));
  return lock.matchups.flatMap(({deploymentId,opponents})=>{
    if(!shares.has(deploymentId)) return [];
    const active=opponents.filter(id=>shares.has(id));
    if(!active.length) return [];
    const a=origins.get(deploymentId)!;
    const rows=active.map(id=>{
      const b=origins.get(id)!;
      const d=Math.hypot(a.x-b.x,a.y-b.y), limit=a.radius+b.radius;
      const distance=groundDistance(a.radius,b.radius,Math.abs(d-limit)<=1e-8 ? limit : d,lock.distance.model);
      if(!distance) return ruling('GROUND_SOURCE_MISMATCH');
      return {distance,weight:shares.get(id)!};
    });
    return [{deploymentId,opponents:active,distance:weightedGroundDistance(rows)}];
  });
}
