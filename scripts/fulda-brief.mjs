import {createLlmClient} from '../dist/src/runtime/llm-client.js';
import {loadSeatAgentConfigs} from '../dist/src/runtime/agent-config.js';
import {agentPrompt} from '../dist/src/runtime/agent-library.js';
import {AgentToolRuntime,resolveCommandToolBudget} from '../dist/src/runtime/agent-tool-executor.js';
import {runCommandToolLoop} from '../dist/src/runtime/command-tool-loop.js';
import {appendFileSync,readFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digestOf} from '../dist/src/storage/digest.js';
export const seats = ['red:fulda','blue:fulda'];
export const rules = {deadlineMinutes:15,decisionEffectiveMinutes:15,observationKm:{'point-observation':8},returnRequiredByDefault:true};
export function models({root,profileRoot=root,runtime,dm,ga,state}) {
  const {llm}=loadSeatAgentConfigs({llmFile:'.runtime/dm/llm.json',profilesFile:join(profileRoot,'seats.json'),seatFilter:seats});
  const request=createLlmClient(llm);
  return async (seat,stage,task,input)=>{
    const prompt=agentPrompt(seat,state.campaignId,stage,task);
    const principal=task==='ga'?ga(seat):dm(seat);
    const key=digestOf([seat,stage,task,principal.participantId,prompt.digest,input]);
    const path=join(root,`${key}.json`);
    if(existsSync(path))return JSON.parse(readFileSync(path,'utf8'));
    const budget=resolveCommandToolBudget({maxDurationMs:900000,maxToolCalls:32,maxToolResultBytes:256*1024});
    const tools=new AgentToolRuntime({service:runtime,principal,allowedSeats:[seat],budget});
    const log=(status,fields={})=>appendFileSync(join(root,'usage.jsonl'),JSON.stringify({openingHour:state.hour,seat,stage,task,status,version:prompt.version,digest:prompt.digest,...fields})+'\n');
    log('started',{documents:prompt.documents});
    const {reply,stats}=await runCommandToolLoop({seat,systemPrompt:prompt.text,baseUserPayload:{seat,stage,...input},runtime:tools,budget,
      model:{async chat(args){
        const res=await request({...args,timeoutMs:240000});
        log('received',{tokens:res.tokens,tools:res.toolCalls.map(c=>tools.definitions().find(t=>t.name===c.name)?.name??'unknown')});
        return {text:res.text??JSON.stringify(res.value),toolCalls:res.toolCalls,tokens:res.tokens};
      }}});
    log('completed',stats);
    writeFileSync(path,JSON.stringify(reply),{flag:'wx',mode:0o600});
    return reply;
  };
}
export function seatContext(runtime,dm,stage,openingHour=0) {
  const brief=runtime.getSeatBriefing(dm,{stage,openingHour});
  if(brief.stage!==stage||brief.phase!==`${stage}_intake`||brief.officialHour!==openingHour||brief.openingHour!==openingHour)throw Error('WRONG_PHASE');
  const decisionHour=openingHour+rules.decisionEffectiveMinutes/60;
  const {seat,intelligence,commandableUnits}=brief;
  // 侦察按实际部署观察；正式原令和路线以编制节点为受令对象。分遣后两个编号可能不同。
  const units=commandableUnits.map(({id,formationNodeId,name,location,personnel,equipment})=>({
    id:stage==='orders'?formationNodeId:id,name,location,personnel,equipmentTotal:Object.values(equipment).reduce((s,n)=>s+n,0)}));
  const context={seat,openingHour,decisionHour,targetHour:brief.targetHour,previousRound:brief.previousRound,authorizedUnitIds:units.map(u=>u.id),units,intelligence};
  if(stage==='orders') {
    if(!brief.reconnaissance.published||brief.atHour!==decisionHour||!brief.movementOptions?.length)throw Error('NO_RECON_OR_ROUTES');
    context.receipt=runtime.getReconReceipt(dm,{openingHour,seat});
    context.publication=brief.reconnaissance.publicationDigest;
    context.movementOptions=brief.movementOptions.map(({unitId,availableRoutes,retreat})=>({unitId,availableRoutes,
      ...(retreat?{retreatHubs:retreat.hubs,pendingRetreat:retreat.pending}:{})}));
    context.destinations=[...new Map(brief.movementOptions.flatMap(o=>o.destinations.map(p=>[`${p.lon}:${p.lat}`,p]))).values()];
  }
  return context;
}
export const draft=(ask,context,stage)=>ask(context.seat,stage,'draft',context);
