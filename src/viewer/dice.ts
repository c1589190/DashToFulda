import type {IncomingMessage} from 'node:http';
import { z } from 'zod';
import type {DecisionRuntimeService} from '../runtime/service.js';
import type {Principal} from '../runtime/types.js';
import {diceChoice} from '../runtime/dice-session.js';
import {readCurrentPointer} from '../storage/campaign-store.js';
import {appendLiveBranch,liveBinding} from '../timeline/live-branch.js';

const base={openingHour:z.int().nonnegative(),operationId:z.string().uuid()};
const command=z.discriminatedUnion('action',[
  z.strictObject({...base,action:z.literal('configure'),enabled:z.boolean()}),
  z.strictObject({...base,action:z.literal('submit'),choice:diceChoice}),
  z.strictObject({...base,action:z.literal('publish'),digest:z.string().regex(/^[a-f0-9]{64}$/)}),
]);

/** 只挂到同源、本机、已授权主持工作台。不向席位路由暴露试算中的部署。 */
export async function diceRequest(req:IncomingMessage,service:DecisionRuntimeService,host:Principal){
  const dir=service.deps.saveDir;
  const view=()=>{
    const {hour}=readCurrentPointer(dir);
    return {...service.diceStatus(host,hour),branch:liveBinding(dir)?.branchId,hour};
  };
  if(req.method==='GET')return view();
  if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))throw Error('INVALID_INPUT');
  let body='';
  for await(const part of req){body+=part;if(body.length>2048)throw Error('INVALID_INPUT');}
  const input=command.parse(JSON.parse(body));
  const {openingHour,operationId}=input;
  const hour=readCurrentPointer(dir).hour;
  if(openingHour!==hour && !(input.action==='publish' && openingHour+4===hour)) throw Error('STALE_EVENT');
  if(input.action==='configure')service.setInteractiveDice(host,{openingHour,operationId,enabled:input.enabled});
  else if(input.action==='submit')service.submitDice(host,{openingHour,operationId,choice:input.choice});
  else {
    const session=service.diceStatus(host,openingHour);
    const locked=session.completed;
    if(!locked||locked.digest!==input.digest||session.pending)throw Error('STALE_EVENT');
    if(locked.needsRuling)throw Error('NEEDS_RULING');
    const round=service.store.readRound(openingHour)!;
    if(round.trials.at(-1)?.resultDigest!==locked.digest) throw Error('STALE_EVENT');
    if(round.phase==='orders_frozen')service.signTrial(host,{openingHour,trialId:locked.trialId,operationId:`sign-${locked.trialId}`});
    if(service.store.readRound(openingHour)?.signed?.digest!==locked.digest)throw Error('STALE_EVENT');
    service.publishRound(host,{openingHour,operationId:`publish-${locked.trialId}`});
    appendLiveBranch(dir);
  }
  return view();
}
