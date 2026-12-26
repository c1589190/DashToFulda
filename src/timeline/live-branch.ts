import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseRoundHistory, readCurrentPointer } from '../storage/campaign-store.js';
import { digestOf } from '../storage/digest.js';
import { readJsonFile, writeJsonAtomic } from '../storage/io.js';
import { withFileLock } from '../storage/lock.js';
import { activeReplayForBranch, branchLineage, nodeStateForView, readTimelineView, writeBranchRecord, writeNodeRecord } from './store.js';
import { assertSafeId, branchWorkspaceAbs, safeResolve, TIMELINE_LOCK } from './paths.js';

import type { GroundFrontVersion } from '../simulation/r2-campaign-rules.js';

interface LiveBinding { branchId:string; parent:string; hour:number; digest:string; distanceModel?:'range-v1'; groundVersion?:GroundFrontVersion }
const marker='live-branch.json';
function conflict():never { throw Error('BRANCH_HEAD_CHANGED'); }
function scope(root:string,id:string) {
  const view=readTimelineView(root), branch=view.branches.get(assertSafeId(id,'分支'));
  if(!branch || branch.isRoot || branch.supersededAt || view.formalBranchId===id || branch.workspaceDir!==`branches/${id}` || activeReplayForBranch(root,id)) return conflict();
  const head=view.nodes.get(branch.headNodeId);
  if(!head?.historyRef || head.kind!=='round') return conflict();
  return {view,branch,head,dir:branchWorkspaceAbs(root,branch)};
}

/** 在候选线自己的工作目录建立只指向本线历史的读写视图，不移动正式指针。 */
export function openLiveBranch(root:string,id:string) {
  return withFileLock(join(root,TIMELINE_LOCK),conflict,()=>{
    const {view,branch,head,dir}=scope(root,id);
    const path=join(dir,marker);
    if(existsSync(join(dir,'current.json'))) {
      const binding=liveBinding(dir);
      if(!binding) return conflict();
      const pointer=readCurrentPointer(dir);
      if(pointer.hour>binding.hour) {
        // 进程可能在本线原子提交与登记时间线之间退出。只补登记已发布的同一笔提交。
        const work=readJsonFile<{phase:string;published?:{digest:string}}>(join(dir,'work','rounds',`H${String(binding.hour).padStart(3,'0')}.json`));
        if(!pointer.lastCommit || work.phase!=='published' || work.published?.digest!==pointer.lastCommit.digest)return conflict();
        appendLocked(root,dir,binding);
      }else if(binding.parent!==head.nodeId || binding.digest!==head.stateDigest || pointer.hour!==binding.hour) return conflict();
      return dir;
    }
    const lineage=branchLineage(view,branch);
    if(lineage.some(node=>node.kind==='correction')) throw Error('BRANCH_CORRECTION_UNSUPPORTED');
    const state=nodeStateForView(root,view,head);
    const history=parseRoundHistory(root,head.historyRef!);
    if(history.digest!==history.signature.digest || digestOf(history.stateAfter)!==digestOf(state) || !history.r2) return conflict();
    mkdirSync(dir,{recursive:true});
    cpSync(join(root,'resources'),join(dir,'resources'),{recursive:true});
    const materialize=(ref:string)=>{
      const file=safeResolve(root,ref);
      if(ref.startsWith(branch.workspaceDir+'/')) return relative(dir,file);
      const dest=join(dir,ref);
      mkdirSync(dirname(dest),{recursive:true});
      copyFileSync(file,dest);
      return ref;
    };
    materialize('opening.json');
    const historyPaths=lineage.flatMap(n=>n.historyRef?[materialize(n.historyRef)]:[]);
    const binding:LiveBinding={branchId:id,parent:head.nodeId,hour:state.hour,digest:head.stateDigest,distanceModel:history.r2.distanceModel,groundVersion:history.r2.groundVersion};
    writeJsonAtomic(path,binding);
    writeJsonAtomic(join(dir,'current.json'),{schemaVersion:1,campaignId:state.campaignId,hour:state.hour,statePath:materialize(head.stateRef),historyPaths});
    return dir;
  });
}

export function liveBinding(dir:string) {
  const path=join(dir,marker);
  if(!existsSync(path)) return undefined;
  const binding=readJsonFile<LiveBinding>(path);
  if(basename(resolve(dir))!==binding.branchId || basename(dirname(resolve(dir)))!=='branches') return conflict();
  return binding;
}

/** 本线提交后做一次比较并交换。中断时可用同一提交重试。 */
export function appendLiveBranch(dir:string) {
  const binding=liveBinding(dir);
  if(!binding) return;
  const root=resolve(dir,'../..');
  return withFileLock(join(root,TIMELINE_LOCK),conflict,()=>appendLocked(root,dir,binding));
}
function appendLocked(root:string,dir:string,binding:LiveBinding){
    const {branch,head}=scope(root,binding.branchId);
    const pointer=readCurrentPointer(dir), ref=pointer.historyPaths.at(-1)!;
    const history=parseRoundHistory(dir,ref);
    if(!pointer.lastCommit || pointer.lastCommit.digest!==history.digest || history.signature.digest!==history.digest ||
      history.closingHour!==pointer.hour || history.r2?.distanceModel!==binding.distanceModel || history.r2?.groundVersion!==binding.groundVersion) return conflict();
    const nodeId=`node-${digestOf([branch.branchId,history.digest]).slice(0,16)}`;
    if(head.nodeId!==nodeId) {
      if(head.nodeId!==binding.parent || head.hour!==history.openingHour || history.openingDigest!==head.stateDigest) return conflict();
      const now=history.committedAt;
      writeNodeRecord(root,{schemaVersion:1,campaignId:history.campaignId,nodeId,parentId:head.nodeId,hour:pointer.hour,kind:'round',
        historyRef:`${branch.workspaceDir}/${ref}`,stateRef:`${branch.workspaceDir}/${pointer.statePath}`,stateDigest:digestOf(history.stateAfter),
        createdAt:now,createdBy:history.signature.signerId});
      writeBranchRecord(root,{...branch,headNodeId:nodeId,revision:branch.revision+1,updatedAt:now});
    }
    writeJsonAtomic(join(dir,marker),{...binding,parent:nodeId,hour:pointer.hour,digest:digestOf(history.stateAfter)});
}
