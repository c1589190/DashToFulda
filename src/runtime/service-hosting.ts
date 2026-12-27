import { DecisionRuntimeMailService, lineStamp } from './service-mail.js';
import type { Principal } from './types.js';
import { loadOfficialState } from './core.js';
import { centralManifest,centralRecon,objective,regularRecon,regularTrial,reviewRegular,stop } from './hosting.js';
import { RuntimeError } from './errors.js';
import { digestOf } from '../storage/digest.js';
import { directRecipient } from './communications-shared.js';

export interface HostingControl {
  paused:boolean;
  grant?:{id:string;line:string;rulesDigest:string;appointmentId:string;issuedBy:string;hostAppointment:string;signedDigest?:string};
}
interface ControlInput {operationId:string;action:'authorize'|'pause'|'resume'|'takeover'|'revoke';appointmentId?:string;instanceLine?:string;rulesDigest?:string}
export class DecisionRuntimeHostingService extends DecisionRuntimeMailService {
  campaignSupplement(principal:Principal,input:{operationId:string;openingHour:number;expectedVersion:number;intentId:string;action:'request'|'keep_frozen';basis?:string}) {
    return this.roundOp(principal,input.openingHour,'campaign_supplement',input,ctx=>{
      const r=ctx.round,i=r.commandInterpretations?.[input.intentId];
      if(!ctx.auth.gm || !ctx.campaign.externalCommand || !r.frozenOrders || r.phase!=='orders_frozen' || !i || i.stage!=='orders' || i.status!=='frozen' || input.expectedVersion!==r.version) stop('请复核冻结原令与当前版本');
      const items=r.supplements??=[];
      const pending=items.find(item=>item.intentId===i.intentId && item.status==='pending');
      if(input.action==='request'&&!pending){
        const entry={id:`supplement-${r.openingHour}-${items.length+1}`,seat:i.seat,intentId:i.intentId,digest:r.frozenOrders.digest,
          trialId:r.trials.at(-1)?.trialId,requestedBy:principal.participantId,status:'pending' as const};
        items.push(entry);return {id:entry.id,seat:i.seat,status:entry.status};
      }
      if(input.action!=='keep_frozen'||!ctx.auth.host||!pending||!input.basis?.trim()||pending.digest!==r.frozenOrders.digest) stop('当前规则不支持追加改令；请继续待裁或由主推说明维持原令的依据');
      pending.status='keep_frozen';pending.decidedBy=principal.participantId;pending.basis=input.basis;
      return {id:pending.id,seat:i.seat,status:pending.status};
    });
  }

  campaignControl(principal:Principal,input:ControlInput) {
    return this.campaignOp(principal,'campaign_control',input,ctx=>{
      if(!ctx.auth.host) throw new RuntimeError('PERMISSION_DENIED','需主推授权');
      const control=ctx.campaign.hosting??={paused:false};
      if(input.action==='authorize') {
        const dir=this.store.saveDir,state=loadOfficialState(dir),line=lineStamp(dir);
        centralManifest(dir,state);
        if(!ctx.campaign.externalCommand || state.victory || line!==input.instanceLine || !state.combatRules || state.combatRules.digest!==input.rulesDigest) stop('请核对隔离测试实例、正式线与锁定清单');
        const gm=ctx.campaign.appointments.find(a=>a.appointmentId===input.appointmentId && a.role==='gm' && a.status==='active');
        if(!gm || gm.participantId===principal.participantId) stop('请指定另一在任主持人');
        control.grant={id:input.operationId,line,rulesDigest:state.combatRules.digest,appointmentId:gm.appointmentId,
          issuedBy:principal.participantId,hostAppointment:ctx.auth.appointmentFor('host')!.appointmentId};
      } else if(input.action==='resume') control.paused=false;
      else if(input.action==='pause') control.paused=true;
      else if(input.action==='revoke'||input.action==='takeover') {delete control.grant;control.paused=input.action==='takeover'}
      else stop('未知主持操作');
      return structuredClone(control);
    });
  }

  campaignStep(principal:Principal,input:{operationId:string;instanceLine:string}) {
    const dir=this.store.saveDir;
    if(input.instanceLine!==lineStamp(dir)) stop('请重新连接当前线');
    return this.campaignOp(principal,'campaign_step',input,ctx=>{
      const state=loadOfficialState(dir),hour=state.hour,grant=ctx.campaign.hosting?.grant;
      if(!ctx.auth.gm || !ctx.campaign.externalCommand) throw new RuntimeError('PERMISSION_DENIED','仅限外部测试局主持端');
      const requester=principal.participantId, actor=ctx.auth.host ? principal : {participantId:grant?.issuedBy??''};
      if(!ctx.auth.host && (!grant || grant.line!==input.instanceLine || grant.rulesDigest!==state.combatRules?.digest ||
        ctx.auth.appointmentFor('gm')?.appointmentId!==grant.appointmentId ||
        !ctx.campaign.appointments.some(a=>a.status==='active' && a.appointmentId===grant.hostAppointment && a.participantId===actor.participantId))) stop('需主推重新授权');
      centralManifest(dir,state);
      const operationId='step-'+digestOf([input,requester,grant?.id]).slice(0,32);
      const result=(phase:string,reason?:string)=>({phase,...(reason?{reason}:{}),requester,authority:actor.participantId,...(grant?{grantId:grant.id}:{}),operationId,officialHour:this.officialHour()});
      for(const h of this.store.listRoundHours().reverse()) {
        const receipt=this.store.readRound(h)?.receipts[operationId];
        if(receipt) return result(receipt.method);
      }
      if(ctx.campaign.hosting?.paused) return result('paused','主推暂停');
      const round=this.store.readRound(hour),previous=hour>=4?this.store.readRound(hour-4):null;
      if(previous?.signed && previous.phase==='signed') {
        this.publishRound(actor,{operationId,openingHour:previous.openingHour});return result('round_publish');
      }
      const roster=ctx.auth.roster;
      if(previous?.published){
        const deliveries=roster.filter(seat=>!previous.reportDeliveries.some(d=>d.seat===seat && d.reportId===previous.published!.digest))
          .map(seat=>({seat,recipientParticipantId:directRecipient(ctx,seat).participantId,reportId:previous.published!.digest}));
        if(deliveries.length){this.deliverReportBatch(actor,{operationId,openingHour:previous.openingHour,deliveries});return result('report_deliver_batch')}
      }
      if(state.victory) return {...result('ended'),...objective(state)};
      const inbox=this.gmSeatInbox(principal);
      if(inbox.needsReview) return result('ruling','催复对象任职已变，请用 gm_seat_resolve 留痕关闭或重发');
      if(inbox.pending) return result('waiting','待席位回复');
      if(!round){
        this.openRound(actor,{operationId,openingHour:hour,reconDeadlineHour:hour+.25,reconRules:centralRecon});
        return result('round_open');
      }
      if(round.supplements?.length) return result('ruling','冻结后追加事项需主推人工核查，不自动改令或重投');
      if(round.escalations.some(e=>e.status==='open') || round.tasks.some(t=>!['completed','cancelled'].includes(t.status)) ||
        round.interactiveDice?.enabled || round.deliberations.some(d=>d.takeover) || round.trials.some(t=>t.status==='failed')) return result('ruling','请人工复核待裁、接管或试算失败记录');
      const op={operationId,openingHour:hour};
      switch(round.phase){
        case 'recon_intake':case 'orders_intake':{
          const stage=round.phase==='recon_intake'?'recon':'orders';
          const missing=roster.filter(seat=>!Object.values(round.commandInterpretations??{}).some(i=>i.stage===stage&&i.seat===seat&&i.status==='confirmed'));
          if(missing.length) return {...result('waiting','等待两阶段审核及确认'),stage,missing};
          if(stage==='recon') this.freezeRecon(actor,op);else this.freezeOrders(actor,op);
          return result(stage==='recon'?'recon_freeze':'round_freeze');
        }
        case 'recon_frozen':this.publishRecon(actor,{...op,referee:regularRecon(state,round)});return result('recon_publish');
        case 'orders_frozen':{
          if(!round.trials.length){
            const trial=this.runTrial(actor,{...op,refereeInput:regularTrial(dir,state)});
            return result(trial.status==='completed'?'trial_run':'ruling',trial.status);
          }
          if(!grant || ctx.auth.host) return result('manual','请人工审签');
          const trialId=reviewRegular(ctx,state,round);
          grant.signedDigest=this.signTrial(principal,{...op,trialId}).digest;return result('trial_sign');
        }
        case 'signed':{
          if(!grant || ctx.auth.host || round.signed?.signerParticipantId!==requester || grant.signedDigest!==round.signed?.digest) return result('manual','请主推发布');
          reviewRegular(ctx,state,round);
          this.publishRound(actor,op);return result('round_publish');
        }
        default:return result('ruling','请核对正式头');
      }
    });
  }
}
