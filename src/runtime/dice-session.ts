import {z} from 'zod';
import {digestOf} from '../storage/digest.js';
import {liveBinding} from '../timeline/live-branch.js';
import {DiceGate,type DiceChoice,type DiceEvent,type DiceResult} from '../simulation/interactive-dice.js';
import type {TrialRunInput} from './adjudication-trials.js';
import type {RoundWorkFile} from './work-types.js';
import type {RunContext} from './core.js';
import {RuntimeError} from './errors.js';

export interface DiceSession {
  enabled:boolean;
  results:DiceResult[];
  pending?:DiceEvent;
  resume?:TrialRunInput;
  scope?:string;
  completed?:{trialId:string;digest:string;needsRuling?:number};
}
const eventId=z.string().regex(/^[0-9a-f]{64}$/);
export const diceChoice=z.discriminatedUnion('mode',[
  z.strictObject({mode:z.literal('auto'),eventId}),
  z.strictObject({mode:z.literal('manual'),eventId,roll:z.int().min(1).max(100)})
]);
export function configureDice(ctx:RunContext,round:RoundWorkFile,enabled:boolean) {
  if(!ctx.auth.host)throw new RuntimeError('PERMISSION_DENIED','仅主持可设置交互骰');
  if(typeof enabled!=='boolean'||round.trials.length||round.interactiveDice?.pending||round.phase==='published'||round.phase==='signed')
    throw new RuntimeError('INVALID_ROUND_STATE','请在首次试算前设置掷骰方式');
  round.interactiveDice={enabled,results:[]};
  return {enabled};
}
export function beginDice(ctx:RunContext,round:RoundWorkFile,input:TrialRunInput,choice?:DiceChoice){
  const session=round.interactiveDice;
  if(!session?.enabled || session.completed)return;
  if(!ctx.auth.host)throw new RuntimeError('PERMISSION_DENIED','交互试算由主持执行');
  if(session.pending && (!choice || session.pending.eventId!==choice.eventId))throw new RuntimeError('VERSION_CONFLICT','请先提交当前骰点');
  const branch=liveBinding(ctx.deps.saveDir);
  const scope=digestOf([round.campaignId,branch??null,round.openingHour,round.frozenOrders!.digest,
    round.reconPublication?.digest??null,input.refereeInput??null,input.trialId]);
  if(session.scope && session.scope!==scope)throw new RuntimeError('VERSION_CONFLICT','锁定试算已变化');
  session.scope=scope;
  return new DiceGate(scope,ctx.auth.participant.id,ctx.deps.now(),choice);
}
export function diceProjection(round:RoundWorkFile|null){
  const session=round?.interactiveDice;
  return {openingHour:round?.openingHour,targetHour:round?.targetHour,phase:round?.phase,
    enabled:!!session?.enabled,configurable:!!round&&!round.trials.length&&!session?.pending&&round.phase!=='published'&&round.phase!=='signed',
    status:session?.pending?'awaiting_dice':session?.completed?.needsRuling?'needs_ruling':session?.completed?'completed':'idle',
    pending:session?.pending,results:session?.results??[],completed:session?.completed};
}
