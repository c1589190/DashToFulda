import type { RunContext } from './core.js';
import type { RoundWorkFile } from './work-types.js';
import type { IntakeStage } from './types.js';
import { RuntimeError } from './errors.js';
import { loadCommandIntent } from './command-intent.js';
import { inspectIntentIntakeLink } from './command-intent-link.js';
import { digestOf } from '../storage/digest.js';
import { requireRoundPhase } from './intake-build.js';
import { persistCommandAssessment, type CommandIntentAssessInput } from './command-assessment.js';
import type { CommandInterpretation } from './command-intent-types.js';
import { z } from 'zod';
import { verifyFrozenOrders } from '../orders/freeze.js';
import { verifyFrozenReconOrders } from '../reconnaissance/freeze.js';

const decision=z.enum(['approve','question','object']);
export const reviewFields={
  reasons:z.array(z.strictObject({actionId:z.string().min(1),reason:z.string().trim().min(1).max(2000)})).min(1).max(500),
  decision,questions:z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  suggestedCandidate:z.record(z.string(),z.unknown()).optional(),
};
const review=z.object(reviewFields);
export type ExternalAssessment=CommandIntentAssessInput & z.infer<typeof review>;
function reject(message:string):never {throw new RuntimeError('STALE_ASSESSMENT',message)}
function preserves(original:unknown, proposal:unknown):boolean {
  if(original===proposal) return true;
  if(!original || !proposal || typeof original!=='object'||typeof proposal!=='object') return false;
  if(Array.isArray(original)) return Array.isArray(proposal) && original.length===proposal.length && original.every((v,i)=>preserves(v,proposal[i]));
  return !Array.isArray(proposal) && Object.entries(original).every(([k,v])=>Object.hasOwn(proposal,k) && preserves(v,(proposal as Record<string,unknown>)[k]));
}
export function submitAssessment(ctx:RunContext,round:RoundWorkFile,input:ExternalAssessment) {
  const i=loadCommandIntent(round,input.intentId),auth=ctx.auth;
  const delegation=auth.delegationFor('action.record',i.seat);
  const context=auth.delegationFor('context.read',i.seat),intel=auth.delegationFor('intel.query.seat',i.seat);
  if(!auth.roles.has('ga') || auth.gm || auth.dmSeats.size || !delegation || !context || !intel) {
    throw new RuntimeError('PERMISSION_DENIED','请由本席受托 GA 审核');
  }
  requireRoundPhase(round,i.stage);
  if(round.deliberations.some(d=>d.stage===i.stage&&d.seat===i.seat&&d.controller==='host')) reject('本席已被接管');
  if(i.status==='confirmed' || i.status==='frozen') reject('已确认版本请先退回再审核');
  const parsed=review.safeParse(input);
  if(!parsed.success) reject('请提供逐项理由与审核结论');
  const {decision,reasons,questions=[],suggestedCandidate}=parsed.data;
  if(decision==='question' && !questions.length) reject('请说明待澄清问题');
  if(suggestedCandidate && i.inputCandidate && !preserves(i.inputCandidate,suggestedCandidate)) reject('补全不能改变明示参数');
  const actions=(suggestedCandidate??i.candidate)?.actions;
  const ids=Array.isArray(actions)&&actions.length ? actions.map(a=>a?.actionId) : ['intent'];
  if(ids.length!==reasons.length || new Set(ids).size!==ids.length || ids.some(id=>!reasons.some(r=>r.actionId===id))) reject('逐行动审核；无行动时使用 intent');
  const findings=[...reasons.map(r=>({actionId:r.actionId,category:'external',code:decision,message:r.reason,
    severity:decision==='approve' ? 'info' as const : 'critical' as const})),
    ...questions.map(message=>({message,category:'clarification',code:'question',severity:'critical' as const}))];
  const result=persistCommandAssessment(ctx,round,input,{status:'completed',suggestedCandidate,findings,counts:{}});
  result.reviewer.delegationId=delegation.delegationId;
  result.externalAppointment=auth.appointmentFor('ga')!.appointmentId;
  result.externalReadGrants={context:context.delegationId,intel:intel.delegationId};
  round.commandAssessments![result.assessmentId]=structuredClone(result);
  return result;
}
export function requireApproval(ctx:RunContext,round:RoundWorkFile,i:CommandInterpretation) {
  const a=Object.values(round.commandAssessments??{}).filter(a=>a.intentId===i.intentId && a.version===i.currentVersion).at(-1);
  const validGrant=(id:string|undefined,permission:'context.read'|'intel.query.seat'|'action.record')=>ctx.campaign.delegations.some(d=>
    d.status==='active'&&d.delegationId===id && d.delegateParticipantId===a?.reviewer.participantId && d.seats.includes(i.seat)&&d.permissions.includes(permission));
  if(!a?.externalAppointment || a.reviewer.role!=='ga' || a.contentDigest!==i.contentDigest || a.status!=='completed' ||
    !a.findings.length || a.findings.some(f=>f.severity==='critical') ||
    !ctx.campaign.appointments.some(p=>p.status==='active'&&p.role==='ga'&&p.appointmentId===a.externalAppointment&&p.participantId===a.reviewer.participantId) ||
    !validGrant(a.externalReadGrants?.context,'context.read') || !validGrant(a.externalReadGrants?.intel,'intel.query.seat') ||
    !validGrant(a.reviewer.delegationId,'action.record'))
    reject(`${i.seat}：请由当前受托 GA 重新审核当前版本并消除阻断意见`);
  return a;
}
/** 人工入口和单步主持共用。仅检查尚未提交的决定；已落盘的收据按正式头恢复。 */
export function verifyExternalReview(ctx:RunContext, round:RoundWorkFile, stage:IntakeStage) {
  if (!ctx.campaign.externalCommand) return;
  if (!round.frozenRecon) reject('缺少冻结侦察原令');
  verifyFrozenReconOrders(round.frozenRecon);
  if (stage==='orders') {
    if (!round.frozenOrders || !round.reconPublication) reject('缺少冻结命令或侦察发布依据');
    verifyFrozenOrders(round.frozenOrders);
  }
  for (const step of ['recon','orders'] as const) {
    checkExternalStage(ctx,round,step);
    if (reviewBinding(round,step)!==round.jointReviews?.[step]) reject('联合预演依据已过期');
    if (step===stage) break;
  }
}

export function reviewBinding(round:RoundWorkFile,stage:IntakeStage) {
  const linked=Object.values(round.commandInterpretations??{}).filter(i=>i.stage===stage&&i.status!=='withdrawn');
  return digestOf([round.campaignId,round.openingHour,stage,stage==='orders'?round.reconPublication?.digest:null,
    linked.map(i=>[i.intentId,i.currentVersion,i.contentDigest,i.confirmation,i.seat,i.intakeId,i.candidate])]);
}
export function checkExternalStage(ctx:RunContext,round:RoundWorkFile,stage:IntakeStage) {
  const records=Object.values(round.intake).filter(r=>r.stage===stage&&r.status!=='withdrawn');
  const intents=Object.values(round.commandInterpretations??{}).filter(i=>i.stage===stage&&i.status!=='withdrawn');
  for(const seat of ctx.auth.roster) if(!records.some(r=>r.seat===seat)) reject(`${seat}：缺少本阶段决定`);
  if(intents.length!==records.length) reject('请逐项提交意图、审核并确认');
  for(const r of records) {
    const i=intents.find(i=>i.intakeId===r.intakeId);
    if(!i || inspectIntentIntakeLink(round,i).state!=='valid') reject(`${r.seat}：行动未关联当前命令`);
    const a=requireApproval(ctx,round,i), c=i.confirmation;
    if(!c || c.intentVersion!==i.currentVersion || c.contentDigest!==i.contentDigest || c.intakeVersion!==r.currentVersion ||
      c.appointmentId!==r.confirmation?.appointmentId || c.assessmentId!==a.assessmentId ||
      !ctx.campaign.appointments.some(p=>p.status==='active'&&p.seat===i.seat&&p.appointmentId===c.appointmentId&&p.participantId===c.participantId)) reject(`${i.seat}：请在审核后由在任 DM 确认版本与摘要`);
  }
}
