import { workStamp } from '../mcp/external.js';
import { candidateDetail, checkedTrial, matchesSignature, orderEvidence } from '../review/candidate.js';
import { ordinaryAuth, receiptAccess } from '../runtime/core.js';
import type { Principal } from '../runtime/types.js';
import type { DecisionRuntimeService } from '../runtime/service.js';
import type { RoundWorkFile, TrialRecord } from '../runtime/work-types.js';
import { parseRoundHistory, readCurrentPointer } from '../storage/campaign-store.js';
import { digestOf } from '../storage/digest.js';
import { branchLineage, nodeStateForView, readTimelineView } from '../timeline/store.js';
import type { ViewerServerOptions } from './server.js';

export function viewerAccess(s:DecisionRuntimeService,principal:Principal,options:ViewerServerOptions,sessionScope?:string){
  const campaign=s.store.readCampaign();
  if(!campaign || options.publishedReview===false) throw Error();
  const auth=ordinaryAuth(s.deps,campaign,principal);
  if(!auth.gm) throw Error();
  const privateOrders=options.privateOrders!==false;
  const write=!options.readOnly && privateOrders;
  const manage=write && auth.has('timeline.manage');
  const current=s.store.readRound(readCurrentPointer(s.store.saveDir).hour);
  if(current?.review?.reviewerId===principal.participantId && current.phase!=='published') throw Error();
  const judge=current?.review?.judgeId===principal.participantId;
  return {role:auth.host?'主推':'GM',scope:digestOf([sessionScope??null,receiptAccess(auth),auth.participant.credentialIssuedAt,privateOrders,write]),
    privateOrders, manage, operations:write && auth.host, review:write && (auth.host || judge),
    communication:write, chat:write && auth.host, dice:write && auth.host, readOnly:!!options.readOnly};
}

type Access=ReturnType<typeof viewerAccess>;
export function viewerProgress(s:DecisionRuntimeService,access:Access){
  const {branch:_,...stamp}=workStamp(s);
  return {...stamp,scope:access.scope,version:digestOf([access.scope,stamp.expectedWork])};
}

export function reviewRequest(s:DecisionRuntimeService,resolve:()=>Access|undefined,params:URLSearchParams){
  const started=performance.now();
  let code='PERMISSION_DENIED';
  try {
    const access=resolve();
    if(!access) throw Error();
    code='REVIEW_UNAVAILABLE';
    const data=timelineQuery(s,access,params);
    const after=resolve();
    if(after?.scope!==access.scope) throw Error('PERMISSION_DENIED');
    if(viewerProgress(s,after).version!==data.version) throw Error('VERSION_CONFLICT');
    s.deps.logger?.info('viewer.timeline',{operation:'runtime',result:'ok',durationMs:performance.now()-started,
      counts:{entries:'entries' in data ? data.entries?.length??0 : 1,officialStateChanged:false}});
    return {status:200,data};
  } catch(error){
    if(error instanceof Error && ['VERSION_CONFLICT','PERMISSION_DENIED','UNKNOWN_ENTRY'].includes(error.message)) code=error.message;
    s.deps.logger?.warn('viewer.timeline',{operation:'runtime',result:'rejected',errorCode:code,durationMs:performance.now()-started,
      counts:{officialStateChanged:false}});
    return {status:code==='PERMISSION_DENIED'?403:code==='VERSION_CONFLICT'?409:404,data:{errorCode:code}};
  }
}

interface Entry {
  key:string; opening:string; title:string; kind:string; at?:string; trial?:string; linked?:string; note?:string;
}
function failure(record:TrialRecord){
  const safe=(value?:string)=>value && /^[A-Z0-9_]{2,60}$/.test(value)?value:'未记录';
  return `阶段 ${safe(record.errorPhase)} · ${safe(record.errorCode)} · ${record.errorCode==='NEEDS_RULING'?'请核对待裁事项':'请核对裁判输入与运行诊断'}`;
}

// 标识只在当前正式链、任职及工作版本内解析。请求参数不能成为存档路径。
export function timelineQuery(s:DecisionRuntimeService,access:Access,params:URLSearchParams){
  const stamp=viewerProgress(s,access), {version}=stamp;
  const key=params.get('key'), cursor=Number(params.get('cursor')??0);
  if((key!==null || cursor!==0 || params.has('version')) && params.get('version')!==version) throw Error('VERSION_CONFLICT');
  const store=s.store, dir=store.saveDir, view=readTimelineView(dir,'project');
  const path=branchLineage(view,view.formalBranch), entries:Entry[]=[];
  const item=path.find(n=>n.nodeId===key);
  if(item){
    if(!item.historyRef || !access.privateOrders) return {version};
    const h=parseRoundHistory(dir,item.historyRef);
    if(h.frozenOrders.digest!==h.ordersDigest || h.campaignId!==view.campaignId || h.closingHour!==item.hour) throw Error();
    return {version,orders:orderEvidence(h.frozenOrders,h)};
  }
  for(const [index,opening] of path.entries()){
    const next=path[index+1];
    if(next && !next.historyRef) continue;
    let round:RoundWorkFile|null;
    try { round=store.readRound(opening.hour); } catch { continue; }
    if(!round || round.campaignId!==view.campaignId) continue;
    const prefix=[stamp.instanceLine,view.campaignId,opening.nodeId,opening.hour];
    const id=(...parts:unknown[])=>digestOf([...prefix,...parts]);
    let published:string|undefined, pending=false;
    if(next?.historyRef){
      const receipt=view.pointer.lastCommit?.openingHour===opening.hour ? view.pointer.lastCommit : round.published?.receipt;
      if(!receipt || receipt.closingHour!==next.hour || !round.trials.some(t=>t.trialId===receipt.trialId && t.resultDigest===receipt.digest)) continue;
      const history=parseRoundHistory(dir,next.historyRef);
      if(history.digest!==receipt.digest || history.trialId!==receipt.trialId || history.openingDigest!==opening.stateDigest ||
        history.ordersDigest!==round.frozenOrders?.digest || history.campaignId!==round.campaignId || history.openingHour!==opening.hour) continue;
      published=history.trialId;
      pending=round.phase!=='published' || round.published?.digest!==history.digest;
    }
    if(!next && access.privateOrders){
      for(const stage of ['recon','orders']){
        const rows=Object.values(round.intake).filter(i=>i.stage===stage);
        const label=stage==='orders'?'原令':'侦察';
        for(const row of rows.sort((a,b)=>a.createdAt.localeCompare(b.createdAt))){
          entries.push({opening:opening.nodeId,key:id('received',row.intakeId,row.currentVersion),kind:'progress',
            title:`${row.seat} ${label}收单 v${row.currentVersion}`,at:row.versions.at(-1)?.createdAt});
        }
        for(const row of rows.sort((a,b)=>(a.confirmation?.confirmedAt??'').localeCompare(b.confirmation?.confirmedAt??''))){
          const c=row.confirmation;
          if(c) entries.push({opening:opening.nodeId,key:id('confirmed',row.intakeId,c.contentDigest),kind:'progress',
            title:`${row.seat} ${label}确认 v${c.candidateVersion}`,at:c.confirmedAt});
        }
        const frozen=stage==='orders'?round.frozenOrders:round.frozenRecon;
        if(frozen){
          const ref=id('freeze',stage,frozen.digest);
          entries.push({opening:opening.nodeId,key:ref,kind:'freeze',title:`${label}已冻结`,note:`冻结摘要 ${frozen.digest}`});
          if(ref===key && stage==='orders' && round.frozenOrders) return {version,orders:orderEvidence(round.frozenOrders)};
        }
      }
    }
    const last=[...round.trials].reverse().find(t=>t.status==='completed');
    for(const t of round.trials){
      const ref=id('trial',t.trialId,t.resultDigest,t.createdAt,t.status);
      const base={opening:opening.nodeId,key:ref,trial:t.trialId,at:t.createdAt};
      if(t.status==='failed'){
        entries.push({...base,kind:'failed',title:'试算失败',note:failure(t)});
        continue;
      }
      if(published===t.trialId){
        entries.push({...base,kind:'published',title:`H+${round.targetHour} · 正式发布`,linked:next!.nodeId,
          note:pending?'正式提交已核验，工作记录待恢复':undefined,at:next!.createdAt});
        continue;
      }
      const open=()=>nodeStateForView(dir,view,opening);
      if(ref===key) return {version,...candidateDetail(store,round,t,open(),access.privateOrders)};
      let title=t===last?'未签署':'已被替代';
      if(!next && round.signed?.trialId===t.trialId){
        title='签署依据不符';
        if(matchesSignature(store,round,t)){
          try { checkedTrial(store,round,t,open()); title='已签署待发布'; }
          catch { title='资料缺失或摘要不符'; }
        }
      }
      entries.push({...base,kind:'candidate',title:`H+${round.targetHour} · ${title}`,
        note:title==='已签署待发布'?`签署时间（现实）${round.signed?.signedAt}`:undefined});
    }
  }
  if(key!==null){
    if(!entries.some(e=>e.key===key)) throw Error('UNKNOWN_ENTRY');
    return {version};
  }
  if(!Number.isSafeInteger(cursor)||cursor<0||cursor>entries.length) throw Error('UNKNOWN_ENTRY');
  const end=cursor+100;
  return {version,entries:entries.slice(cursor,end),next:end<entries.length?end:undefined};
}
