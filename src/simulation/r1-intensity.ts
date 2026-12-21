import { z } from 'zod';
import { TrialError } from './errors.js';
import { roundHalfEven } from './r1-time.js';
import type { EngagementInput, RefereeInput } from './types.js';
import type { R1EngagementSegmentInput } from './r1-types.js';

export const INTENSITY_LEVELS = ['low','normal','high','extreme'] as const;
export const INTENSITY_RULE = {
  version:'intensity-1',
  multipliers:{low:1,normal:1.15,high:1.4,extreme:1.7},
  instructions:[
    'R1 地面交战先依据双方原令与实际接触过程判断烈度，再计算损失。每场或每段给出 intensity: {level,reason}，双方共享。',
    'low 短暂有限接触，normal 一般交战，high 持续争夺且有实际接续，extreme 多批次反复争夺且持续消耗。说明证据与不确定性。',
    '双方分别填写实际暴露量、未含烈度的基础率和具名独立修正。交战时长、接续批次、支援和骰点不得再作为烈度倍率叠加。',
    '只在实际投入或争夺状态变化时分段。续段读剩余量。不得按期望总伤亡选档、重复掷骰或将整师自动视为参战。',
  ],
} as const;

const input = z.strictObject({level:z.enum(INTENSITY_LEVELS),reason:z.string().trim().min(1).max(1000)});
export type IntensityInput = z.infer<typeof input>;
type Modifiers = R1EngagementSegmentInput['attackerModifiers'];

function invalid(reason:string):never {
  throw new TrialError('INVALID_REFEREE_INPUT','3B',reason);
}

// New adjudications must be assessed by the judge. Historical replays go
// directly through the engine and retain their recorded input format.
export function checkTrialIntensity(referee:RefereeInput) {
  const r1=referee.rulesVersion !== undefined || referee.r1?.rulesVersion !== undefined;
  for (const e of referee.ground.engagements) {
    const parts=e.segments?.length?e.segments:[e];
    const supplied=e.intensity!==undefined || parts.some(p=>p.intensity!==undefined);
    if (supplied && !r1) invalid('烈度只适用于 R1 地面分段结算');
    if (!r1 || supplied || e.noLoss) continue;
    if (e.baseLossRate!==undefined || e.attackerLossRate!==undefined || e.defenderLossRate!==undefined || e.segments?.length) {
      throw new TrialError('NEEDS_RULING','3B',`请主裁对 ${e.id} 独立判定烈度并说明依据`,{missing:[`engagements.${e.id}.intensity`]});
    }
  }
}

export function validateIntensity(e:EngagementInput) {
  const segments=e.segments?.length ? e.segments : [e];
  const seen=new Set<string>();
  for (const [i,s] of segments.entries()) {
    const key=('segmentId' in s ? s.segmentId : undefined) ?? `${e.id}:seg-${i+1}`;
    if (typeof key!=='string'||!key.trim()||seen.has(key)) invalid('烈度分段须有唯一编号');
    seen.add(key);
  }
  if (e.intensity===undefined && !segments.some(s=>s.intensity!==undefined)) return;
  if (e.noLoss || e.attackerLoss || e.defenderLoss) invalid('零损失或直接指定战损的交战不能再附加烈度');
  if (e.intensity!==undefined && !input.safeParse(e.intensity).success) invalid('交战烈度需要有效档位和理由，倍率由引擎计算');
  for (const s of segments) {
    if (!input.safeParse(s.intensity===undefined?e.intensity:s.intensity).success) invalid('每一段都须给出烈度和理由或继承整场判定');
    if (!(s.attackerExposure ?? e.attackerExposure ?? e.attackerForce) || !(s.defenderExposure ?? e.defenderExposure ?? e.defenderForce)) {
      throw new TrialError('NEEDS_RULING','3B','烈度裁定须明确双方实际参战量',{missing:[`engagements.${e.id}.exposure`]});
    }
  }
}

// A named modifier has one owner within a side/segment. Old anonymous arrays
// remain readable for historical trials that predate the intensity feature.
function checkSources(base:Modifiers, segment:Modifiers, active:boolean) {
  const names=new Set<string>();
  for (const mods of [base,segment]) {
    if (mods===undefined) continue;
    if (!mods || typeof mods!=='object') invalid('损失修正格式无效');
    if (Array.isArray(mods)) {
      if (active && mods.length) invalid('启用烈度时请为每个独立损失修正指定来源');
      continue;
    }
    for (const raw of Object.keys(mods)) {
      const key=raw.normalize('NFKC').toLowerCase().replace(/[\s_.:-]+/g,'');
      if (!key || names.has(key)) invalid('同一损失来源不能同时用于整场和分段');
      if (active && /intensity|severity|tempo|dice|duration|reinforcement|support|烈度|强度|骰|时长|续战|支援|接替|批次/.test(key)) {
        invalid('损失修正与烈度依据或骰点重复，请移除重复来源');
      }
      names.add(key);
    }
  }
}

export function lossFactor(e:EngagementInput,s:R1EngagementSegmentInput, base:Modifiers, segment:Modifiers,
  rate:number, modifiers:number, dice:number, people:number) {
  const decision=s.intensity ?? e.intensity;
  checkSources(base,segment,!!decision);
  const multiplier=decision?INTENSITY_RULE.multipliers[decision.level]:1;
  const baseline=rate*modifiers*dice;
  const factor=baseline*multiplier;
  if (!Number.isFinite(factor)||factor<0||factor>1+1e-12) {
    throw new TrialError('INVALID_LOSS','3B',`交战 ${e.id} 合并损失率超出 0–100%，请复核基础率和修正来源`,
      {details:{engagementId:e.id,rate,modifiers,dice,multiplier,factor}});
  }
  const flags:string[]=[];
  if (decision?.level==='low' && (e.ongoing || e.alreadyInProgress || s.endHour-s.startHour>=2)) flags.push('持续接触判低烈度，请复核后续批次');
  if (decision?.level==='extreme' && s.endHour-s.startHour<1) flags.push('短时绞肉战，请核查判据');
  if (factor>=.5) flags.push('单段损失率达到一半，请复核暴露量和倍率');
  return {factor:Math.min(factor,1),intensity:decision?{
    version:INTENSITY_RULE.version,level:decision.level,reason:decision.reason.trim(),
    source:s.intensity?'segment':'engagement',multiplier,baselinePersonnel:roundHalfEven(people*baseline),
    factor:Math.min(factor,1),flags,
  }:undefined};
}
