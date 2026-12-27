import type { RegisteredTool, McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { realpathSync } from 'node:fs';
import { acquireFileLock,releaseFileLock } from '../storage/lock.js';
import { digestOf } from '../storage/digest.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { lineStamp } from '../runtime/service-mail.js';
import type { DecisionRuntimeService } from '../runtime/service.js';
import { SHARED_TOOL_DEFINITIONS } from '../runtime/shared-tools.js';

export function writerLease(saveDir:string) {
  const lock=acquireFileLock(`${realpathSync(saveDir)}.writer.lock`);
  if(!lock) throw Error('WRITER_BUSY：请连接已启动的共享服务');
  let released=false;
  const release=()=>{if(!released){released=true; releaseFileLock(lock);process.off('exit',release)}};
  process.once('exit',release);
  return release;
}
export function workStamp(s:DecisionRuntimeService) {
  const dir=s.store.saveDir, p=readCurrentPointer(dir), round=s.store.readRound(p.hour);
  const value={instanceLine:lineStamp(dir),branch:p.formalBranchId,head:p.formalNodeId,hour:p.hour,
    revision:p.formalRevision,roster:s.store.readCampaign()?.version,phase:round?.phase,workVersion:round?.version,
    recon:round?.reconPublication?.digest};
  return {...value,expectedWork:digestOf(value)};
}
function access(s:DecisionRuntimeService,token:string) {
  const {auth}=s.authenticateDetail(token), stamp=workStamp(s), round=s.store.readRound(stamp.hour);
  const dm=auth.dmSeats.size>0, ga=auth.roles.has('ga') && auth.roster.some(seat=>auth.canReadSeat(seat)&&auth.canQuerySeat(seat));
  const intake=round?.phase==='orders_intake'||round?.phase==='recon_intake';
  const reviewer=round?.review?.reviewerId===auth.participant.id && round.phase!=='published';
  const taken=round?.deliberations.some(d=>d.controller==='host' && `${d.stage}_intake`===round.phase && (auth.dmSeats.has(d.seat)||auth.delegations.some(a=>a.seats.includes(d.seat))));
  const allowed=new Set(['operation_receipt','get_work_context','round_status','work_stamp']);
  if(dm || ga || auth.gm) for(const t of SHARED_TOOL_DEFINITIONS) {
    if(!dm && !auth.gm && !auth.delegationFor(t.domain==='intelligence'?'intel.query.seat':'context.read')) continue;
    if(t.roles.some(r=>auth.roles.has(r)) && t.access==='read') allowed.add(t.name);
  }
  if(dm || auth.gm) for(const n of ['gm_seat_ack','gm_seat_inbox','gm_seat_wait']) allowed.add(n);
  if(dm && round && round.phase!=='published') allowed.add('gm_seat_reply');
  if(dm) allowed.add('intelligence_map');
  if(dm && intake) allowed.add('inquiry_record');
  if(dm) for(const n of ['communication_contacts','communication_inbox','communication_reply','communication_send','communication_wait','activity_status','recon_receipt','seat_combat_power','report_export']) allowed.add(n);
  if(dm && intake) for(const n of ['command_intent_submit','command_intent_update','command_intent_confirm','command_intent_adopt','command_tactic_catalog','command_tactic_preview','activity_complete']) allowed.add(n);
  if(ga && intake && auth.delegations.some(d=>d.permissions.includes('action.record')&&d.seats.some(seat=>auth.canReadSeat(seat)&&auth.canQuerySeat(seat)))) allowed.add('command_assessment_submit');
  if(auth.gm){
    for(const n of ['campaign_step','gm_seat_resolve','round_preflight','trial_diff','review_get','report_deliver','report_export']) allowed.add(n);
    if(round && round.phase!=='published') for(const n of ['gm_seat_send','inquiry_escalate','response_record','response_deliver']) allowed.add(n);
    if(intake) allowed.add('command_intent_return');
    if(round?.phase==='orders_frozen') for(const n of ['campaign_supplement','trial_run','trial_sign','adjudication_save_draft','adjudication_prepare']) allowed.add(n);
  }
  if(!auth.gm && !dm && !ga) allowed.clear();
  return {stamp,scope:digestOf([stamp.instanceLine,auth.appointments.map(a=>a.appointmentId),auth.delegations.map(d=>d.delegationId),auth.participant.credentialIssuedAt,!!taken,reviewer]),
    can:(name:string)=> reviewer ? ['review_get','review_act','work_stamp'].includes(name) : auth.host ? !name.startsWith('agent_') && name!=='command_intent_assess' : !taken && allowed.has(name)};
}
const failure=(errorCode:string)=>({isError:true,content:[{type:'text',text:JSON.stringify({errorCode,message:'请重新连接，核对任职、阶段和工作版本'})}]});

const refreshers=new WeakMap<McpServer,()=>void>();
export function refreshExternalTools(server:McpServer) {refreshers.get(server)?.()}

/** 目录按当前阶段更新，任职或委托变化则旧连接失效。 */
export function externalRegistry(server:McpServer,s:DecisionRuntimeService,token:string) {
  const initial=access(s,token);
  const register=server.registerTool.bind(server);
  const tools=new Map<string,RegisteredTool>();
  refreshers.set(server,()=>{
    const now=access(s,token);
    for(const [name,tool] of tools) tool.enabled=now.scope===initial.scope && now.can(name);
  });
  type Shape=Record<string,z.ZodType>;
  type Config={description?:string;inputSchema?:Shape|z.ZodObject};
  type Callback=(args:Record<string,unknown>,extra:unknown)=>Promise<unknown>;
  const filtered=(name:string,config:Config,callback:Callback)=>{
    const shape=config.inputSchema;
    const write=name!=='operation_receipt' && shape && 'operationId' in (shape instanceof z.ZodObject ? shape.shape : shape);
    const guard={expectedWork:z.string().describe('来自 work_stamp；断线重试先查 operation_receipt')};
    const inputSchema=write ? (shape instanceof z.ZodObject ? shape.extend(guard) : {...shape,...guard}) : shape;
    const wrapped=async(args:Record<string,unknown>,extra:unknown)=>{
      const current=access(s,token);
      if(current.scope!==initial.scope || !current.can(name)) return failure('PERMISSION_DENIED');
      if(write && current.stamp.expectedWork!==args.expectedWork) return failure('VERSION_CONFLICT');
      const {expectedWork,...payload}=args;
      const result=await callback(payload,extra);
      if(access(s,token).scope!==initial.scope) return failure('PERMISSION_DENIED');
      return result;
    };
    const tool=register(name,{...config,inputSchema} as never,wrapped as never);
    tool.enabled=initial.can(name);tools.set(name,tool);
    return tool;
  };
  server.registerTool=filtered as unknown as McpServer['registerTool'];
  server.registerTool('work_stamp',{description:'核对实例、正式头与工作版本',inputSchema:{}},async()=>({content:[{type:'text',text:JSON.stringify(workStamp(s))}]}));
}
