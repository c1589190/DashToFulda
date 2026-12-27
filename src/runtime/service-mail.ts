import { lineStamp } from './core.js';
export {lineStamp} from './core.js';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SeatId } from '../model/types.js';
import { digestOf } from '../storage/digest.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { DecisionRuntimeTimelineService } from './service-timeline.js';
import { communicationHour, directRecipient, nextSeq, validateCitedReports } from './communications-shared.js';
import { loadStateForRoundTime } from './intel-state.js';
import { RuntimeError } from './errors.js';
import type { Principal } from './types.js';
import type { RunContext } from './core.js';
import type { RoundWorkFile } from './work-types.js';

interface Send {
  operationId: string; openingHour: number; text: string; citedReportVersions?: string[];
}
interface Notice extends Send {
  toSeat: SeatId; expectedRosterVersion: number; kind: 'notice'|'reply_required'; relatedId?: string;
}
interface Reply extends Send { replyTo: string }
export interface GmMessage {
  messageId: string; threadId: string; campaignId: string; openingHour: number; phase: string; gameHour: number;
  participantId: string; appointmentId: string; seat: SeatId; sender: string; kind: Notice['kind']|'reply';
  replyTo?: string; relatedId?: string; text: string; deliveredAt: string; readBy: string[];
  disclosures: {reportVersionId:string; recipient:string}[];
}
interface Inbox { seat?: SeatId; cursor?: string; limit?: number; status?: 'unread'|'pending'; timeoutMs?: number }
function deny(): never { throw new RuntimeError('PERMISSION_DENIED','当前身份或任职无权访问此消息'); }
function stale(): never { throw new RuntimeError('VERSION_CONFLICT','战局、任职、名册或游标已变化，请刷新'); }
function recipient(ctx: RunContext, m: GmMessage) {
  return ctx.auth.dmSeats.has(m.seat) && m.participantId === ctx.auth.participant.id &&
    ctx.auth.appointmentFor('dm',m.seat)?.appointmentId === m.appointmentId;
}
export interface MailReview {
  messageId:string; action:'close'|'reissue'; basis:string; reviewer:string; at:string; replacementId?:string;
}
export class DecisionRuntimeMailService extends DecisionRuntimeTimelineService {
  private messages() {
    return this.store.listRoundHours().sort((a,b)=>a-b).flatMap(h=>this.store.readRound(h)?.gmMail ?? []);
  }
  private post(ctx: RunContext & {round:RoundWorkFile}, input:Notice|Reply, original?:GmMessage) {
    const {round,auth} = ctx;
    if (round.openingHour !== readCurrentPointer(this.store.saveDir).hour || round.phase === 'published') stale();
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length>20000 ||
      ['from','fromParticipantId','sender','participantId','seat','recipientParticipantId'].some(k=>k in input)) deny();
    const seat = original?.seat ?? (input as Notice).toSeat;
    const dm = directRecipient(ctx,seat);
    if (original && (!recipient(ctx,original) || original.kind==='reply' || dm.appointmentId!==original.appointmentId)) deny();
    const gameHour = communicationHour(round);
    const cited = input.citedReportVersions?.length ? validateCitedReports(loadStateForRoundTime(ctx.deps,round,gameHour),seat,gameHour,input.citedReportVersions) : [];
    const messageId = `gm-${round.openingHour}-${nextSeq(ctx,round)}`;
    const message:GmMessage = {messageId,threadId:original?.threadId ?? messageId,campaignId:round.campaignId,
      seat, participantId:dm.participantId, appointmentId:dm.appointmentId, sender:auth.participant.id,
      openingHour:round.openingHour,phase:round.phase,gameHour,text:input.text,deliveredAt:ctx.deps.now(),readBy:[],
      kind:'kind' in input ? input.kind : 'reply', ...('relatedId' in input ? {relatedId:input.relatedId}:{}),
      ...(original ? {replyTo:original.messageId}:{}),
      disclosures:cited.map(reportVersionId=>({reportVersionId,recipient:original ? original.sender : dm.appointmentId}))};
    (round.gmMail ??= []).push(message);
    return {messageId,threadId:message.threadId,appointmentId:dm.appointmentId,status:'delivered',disclosedReports:cited.length};
  }
  gmSeatSend(p:Principal,input:Notice) {
    return this.roundOp(p,input.openingHour,'gm_seat_send',input,ctx=>{
      if (!ctx.auth.gm || !['notice','reply_required'].includes(input.kind) || 'replyTo' in input) deny();
      if(ctx.campaign.version!==input.expectedRosterVersion) stale();
      return this.post(ctx,input);
    });
  }
  gmSeatReply(p:Principal,input:Reply) {
    return this.roundOp(p,input.openingHour,'gm_seat_reply',input,ctx=>{
      const original=this.messages().find(m=>m.messageId===input.replyTo);
      if(!original || 'toSeat' in input || 'kind' in input) deny();
      return this.post(ctx,input,original);
    });
  }
  gmSeatResolve(p:Principal,input:{openingHour:number;operationId:string;messageId:string;expectedRosterVersion:number;
    action:'close'|'reissue';basis:string;text?:string}) {
    return this.roundOp(p,input.openingHour,'gm_seat_resolve',input,ctx=>{
      if(!ctx.auth.gm || !['close','reissue'].includes(input.action) || typeof input.basis!=='string' || !input.basis.trim() || input.basis.length>2000) deny();
      const old=this.mailRows(p,{}).rows.find(m=>m.messageId===input.messageId);
      if(!old?.needsReview || ctx.campaign.version!==input.expectedRosterVersion) stale();
      const entry:MailReview={messageId:old.messageId,action:input.action,basis:input.basis.trim(),reviewer:p.participantId,at:ctx.deps.now()};
      // 新任只能收到重新核定的正文，不继承前任的引用、正文或线程。
      if(input.action==='reissue') entry.replacementId=this.post(ctx,{operationId:input.operationId,openingHour:input.openingHour,
        expectedRosterVersion:input.expectedRosterVersion,toSeat:old.seat,kind:'reply_required',text:input.text??''}).messageId;
      else if(input.openingHour!==old.openingHour && input.openingHour!==readCurrentPointer(this.store.saveDir).hour) stale();
      (ctx.round.mailReviews??=[]).push(entry);
      return {messageId:old.messageId,action:entry.action,replacementId:entry.replacementId};
    });
  }
  gmSeatAck(p:Principal,input:{openingHour:number; operationId:string; messageId:string}) {
    return this.roundOp(p,input.openingHour,'gm_seat_ack',input,ctx=>{
      const m=ctx.round.gmMail?.find(m=>m.messageId===input.messageId);
      if(!m || !(m.kind==='reply' ? ctx.auth.gm : recipient(ctx,m))) deny();
      if(!m.readBy.includes(p.participantId)) m.readBy.push(p.participantId);
      return {messageId:m.messageId,status:'read'};
    });
  }
  private mailContext(p:Principal) {
    const campaign=this.store.readCampaign();
    if(!campaign) deny();
    const auth=this.ordinaryAuth(campaign,p);
    if(!auth.gm && !auth.dmSeats.size) deny();
    const scope=digestOf([lineStamp(this.store.saveDir),p.participantId,auth.participant.credentialIssuedAt,auth.appointments.map(a=>a.appointmentId)]);
    return {campaign,auth,scope,deps:this.deps};
  }
  private mailRows(p:Principal,input:Inbox) {
    const ctx=this.mailContext(p), gm=ctx.auth.gm;
    if(input.seat && !gm && !ctx.auth.dmSeats.has(input.seat)) deny();
    const visible=this.messages().filter(m=>(gm || recipient(ctx,m)) && (!input.seat || m.seat===input.seat));
    const replied=new Set(visible.map(m=>m.replyTo));
    const reviews=new Map(this.store.listRoundHours().flatMap(h=>this.store.readRound(h)?.mailReviews??[]).map(r=>[r.messageId,r]));
    const rows=visible.map(m=>{
      const review=reviews.get(m.messageId),expired=!ctx.campaign.appointments.some(a=>a.status==='active' && a.appointmentId===m.appointmentId && a.participantId===m.participantId);
      const open=m.kind==='reply_required' && !replied.has(m.messageId) && !review;
      return {...m,unread:(gm ? m.kind==='reply':m.kind!=='reply') && !m.readBy.includes(p.participantId),
        expired,pending:open&&!expired,needsReview:open&&expired,...(gm&&review?{review}:{})};
    });
    return {ctx,gm,rows};
  }
  gmSeatInbox(p:Principal,input:Inbox={}) {
    const {ctx,gm,rows}=this.mailRows(p,input);
    const cursor=(id:string)=>digestOf([ctx.scope,input.seat,input.status,id]);
    const index=input.cursor ? rows.findIndex(m=>cursor(m.messageId)===input.cursor) : -1;
    if(input.cursor && index<0) stale();
    const messages=rows.slice(index+1).filter(m=>!input.status || m[input.status]).slice(0,Math.max(1,Math.min(input.limit??25,100)));
    return {messages,nextCursor:messages.length ? cursor(messages.at(-1)!.messageId):input.cursor,
      unread:rows.filter(m=>m.unread).length,pending:rows.filter(m=>m.pending).length,
      ...(gm ? {rosterVersion:ctx.campaign.version,needsReview:rows.filter(m=>m.needsReview).length}: {})};
  }
  async gmSeatWait(p:Principal,input:Inbox={}) {
    const scope=this.mailContext(p).scope, end=Date.now()+Math.max(0,Math.min(input.timeoutMs??5000,30000));
    for(;;) {
      if(this.mailContext(p).scope!==scope) stale();
      const page=this.gmSeatInbox(p,input);
      if(page.messages.length || Date.now()>=end) return page;
      await sleep(Math.min(250,end-Date.now()));
    }
  }
}
