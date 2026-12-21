const titles = {
  off:'未开启', blind:'独立盲审', draft:'主裁拟稿', review:'揭卷审查', reply:'主裁答辩',
  recheck:'独审复核', arbitration:'等待仲裁', paused:'暂停核查', ready:'等待真人审核',
  revision:'等待重裁', approved:'审核通过',
};
export const stageTitle = stage => titles[stage] ?? stage;
export function add(parent, tag, value = '') {
  const el = document.createElement(tag);
  el.textContent = value;
  parent.append(el);
  return el;
}

const levels = new Map([['low','低烈度'],['normal','一般烈度'],['high','高烈度'],['extreme','绞肉战']]);
export const intensityName = level => levels.get(level) ?? level ?? '未指定';
export function intensityField(parent, title, empty, rule) {
  const select = add(add(parent, 'label', title), 'select');
  select.add(new Option(empty,''));
  for (const [level,label] of levels) select.add(new Option(rule?.multipliers?.[level] ? `${label} ×${rule.multipliers[level]}` : label,level));
  return select;
}

const percent = n => Number.isFinite(n) ? `${Number((100*n).toFixed(2))}%` : '—';
const sides = {blue:'北约',red:'华约',attacker:'攻方',defender:'守方'};
export function showIntensity(parent, rows) {
  if (!rows?.length) return;
  const group = add(parent,'details');
  group.open=true;
  add(group,'summary',`战斗烈度与人员损失 · ${rows.length} 段`);
  for (const r of rows) {
    const block=add(group,'div');
    block.className='rd-intensity';
    block.dataset.level=r.level;
    add(block,'b',`${r.eventId} · ${r.segmentId}　${intensityName(r.level)} ×${r.multiplier ?? '—'}`);
    const source = ({segment:'本段指定',engagement:'沿用整场',judge:'主裁',host:'主持人',default:'默认',legacy:'旧版',override:'主持人指定'})[r.source] ?? r.source;
    add(block,'p',[source,r.reason].filter(Boolean).join(' · '));
    if (r.suggestedLevels?.length) add(block,'small',`独审预判　${r.suggestedLevels.map(intensityName).join(' / ')}`);
    const table=add(block,'table');
    const head=add(add(table,'thead'),'tr');
    for (const title of ['阵营','基础率','最终率','烈度修正前','最终减员']) add(head,'th',title);
    const body=add(table,'tbody');
    for (const s of r.sides ?? []) {
      const row=add(body,'tr');
      for (const value of [sides[s.side] ?? s.side,percent(s.rate),percent(s.factor),s.baselinePersonnel,s.personnel]) add(row,'td',value ?? '—');
    }
    if (r.flags?.length) add(block,'p',r.flags.join(' · ')).className='rd-warning';
  }
}

function changes(parent, rows, label, describe) {
  if (!rows?.length) return;
  const group = add(parent, 'details');
  add(group, 'summary', `${label} · ${rows.length}`);
  for (const row of rows) add(group, 'p', describe(row));
}

function delta(row) {
  if (row.added || row.removed) return `${row.unitId} · ${row.added ? '加入' : '撤出'}`;
  const {before, after} = row;
  const fields = [];
  if (before.personnel !== after.personnel) fields.push(`人员 ${before.personnel} → ${after.personnel}`);
  const models = new Set([...Object.keys(before.equipment || {}), ...Object.keys(after.equipment || {})]);
  for (const model of models) {
    const a = before.equipment?.[model] ?? 0, b = after.equipment?.[model] ?? 0;
    if (a !== b) fields.push(`${model} ${a} → ${b}`);
  }
  return `${row.unitId} · ${fields.join('，') || '状态变化'}`;
}

const pairs = values => Object.entries(values ?? {}).map(([k,v]) => `${k} ${v}`).join(' · ') || '无';
function diff(parent, d) {
  add(parent, 'small', `相对 ${d.previousTrialId}　事件变化 ${d.eventCountDelta}　情报变化 ${d.intelligenceReportDelta}`);
  changes(parent, d.phaseChanges, '阶段', r => `${r.phase}\n${pairs(r.before)} → ${pairs(r.after)}\n新增 ${r.added.join('、') || '无'}　移除 ${r.removed.join('、') || '无'}`);
  changes(parent, d.unitChanges, '兵力与装备', delta);
  const base = obj => obj ? `${obj.status} / ${obj.repairHoursRemaining} h` : '无';
  changes(parent, d.airbaseChanges, '机场', r => `${r.airbaseId}　${base(r.before)} → ${base(r.after)}`);
  changes(parent, d.receiptChanges, '行动回执', r => `${r.actionId}　${r.before?.status ?? '无'} → ${r.after?.status ?? '无'} ${r.after?.reason || ''}`);
  changes(parent, d.resourceChanges, '资源', r => {
    const summary = values => pairs(values?.totals ?? values);
    return `${r.phase ?? ''} ${r.resource}\n${summary(r.before)} → ${summary(r.after)}`;
  });
}

function candidateDetail(parent, candidate) {
  const stages = {'3A':'航空', '3B':'地面', '3C':'打击与设施'};
  const fields = {shares:'航空份额',movements:'移动',engagements:'交战',losses:'损失',strikes:'打击',facilityDamages:'设施损伤',events:'事件',
    personnel:'人员',equipment:'装备',unitId:'单位',targetAirbaseId:'机场',startHour:'开始时间',endHour:'结束时间',dice:'骰点',
    attacker:'攻方', defender:'守方', attackerUnit:'攻方单位', defenderUnit:'守方单位',lossSegments:'损失分段'};
  // Only expand the chosen fields. A trial can contain thousands of inventory entries.
  function append(box,key,value) {
    if (['guidance','privateGuidance'].includes(key)) return;
    const title = fields[key] ?? key;
    if (value===null || typeof value!=='object') {
      add(box,'p',`${title}　${value ?? '—'}`);
      return;
    }
    const details = add(box,'details');
    const count = Array.isArray(value) ? ` · ${value.length}` : '';
    add(details,'summary',title+count);
    details.ontoggle = () => {
      if (!details.open) return;
      details.ontoggle=null;
      for (const [k,v] of Object.entries(value)) {
        const name = Array.isArray(value) ? v?.eventId ?? v?.id ?? v?.unitId ?? v?.shareId ?? `第 ${Number(k)+1} 项` : k;
        append(details,name,v);
      }
    };
  }
  for (const phase of candidate.phases ?? []) append(parent,`${phase.phase} ${stages[phase.phase] ?? ''}`,phase.outcome ?? phase);
  append(parent,'事件时间线',candidate.events ?? []);
}

export function showHistory(parent, view) {
  if (!view.history?.length) return;
  add(parent, 'h4', '候选与版本差异');
  for (const [i, trial] of [...view.history.entries()].reverse()) {
    const box = add(parent, 'details');
    const current = view.trialId === trial.trialId;
    box.open = current;
    add(box, 'summary', `V${i+1}　${trial.trialId}　${current ? '当前' : ''} ${stageTitle(trial.stage) || ''}`);
    const summary = trial.summary;
    if (summary) add(box,'p', `事件 ${summary.events}　部队 ${summary.unitCount}　机场 ${summary.airbaseCount}　回执 ${summary.receiptCount}`);
    if (current && view.candidate) candidateDetail(box,view.candidate);
    changes(box,trial.events,'可重裁事件',e=>e.label || e.id);
    changes(box,trial.receipts,'原令回执',r=>`${r.actionId} · ${r.status} ${r.reason ?? ''}`);
    changes(box,trial.resourceConflicts,'资源冲突',String);
    if (trial.diff) diff(box, trial.diff);
    if (trial.issues?.length) showIssues(box, trial.issues);
  }
}

const verdicts = {accept:'接受解释', revise:'要求修订', maintain:'维持异议'};
const choices = {judge:'接受主裁', revise:'退回重裁', pause:'暂停核查'};
export function showIssues(parent, issues = []) {
  for (const issue of issues) {
    add(parent,'h4',`${issue.id} · ${issue.eventId === 'round' ? '整轮' : issue.eventId}`);
    add(parent,'p',issue.reason);
    if (issue.reply) add(parent,'p',`答辩　${issue.reply}`);
    if (issue.verdict) add(parent,'p',`复核　${verdicts[issue.verdict]} · ${issue.explanation}`);
    if (issue.choice) add(parent,'p',`仲裁　${choices[issue.choice]} ${issue.note ?? ''}`);
  }
}
