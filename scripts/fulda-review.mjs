import { loadCombatManifest } from '../dist/src/storage/combat-resources.js';
import { haversineKm } from '../dist/src/intelligence/contact.js';
import { digestOf } from '../dist/src/storage/digest.js';
import { rules } from './fulda-brief.mjs';

// 只生成建议；候选和确认均由应用服务记录。不得将缺项直接当作 DM 已批准的参数。
export function supplement(context, stage, draft) {
  const fixes = [], candidate = structuredClone(draft);
  const units = new Map(context.units.map(u => [u.id,u]));
  const {openingHour,decisionHour,targetHour}=context;

  if (stage === 'recon') {
    if (candidate.actions || !['none','recon'].includes(candidate.kind)) throw Error('RECON_ONLY');
    if (candidate.kind === 'none') return { candidate, fixes };
    let observer = units.get(candidate.force?.unitIds?.[0]);
    if (!observer && candidate.area?.center) {
      const distance = u => haversineKm(u.location, candidate.area.center);
      observer = [...units.values()].filter(u=>u.personnel>0).sort((a,b)=>distance(a)-distance(b))[0];
      if (observer) {
        candidate.force = { unitIds:[observer.id] };
        fixes.push('初稿观察单位编号无法匹配本席部队，建议改由距申请中心最近的可用单位观察，请核对。');
      }
    }
    if (!observer || candidate.method !== 'point-observation') throw Error('OBSERVER_REQUIRED');
    const limit = rules.observationKm[candidate.method];
    const area = candidate.area;
    if (area?.kind !== 'circle' || !area.center) throw Error('CIRCLE_REQUIRED');
    const distance = haversineKm(observer.location, area.center);
    if (!Number.isFinite(distance)) throw Error('CIRCLE_REQUIRED');
    if (!(area.radiusKm > 0) || distance + area.radiusKm > limit) {
      if (distance >= limit) area.center = observer.location;
      area.radiusKm = Math.min(area.radiusKm > 0 ? area.radiusKm : 4,limit - haversineKm(observer.location,area.center));
      fixes.push('按观察单位原地可达范围修订申请圆心或半径，请核对。');
    }
    candidate.constraints = { ...candidate.constraints, startHour:openingHour, endHour:decisionHour,returnRequired:true };
  } else {
    if (candidate.kind === 'hold') return { candidate, fixes };
    if (candidate.kind !== 'command' || !candidate.actions?.length) throw Error('ORDER_REQUIRED');
    const targets = new Set();
    for (const a of candidate.actions) {
      const ids = a.targetUnitIds ?? [a.targetUnit];
      for (const id of ids) {
        if (!units.has(id) || targets.has(id)) throw Error('CHECK_TARGETS');
        targets.add(id);
      }
      const p = a.parameters ??= {};
      if (a.startHour == null || a.endHour == null) fixes.push(`${a.actionId} 缺少执行时刻，建议从 H+${a.startHour ?? decisionHour} 到 H+${a.endHour ?? targetHour}`);
      a.startHour ??= decisionHour; a.endHour ??= targetHour;
      if (a.startHour < decisionHour || a.endHour > targetHour || a.endHour <= a.startHour) throw Error('CHECK_TIME');
      if (a.type !== 'move') continue;
      if (ids.length!==1 || !(p.destination || p.to || p.routeLaneIds?.length)) throw Error('CHECK_MOVEMENT');
    }
    if (candidate.units?.some(id=>!targets.has(id))) throw Error('UNTASKED_UNIT');
    candidate.units = [...targets];
  }
  return { candidate, fixes };
}

export function defaultRequests(candidate) {
  return (candidate.actions ?? []).flatMap(({actionId,parameters:p={}})=>{
    const fields=[];
    if (p.engagementAuthorization == null) fields.push('engagementAuthorization');
    if (!p.tacticSelection && (!p.tacticBinding || p.tacticBinding.source==='balanced')) fields.push('preset');
    return fields.length ? [{actionId,fields}] : [];
  });
}

export function applyDefaults(candidate,defaults,availablePresets) {
  const requests=defaultRequests(candidate);
  if (!requests.length) return [];
  if (!Array.isArray(defaults) || defaults.length!==requests.length) throw Error('GA_DEFAULTS_INCOMPLETE');
  const changes=requests.map(({actionId,fields})=>{
    const row=defaults.find(d=>d?.actionId===actionId);
    if (!row || typeof row.reason!=='string' || !row.reason.trim()) throw Error('GA_REASON_REQUIRED');
    const patch={};
    if (fields.includes('engagementAuthorization')) {
      if (!['avoid','self-defense','active'].includes(row.engagementAuthorization)) throw Error('GA_AUTHORIZATION_REQUIRED');
      patch.engagementAuthorization=row.engagementAuthorization;
    }
    if (fields.includes('preset')) {
      if (!availablePresets.includes(row.preset)) throw Error('GA_PRESET_REQUIRED');
      patch.tacticSelection={preset:row.preset};
    }
    return {actionId,patch,reason:row.reason};
  });
  return changes.map(({actionId,patch,reason})=>{
    const p=candidate.actions.find(a=>a.actionId===actionId).parameters ??= {};
    if(patch.tacticSelection) delete p.tacticBinding;
    Object.assign(p,patch);
    return `${actionId} · GA 补全 ${[patch.engagementAuthorization,patch.tacticSelection?.preset].filter(Boolean).join(' / ')}：${reason}`;
  });
}

export async function review(env,context,stage,initial,ask) {
  const {runtime,dm,ga,round} = env, seat = context.seat, actor = dm(seat), assistant = ga(seat);
  const {openingHour}=context;
  const key = `${openingHour ? `H${openingHour}-` : ''}${stage}-${seat}`;
  const existing = Object.values(round().commandInterpretations ?? {}).find(i=>i.stage===stage && i.seat===seat);
  if (existing?.status === 'confirmed') return;
  const {intentId} = existing ?? await runtime.submitCommandIntent(actor,{operationId:`draft-${key}`,stage,seat,candidate:initial});
  const current = () => runtime.getCommandIntent(actor,{intentId,openingHour});
  for (;;) {
    const intent = current(), expectedVersion = intent.currentVersion, contentDigest = intent.contentDigest;
    const binding = {intentId,expectedVersion,contentDigest};
    const raw = intent.versions.find(v=>v.version===expectedVersion).candidate;
    const {candidate,fixes} = supplement(context,stage,raw);
    const visible = c => {
      const value = Object.fromEntries(Object.entries(c).filter(([k])=>!['id','campaignId','turn','seat','version','preparedBy','requestedAtHour'].includes(k)));
      if (value.kind === 'recon' && value.force) {
        value.force = {unitIds:value.force.unitIds};
        value.constraints = {startHour:value.constraints?.startHour,endHour:value.constraints?.endHour};
      }
      return value;
    };
    const requests=stage==='orders'?defaultRequests(candidate):[];
    const availablePresets=requests.length?loadCombatManifest(env.saveDir,env.state.combatRules).rules.tactics.presets.map(p=>p.id):[];
    const payload={context,raw:visible(raw),candidate:visible(candidate),fixes,...(requests.length?{defaultRequests:requests,availablePresets}:{})};
    let opinion = await ask(seat,stage,'ga',payload);
    if(requests.length) {
      try { fixes.push(...applyDefaults(candidate,opinion.defaults,availablePresets)); }
      catch(error) {
        if(!error.message.startsWith('GA_')) throw error;
        opinion=await ask(seat,stage,'ga',{...payload,validationError:error.message});
        fixes.push(...applyDefaults(candidate,opinion.defaults,availablePresets));
      }
    }
    if (!opinion.question || !Array.isArray(opinion.findings)) throw Error('GA_REVIEW_MISSING');
    // 每个席位使用独立的审核实例，避免并行审核交叉传递建议。
    const service = new runtime.constructor({saveDir:env.saveDir,authorityRoot:env.authorityRoot,assessmentModel:{name:'fulda-game-assistant',assess(input){
      if (input.contentDigest!==contentDigest || input.seat!==seat) throw Error('STALE_REVIEW');
      return {findings:[...opinion.findings,...fixes.map(message=>({code:'GA_PROPOSAL',message})),{code:'DM_CONFIRMATION',message:opinion.question}],
        ...(digestOf(raw)!==digestOf(candidate)?{suggestedCandidate:candidate}:{})};
    }}});
    const assessment = await service.assessCommandIntent(assistant,{operationId:`review-${key}-${expectedVersion}`,...binding});
    if (assessment.status!=='completed') throw Error(assessment.errorCode ?? 'GA_FAILED');
    if (assessment.suggestedCandidate) service.adoptCommandIntent(assistant,{operationId:`adopt-${key}-${expectedVersion}`,...binding,assessmentId:assessment.assessmentId});
    const updated = current(), version = updated.currentVersion, proposal = updated.versions.find(v=>v.version===version);
    const preview = runtime.previewCommand(actor,{intentId,openingHour});
    const missing = [...new Set(preview.missing??[])].filter(c=>!['RECON_PENDING_RULING','COMPLEX_ACTION_PENDING_RULING'].includes(c));
    const blocked = preview.errors.length || missing.length || assessment.findings.some(x=>x.severity==='critical');
    const answer = await ask(seat,stage,'confirmation',{context,candidate:visible(proposal.candidate),version,
      findings:assessment.findings,missing,errors:preview.errors.map(e=>e.code),blocked:!!blocked});
    if (answer.accept===true && answer.version===version && !blocked) {
      runtime.confirmCommandIntent(actor,{operationId:`ok-${key}-${version}`,intentId,expectedVersion:version,intentVersion:version,contentDigest:proposal.contentDigest});
      console.log(key,'经GA审核、DM确认',version,'补全',fixes.length); return;
    }
    if (!answer.candidate || digestOf(visible(answer.candidate))===digestOf(visible(proposal.candidate))) throw Error('DM_REVISION_REQUIRED');
    await runtime.updateCommandIntent(actor,{operationId:`revise-${key}-${version}`,intentId,expectedVersion:version,candidate:answer.candidate});
  }
}
