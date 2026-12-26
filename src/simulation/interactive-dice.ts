import {randomInt} from 'node:crypto';
import {digestOf} from '../storage/digest.js';
import type {GeoPoint} from '../model/types.js';
import type {R2DiceAnchor,R2DiceDraft} from './r2-draft-store.js';
import type {R2ProbabilityTable} from './r2-probability.js';
import type {DistanceReceipt} from './r2-distance.js';

export type DiceChoice = {eventId:string;mode:'manual';roll:number}|{eventId:string;mode:'auto'};
export interface DiceScene {
  fromSecond:number; toSecond:number; scene:string; distance?:DistanceReceipt;
  front?:{batch:string;segment:number;segments:number;length:number};
  forces:Array<{party:'a'|'b';side:string;id:string;name:string;position:GeoPoint;tactic:string;shares:number}>;
}
export interface DiceEvent extends DiceScene {
  eventId:string;number:number;weights:number[];cells:number[];
  map?:ReturnType<typeof import('./r2-ground-fronts.js').groundBattleMap>;
}
export interface DiceResult {
  eventId:string;number:number;mode:'manual'|'auto';roll:number;outcome:string;personnel:number;equipment:number;
  organization:number[][]; pendingLoss?:true;
}
export class AwaitingDice extends Error {
  constructor(readonly event:DiceEvent){super('AWAITING_DICE');}
}
export type DiceDraw=(anchor:R2DiceAnchor,table:R2ProbabilityTable)=>number|{roll:number;submission:{eventId:string;mode:'auto'|'manual';actor:string;at:string}};

/** 只在锁表、查过已有骰稿之后调用。未提交时退出隔离计算，既不取随机数也不写空骰稿。 */
export class DiceGate {
  readonly results:DiceResult[]=[];
  constructor(private scope:string,private actor:string,private at:string,private choice?:DiceChoice){}
  draw(scene:DiceScene, preview?:()=>DiceEvent['map']):DiceDraw {
    return (anchor,table)=>{
      const eventId=digestOf([this.scope,anchor,table,scene]);
      const choice=this.choice;
      if(!choice || choice.eventId!==eventId){
        if(choice&&!this.results.some(r=>r.eventId===choice.eventId)) throw Error('DICE_EVENT_CHANGED');
        // 地图只在等待时投影；不改变原事件身份或旧待骰请求。
        throw new AwaitingDice({...scene,eventId,number:this.results.length+1,weights:table.weights,cells:table.cells,
          ...(preview ? {map:preview()} : {})});
      }
      if(this.results.some(r=>r.eventId===choice.eventId)) throw Error('DICE_DUPLICATE');
      return {roll:choice.mode==='auto'?randomInt(1,101):choice.roll,
        submission:{eventId,mode:choice.mode,actor:this.actor,at:this.at}};
    };
  }
  nodeLosses(record:R2DiceDraft,losses:readonly {equipmentId?:string;whole:number}[]) {
    const result=this.results.find(row=>row.eventId===record.submission?.eventId);
    if(!result) return; // 上一节点的原骰不在本轮结果中。
    delete result.pendingLoss;
    for(const row of losses) result[row.equipmentId?'equipment':'personnel']+=row.whole;
  }
  settled(record:R2DiceDraft,outcome:string,losses:readonly {equipmentId?:string;whole:number}[],organization:number[][],pendingLoss=false){
    if(!record.submission || record.roll===undefined)return;
    const {eventId,mode}=record.submission;
    this.results.push({eventId,number:this.results.length+1,mode,roll:record.roll,outcome,organization,...(pendingLoss?{pendingLoss:true as const}:{}),
      personnel:losses.reduce((s,l)=>s+(l.equipmentId?0:l.whole),0),equipment:losses.reduce((s,l)=>s+(l.equipmentId?l.whole:0),0)});
  }
}
