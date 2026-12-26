import { COMBAT_DIMENSIONS, type CombatVector } from '../formations/combat-definition.js';
import { digestOf } from '../storage/digest.js';
import type { GroundFrontVersion } from './r2-campaign-rules.js';
import { intersectionLength } from './r2-ground-fronts.js';

// TODO-009：部署中心临时估值；编制细化后按前卫、实际展开范围与射程替换。V1 固定供历史复算。
// km, 反装甲、步兵、火力支援、突破、防御、烈度（%）；防空独立。
const knots = [
  [1,100,100,100,100,100,100], [2,100,80,100,90,100,90], [3,85,45,100,70,95,75],
  [5,55,20,95,40,85,50], [8,20,5,85,10,70,25], [10,5,0,70,0,60,10],
  [15,0,0,40,0,0,5], [20,0,0,20,0,0,2], [30,0,0,5,0,0,1],
] as const;
export function rangeV1(km: number) {
  if (!Number.isFinite(km) || km < 0 || km >= 30) return undefined;
  const index = knots.findIndex(row=>km<=row[0]);
  const upper = knots[index]!, lower = knots[Math.max(0,index-1)]!;
  const f = index ? (km-lower[0])/(upper[0]-lower[0]) : 0;
  const scale = (i:number)=>(lower[i]! + f*(upper[i]!-lower[i]!))/100;
  return { model:'range-v1' as const, km, direct:km<10, intensity:scale(6),
    factors:{antiArmor:scale(1),infantry:scale(2),fireSupport:scale(3),airDefense:1,breakthrough:scale(4),defense:scale(5)} };
}

/** 单群对位份额归一；完整圆对周长只用于烈度，绝不按分段重复投入。 */
export function weightedGroundDistance(rows:{distance:NonNullable<ReturnType<typeof groundDistance>>;weight:number}[]) {
  const total=rows.reduce((n,r)=>n+r.weight,0);
  if (!rows.length || !(total>0)) throw Error('GROUND_OPPONENT_MISSING');
  if (rows.length===1) return rows[0]!.distance;
  const result=structuredClone(rows[0]!.distance);
  for(const field of ['km','x','k','length','intensity'] as const) result[field]=rows.reduce((n,r)=>n+r.distance[field]*r.weight,0)/total;
  for(const k of COMBAT_DIMENSIONS) result.factors[k]=rows.reduce((n,r)=>n+r.distance.factors[k]*r.weight,0)/total;
  return result;
}
/** length 是单个对位的交叠周长，只供烈度使用；锁面及配额看 face.length。 */
export function groundDistance(r:number,s:number,km:number,model:GroundFrontVersion='ground-fronts-v1') {
  const length=intersectionLength(r,s,km);
  if (length===undefined) return undefined;
  const x=km/(r+s), k=length/(2*Math.PI*Math.min(r,s));
  return {model, km, direct:true, length, x, k,
    intensity:0.1+0.9*((1-x)+k)/2, factors:rangeV1(10*x)!.factors};
}
export type DistanceReceipt = NonNullable<ReturnType<typeof rangeV1 | typeof groundDistance>>;
export function rangedPower(input: CombatVector, distance: DistanceReceipt) {
  const result={...input};
  for(const key of COMBAT_DIMENSIONS) result[key]*=distance.factors[key];
  return result;
}
/** 现场敌我识别是本次接触的局部依据，不写入席位情报线程。 */
export function localContact(pair:string, targetRef:string, knownSecond:number) {
  return {basisRef:`local-${digestOf([pair,targetRef,knownSecond])}`, knownSecond, targetRef, level:'identified' as const};
}
