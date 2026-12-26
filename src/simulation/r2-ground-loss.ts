import { applyR2SharedLossBatch, deferR2SharedLossBatch, meleeLossAmount } from '../deployment/r2-shared-loss.js';
import type { EquipmentCatalog } from '../formations/equipment.js';
import type { CampaignState } from '../model/campaign.js';
import { ReadinessError } from '../readiness/model.js';
import type { TacticWindowReceipt } from '../tactics/settlement.js';
import type { commitmentPlanner } from './r2-commitment.js';
import { applyR2LossChoices, type R2LossChoice } from './r2-effect-rulings.js';
import type { groundDuration } from './r2-ground-duration.js';
import { rawR2LossBudget } from './r2-loss-budget.js';
import { assertRetainedR2Debits, recordR2LossInputs, retainedR2Losses, type R2RetainablePool, type R2RetainedEffects } from './r2-retention.js';

type Plan=ReturnType<ReturnType<typeof commitmentPlanner>>;
type LossRow={paid:TacticWindowReceipt;plan:Pick<Plan,'losses'|'lossBudget'>;rate:number;multiplier:number};
type LossRequest={
  rows:LossRow[]; parties:Map<string,'a'|'b'>; diceDigest:string; fromSecond:number; toSecond:number;
  duration?:ReturnType<typeof groundDuration>; melee?:number; retention?:R2RetainedEffects; chosen?:R2LossChoice;
};
type Debits=Array<ReturnType<typeof applyR2SharedLossBatch>['receipts'][number]>;

/** V3 在节点集中核销。期间只留实投依据，不用尚未到期的人员装备损失改变其他面的投入。 */
export function groundLossSettlement(end:number,catalog?:EquipmentCatalog) {
  const pending:((state:CampaignState)=>CampaignState)[]=[];
  const debited=new Map<string,number>();
  const key=(id:string,item?:string)=>JSON.stringify([id,item]);
  function record(state:CampaignState,input:LossRequest) {
    const {duration,parties,retention,melee,chosen}=input;
    const settle=duration ? deferR2SharedLossBatch(state,parties.keys()) : applyR2SharedLossBatch;
    const receipts:Debits=[], inputs:R2RetainablePool[]=[], ruleInputs:R2RetainablePool[]=[];
    function apply(current:CampaignState) {
      const pools=input.rows.flatMap(({plan,paid,rate,multiplier})=>{
        const {deploymentId,fromSecond,toSecond}=paid.scope;
        const interval=duration?.exposures.find(row=>row.deploymentId===deploymentId);
        if(duration && !interval) throw new ReadinessError('NEEDS_RULING','GROUND_EXPOSURE_CONFLICT');
        const seconds=interval?.seconds ?? toSecond-fromSecond-paid.reservedSeconds;
        const raw=rawR2LossBudget(plan.losses.map((pool,index)=>{
          const group=pool.focusGroup, original=plan.lossBudget[group];
          if(!original || !Object.hasOwn(paid.lossBudget,group)) throw new ReadinessError('NEEDS_RULING','未核实的损失侧重预算');
          const count=pool.sources.reduce((sum,row)=>sum+row.exposedCount,0);
          // 旧版按整窗折算平均份额。节点版已按本来源的有效区间取系数差，不能再乘一次时间比例。
          return {id:String(index),categoryFactor:1,focusWeight:paid.lossBudget[group]!/original,
            exposure:interval ? count : count*seconds/(input.toSecond-input.fromSecond)};
        }),rate,multiplier*(interval?.factor ?? 1));
        return plan.losses.flatMap((pool,index)=>{
          const sources=pool.sources.flatMap(row=>{
            const exposedCount=row.exposedCount-(debited.get(key(row.nodeId,pool.equipmentId)) ?? 0);
            return exposedCount>0 ? [{...row,exposedCount,exposedShareSeconds:exposedCount*seconds}] : [];
          });
          if(!sources.length) return [];
          const result={deploymentId,equipmentId:pool.equipmentId,sources,amount:raw[String(index)]!};
          if(duration || melee!==undefined) result.amount=meleeLossAmount(current,result,melee ?? 1,catalog);
          return [result];
        });
      });
      const adopted=applyR2LossChoices(retainedR2Losses(retention,pools,parties),parties,chosen);
      const result=settle(current,{eventId:duration?.lossEvent ?? input.diceDigest,
        atSecond:duration ? end : input.toSecond,pools:adopted,checkpointEmpty:!!duration},catalog);
      assertRetainedR2Debits(retention,result.receipts);
      if(duration) for(const row of result.receipts) {
        const id=key(row.nodeId,row.equipmentId);
        debited.set(id,(debited.get(id) ?? 0)+row.whole);
      }
      receipts.push(...result.receipts);
      inputs.push(...recordR2LossInputs(adopted));
      if(retention || chosen) ruleInputs.push(...recordR2LossInputs(pools));
      return result.state;
    }
    if(duration) pending.push(apply);
    else state=apply(state);
    return {state,receipts,inputs,ruleInputs};
  }
  return {record,finish:(state:CampaignState)=>pending.reduce((current,apply)=>apply(current),state)};
}
