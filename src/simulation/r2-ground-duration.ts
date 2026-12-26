import { ReadinessError } from '../readiness/model.js';
import { digestOf } from '../storage/digest.js';
import type { TacticWindowReceipt } from '../tactics/settlement.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';
import type { GroundLock } from './r2-ground-scheduler.js';

type Bands=Extract<R2CampaignRules['groundFronts'],{version:'ground-fronts-v3'}>['durationBands'];
/** 数据点不是调度点。超过末点按末段斜率延伸，允许以水平段封顶。 */
export function cumulativeGroundFactor(bands:Bands,seconds:number) {
  let i=1;
  while(i<bands.length-1 && seconds>bands[i]![0]) i++;
  const [t0,k0]=bands[i-1]!,[t1,k1]=bands[i]!;
  return k0+(seconds-t0)/(t1-t0)*(k1-k0);
}

/** 调度在接替时切段，同面本段同时结束；每个来源只计有实际对手的时间。 */
export function groundDuration(bands:Bands,previous:number,lock:GroundLock,commitments:TacticWindowReceipt[],
  contest:string,diceDigest:string,toSecond:number) {
  const starts=new Map(commitments.map(c=>[c.scope.deploymentId,c.scope.fromSecond+c.reservedSeconds]));
  const windows=lock.matchups.map(({deploymentId,opponents})=>{
    const fromSecond=Math.max(starts.get(deploymentId)!,Math.min(...opponents.map(id=>starts.get(id)!)));
    if(!Number.isSafeInteger(fromSecond) || fromSecond>=toSecond) throw new ReadinessError('NEEDS_RULING','GROUND_EXPOSURE_CONFLICT');
    return {deploymentId,fromSecond,seconds:toSecond-fromSecond};
  });
  const seconds=Math.max(...windows.map(row=>row.seconds));
  const cumulative=previous+seconds;
  const added=(duration:number)=>cumulativeGroundFactor(bands,cumulative)-cumulativeGroundFactor(bands,cumulative-duration);
  return {previous,seconds,cumulative,factor:added(seconds),lossEvent:digestOf(['ground-node',diceDigest,contest,previous,cumulative]),
    exposures:windows.map(row=>({...row,factor:added(row.seconds)}))};
}
