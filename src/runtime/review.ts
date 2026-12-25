import { z } from 'zod';
import { digestOf } from '../storage/digest.js';
import { computeResultDigest } from '../simulation/signing.js';
import { buildAuthContext } from './auth.js';
import { loadOfficialState, type RunContext } from './core.js';
import { RuntimeError } from './errors.js';
import { invalidateSignature, requireNoPublished, draftRevisionDigest } from './adjudication-shared.js';
import { reviewEvents } from './review-replay.js';
import { INTENSITY_LEVELS, INTENSITY_RULE } from '../simulation/r1-intensity.js';
import { intensityRows, MAJOR_DISAGREEMENT, overrideSchema, validateOverrides } from './review-intensity.js';
import type { RoundWorkFile, TrialRecord } from './work-types.js';

const id = z.string().trim().min(1).max(256);
const text = z.string().trim().min(1).max(4000);
const issue = z.object({id,eventId:id,reason:text});
const answer = z.object({id,reply:text});
const check = z.object({id,verdict:z.enum(['accept','revise','maintain']),explanation:text});
const decision = z.object({id,choice:z.enum(['judge','revise','pause']),note:z.string().trim().max(4000).default('')});
const revision = z.object({scope:z.enum(['local','full']),eventIds:z.array(id).default([]),reason:text,sourceTrialId:id.optional(),
  intensityOverrides:z.array(overrideSchema).optional()});
const blindCheck = z.object({id,note:text,intensity:z.enum(INTENSITY_LEVELS).optional()});
const schema = z.discriminatedUnion('action',[
  z.object({action:z.literal('start'),judgeId:id,reviewerId:id,guidance:z.string().trim().max(8000).default('')}),
  z.object({action:z.literal('seal'),prediction:text,checks:z.array(blindCheck)}),
  z.object({action:z.literal('review'),issues:z.array(issue).max(100)}),
  z.object({action:z.literal('reply'),answers:z.array(answer)}),
  z.object({action:z.literal('recheck'),answers:z.array(check)}),
  z.object({action:z.literal('arbitrate'),answers:z.array(decision)}),
  revision.extend({action:z.literal('revise')}),
  z.object({action:z.literal('approve')}),
]);
export interface ReviewInput { operationId:string; openingHour?:number; expectedVersion:number; action:string; [key:string]:unknown }
type Issue = z.infer<typeof issue> & Partial<z.infer<typeof answer> & z.infer<typeof check> & z.infer<typeof decision>>;
type Stage = 'blind'|'draft'|'review'|'reply'|'recheck'|'arbitration'|'paused'|'ready'|'revision'|'approved';
export interface RoundReview {
  judgeId:string; reviewerId:string; guidance:string; stage:Stage;
  blind?:{prediction:string;checks:z.infer<typeof blindCheck>[];ordersDigest:string;digest:string};
  trialId?:string; resultDigest?:string; issues:Issue[];
  revision?:z.infer<typeof revision> & {sourceTrialId:string};
  approvedBy?:string; arbitrationUsed:boolean;
  trace:Array<{at:string;by:string;action:string;stage:Stage;trialId?:string;issues?:Issue[];revision?:RoundReview['revision']}>;
}

function requireState(condition:unknown, message:string): asserts condition {
  if (!condition) throw new RuntimeError('INVALID_ROUND_STATE', message);
}
function allow(condition:unknown): asserts condition {
  if (!condition) throw new RuntimeError('PERMISSION_DENIED','当前身份无权执行本轮审裁操作');
}
function valid(condition:unknown,message:string): asserts condition {
  if (!condition) throw new RuntimeError('INVALID_RUNTIME_INPUT',message);
}
function roster(ctx:RunContext) {
  return Object.values(ctx.campaign.participants).filter(p=>p.status==='active' &&
    ctx.campaign.appointments.some(a=>a.participantId===p.id && a.status==='active' && ['gm','host'].includes(a.role)))
    .map(({id,displayName})=>({id,displayName}));
}
function orders(round:RoundWorkFile) {
  return Object.values(round.frozenOrders?.decisions ?? {}).map(d=>({
    id:d.candidateId,seat:d.seat,kind:d.kind,text:d.text ?? '',units:d.units,actions:d.actions,
    transfer:d.transfer,airOrders:d.airOrders,earliestEffectiveHour:d.earliestEffectiveHour,
  }));
}
function cover(ids:string[], rows:{id:string}[]) {
  valid(ids.length>0 && rows.length===ids.length && new Set(rows.map(r=>r.id)).size===ids.length &&
    rows.every(row=>ids.includes(row.id)), '须逐条覆盖所列编号，不可缺项、重复或添加其他编号');
}
function eligible(ctx:RunContext,r:RoundReview) {
  const reviewer=buildAuthContext(ctx.campaign,r.reviewerId,ctx.auth.roster);
  const judge=buildAuthContext(ctx.campaign,r.judgeId,ctx.auth.roster);
  allow(reviewer.gm && !reviewer.host && reviewer.roles.size===1 && judge.gm && r.reviewerId!==r.judgeId);
}
export function reviewedFile(ctx:RunContext,round:RoundWorkFile,trialId:string) {
  const rec=round.trials.find(t=>t.trialId===trialId && t.status==='completed');
  const file=rec && ctx.deps.store.readTrial(round.openingHour,trialId);
  requireState(file && rec && file.frozenOrdersDigest===round.frozenOrders?.digest &&
    digestOf(file.refereeInput)===rec.refereeDigest && computeResultDigest(file.result)===rec.resultDigest,
    '候选记录缺失、已变更或不属于本次冻结');
  return file;
}
export function reviewGet(ctx:RunContext,round:RoundWorkFile) {
  const r=round.review, participantId=ctx.auth.participant.id;
  const role=ctx.auth.host?'host':r?.reviewerId===participantId?'reviewer':r?.judgeId===participantId?'judge':undefined;
  allow(role && ctx.auth.gm);
  const base={role,participantId,openingHour:round.openingHour,version:round.version,phase:round.phase,
    intensityRule:INTENSITY_RULE,
    ...(ctx.auth.host?{participants:roster(ctx)}:{}),orders:orders(round)};
  if (!r) return {...base,stage:'off' as const};
  if (!ctx.auth.host) eligible(ctx,r);
  const reveal=!!r.trialId;
  const history=round.trials.filter(t=>t.status==='completed').map(t=>{
    const file=ctx.deps.store.readTrial(round.openingHour,t.trialId);
    const last=r.trace.filter(row=>row.trialId===t.trialId).at(-1);
    return {trialId:t.trialId,summary:t.summary,diff:t.diff,stage:last?.stage,issues:last?.issues,
      events:file?reviewEvents(file.result.r2 ? file.result : file.refereeInput):[],receipts:t.receipts,resourceConflicts:t.resourceConflicts};
  });
  const current=r.trialId && ctx.deps.store.readTrial(round.openingHour,r.trialId);
  const opening=round.frozenOrders && !round.published ? loadOfficialState(ctx.deps.saveDir) : undefined;
  const source=r.revision && judgeSource(ctx,round,r);
  const r2Revision = source?.rulesVersion === 'R2' && r.stage === 'revision' && r.revision
    ? reviewedFile(ctx,round,r.revision.sourceTrialId).result.r2 : undefined;
  return {...base,stage:r.stage,reviewerId:r.reviewerId,judgeId:r.judgeId,arbitrationUsed:r.arbitrationUsed,
    ...(opening?{openingUnits:Object.values(opening.units).map(({id,name,side,location,personnel,equipment})=>({id,name,side,location,personnel,equipment}))}:{}),
    ...(role==='reviewer'?{}:{guidance:r.guidance}),
    ...(source?{revisionInput:source}:{}),
    ...(r2Revision ? { r2Revision: r2Revision.engagements.filter(event => r.revision?.scope === 'full' || r.revision?.eventIds.includes(event.contest)) } : {}),
    ...(reveal || role==='reviewer'?{blind:r.blind}:{}),
    ...(reveal?{history,trialId:r.trialId,issues:r.issues,revision:r.revision,trace:r.trace,
      intensityRows:current?intensityRows(round,current.result,current.refereeInput):[],
      candidate:current?{events:current.result.events,phases:current.result.phases,...(current.result.r2?{r2:current.result.r2}:{})}:undefined}:{}),
  };
}

function judgeSource(ctx:RunContext,round:RoundWorkFile,r:RoundReview) {
  if (ctx.auth.participant.id!==r.judgeId || !r.revision) return;
  return reviewedFile(ctx,round,r.revision.sourceTrialId).refereeInput;
}

function record(ctx:RunContext,r:RoundReview,action:string) {
  r.trace.push({at:ctx.deps.now(),by:ctx.auth.participant.id,action,stage:r.stage,
    trialId:r.trialId,issues:structuredClone(r.issues),revision:structuredClone(r.revision)});
}
export function requireJudge(ctx:RunContext,round:RoundWorkFile) {
  const r=round.review;
  if (!r) return;
  allow(ctx.auth.participant.id===r.judgeId && ctx.auth.gm);
  requireState(r.blind && r.blind.ordersDigest===round.frozenOrders?.digest && ['draft','revision'].includes(r.stage),
    '须先完成独立盲审封存，已有候选时请先申请重裁');
}
export function submitForReview(ctx:RunContext,round:RoundWorkFile,trial:TrialRecord) {
  const r=round.review;
  if (!r) return;
  r.stage='review';r.trialId=trial.trialId;r.resultDigest=trial.resultDigest;r.issues=[];
  record(ctx,r,'trial');
  delete r.revision;
}
export function requireApproval(ctx:RunContext,round:RoundWorkFile,trialId:string,digest:string) {
  const r=round.review;
  if (!r) return;
  allow(ctx.auth.host || ctx.auth.participant.id===r.judgeId);
  eligible(ctx,r);
  requireState(r.stage==='approved' && r.approvedBy && r.trialId===trialId && r.resultDigest===digest &&
    r.blind && r.blind.ordersDigest===round.frozenOrders?.digest,'当前候选尚未经独审及真人确认');
  const {digest:sealed,...contents}=r.blind;
  requireState(sealed===digestOf(contents),'盲审底稿已改变，禁止签署或发布');
  requireState(buildAuthContext(ctx.campaign,r.approvedBy,ctx.auth.roster).host,'确认人已失去主持权限');
  reviewedFile(ctx,round,trialId);
}

export function reviewAct(ctx:RunContext,input:ReviewInput,round:RoundWorkFile) {
  requireNoPublished(round);
  if (input.expectedVersion!==round.version) throw new RuntimeError('VERSION_CONFLICT','回合版本已变化，请刷新指挥所');
  const parsed=schema.safeParse(input);
  valid(parsed.success,'审裁参数不完整，请检查编号和理由');
  const op=parsed.data, actor=ctx.auth.participant.id;
  const host=ctx.auth.host && ctx.auth.participant.kind==='human';
  if (op.action==='start') {
    allow(host);
    requireState(!round.review && !round.drafts.length && !round.trials.length && !round.signed,'请在建稿及试算前开启独审');
    valid(op.reviewerId!==op.judgeId && [op.reviewerId,op.judgeId].every(id=>roster(ctx).some(p=>p.id===id)),'请指定两名不同的在任裁判');
    round.review={judgeId:op.judgeId,reviewerId:op.reviewerId,guidance:op.guidance,stage:'blind',issues:[],trace:[],arbitrationUsed:false};
  }
  const r=round.review;
  requireState(r,'本轮尚未开启半自动审裁');
  eligible(ctx,r);
  const reviewer=actor===r.reviewerId, judge=actor===r.judgeId;
  if (op.action!=='start') requireState(round.frozenOrders,'请先完成正式命令冻结');
  const stage=(...stages:Stage[])=>requireState(stages.includes(r.stage),'当前审裁阶段不接受此操作');
  switch(op.action){
    case 'start': break;
    case 'seal': {
      allow(reviewer);stage('blind');
      cover(orders(round).map(d=>d.id),op.checks);
      const contents={prediction:op.prediction,checks:op.checks,ordersDigest:round.frozenOrders!.digest};
      r.blind={...contents,digest:digestOf(contents)};r.stage='draft';break;
    }
    case 'review': {
      allow(reviewer);stage('review');
      const file=reviewedFile(ctx,round,r.trialId!);
      const events=reviewEvents(file.result.r2 ? file.result : file.refereeInput);
      valid(new Set(op.issues.map(i=>i.id)).size===op.issues.length && op.issues.every(i=>i.eventId==='round'||events.some(e=>e.id===i.eventId)),'异议编号重复或事件不存在');
      for (const row of intensityRows(round,file.result,file.refereeInput)) {
        if (row.flags.includes(MAJOR_DISAGREEMENT)) valid(op.issues.some(i=>i.eventId===row.eventId),`请为事件 ${row.eventId} 的重大烈度分歧提交异议`);
      }
      r.issues=op.issues;r.stage=r.issues.length?'reply':'ready';break;
    }
    case 'reply':
      allow(judge);stage('reply');cover(r.issues.map(i=>i.id),op.answers);
      for (const a of op.answers) Object.assign(r.issues.find(i=>i.id===a.id)!,a);
      r.stage='recheck';break;
    case 'recheck': {
      allow(reviewer);stage('recheck');cover(r.issues.map(i=>i.id),op.answers);
      for (const a of op.answers) Object.assign(r.issues.find(i=>i.id===a.id)!,a);
      const count=r.issues.filter(i=>i.verdict==='maintain').length;
      r.stage=r.issues.some(i=>i.verdict==='revise')?'revision':!count?'ready':count>3||r.arbitrationUsed?'paused':'arbitration';
      break;
    }
    case 'arbitrate':
      allow(host);stage('arbitration');cover(r.issues.filter(i=>i.verdict==='maintain').map(i=>i.id),op.answers);
      for (const a of op.answers) Object.assign(r.issues.find(i=>i.id===a.id)!,a);
      r.arbitrationUsed=true;
      r.stage=op.answers.some(a=>a.choice==='pause')?'paused':op.answers.some(a=>a.choice==='revise')?'revision':'ready';break;
    case 'revise': {
      allow(host);stage('review','reply','recheck','arbitration','paused','ready','approved','revision');
      const sourceTrialId=op.sourceTrialId ?? r.trialId!;
      const file=reviewedFile(ctx,round,sourceTrialId);
      const events=reviewEvents(file.result.r2 ? file.result : file.refereeInput);
      valid(op.scope==='full'||(op.eventIds.length>0&&op.eventIds.every(id=>events.some(e=>e.id===id))),'局部重裁须指定有效事件');
      if (op.intensityOverrides?.length) validateOverrides(op.scope,op.eventIds,op.intensityOverrides,intensityRows(round,file.result,file.refereeInput));
      r.revision={sourceTrialId,scope:op.scope,eventIds:op.eventIds,reason:op.reason,
        ...(op.intensityOverrides?.length?{intensityOverrides:op.intensityOverrides}:{})};
      r.stage='revision';invalidateSignature(round);delete r.approvedBy;break;
    }
    case 'approve': {
      allow(host);stage('ready');
      const t=round.trials.at(-1);
      requireState(t?.trialId===r.trialId && t?.draftRevisionDigest===draftRevisionDigest(round),'候选已失效');
      reviewedFile(ctx,round,r.trialId!);r.stage='approved';r.approvedBy=actor;break;
    }
  }
  if (r.stage==='revision'&&!r.revision) r.revision={scope:'full',sourceTrialId:r.trialId!,eventIds:[],
    reason:r.issues.filter(i=>i.verdict!=='accept').map(i=>i.note||i.explanation||i.reason).join('\n')};
  record(ctx,r,op.action);
  return {openingHour:round.openingHour,stage:r.stage,version:round.version+1,...(r.trialId?{trialId:r.trialId}:{})};
}
