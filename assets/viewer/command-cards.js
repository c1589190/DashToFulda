import { seatName, sideName } from './intel-detail.js';

export const seatLabel = seat => `${sideName(seat.split(':')[0])} ${seatName(seat) ?? seat}`;
export const status = { confirmed: '本席 DM 已确认（正式发布前）', awaiting_confirmation: '等待本席 DM 确认',
  needs_clarification: '待澄清', frozen: '已冻结', returned: '已退回', withdrawn: '已撤回' };
const kinds = { natural: '自然语言', structured: '结构化直交', combined: '原话与候选', legacy: '旧档 · 来源不明' };
const sources = { gm_agent: 'GM Agent 代录', ga: 'GA 代录', dm_agent: 'DM Agent', dm: 'DM 本人', host: '主推代录', gm: 'GM 代录' };
const actions = { move: '机动', attack: '攻击', hold: '待命', defend: '防御', recon: '侦察', transfer: '转隶', request: '申请',
  delay: '迟滞', redeploy: '重新部署', none: '不执行侦察', cap: '制空', 'close-support': '近援', 'independent-strike': '独立打击' };
export function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
}
export function button(text, cls, fn) {
  const node = el('button', text, cls);
  node.onclick = fn;
  return node;
}
function details(title, content) {
  const box = el('details');
  box.append(el('summary', title), el('pre', JSON.stringify(content, null, 2)));
  return box;
}
const coord = point => `${point.lon.toFixed(3)}° E  ${point.lat.toFixed(3)}° N`;
function describe(candidate, locate) {
  const box = el('div', '', 'command-formatted');
  if (!candidate) { box.append(el('p', '尚无结构化候选')); return box; }
  box.dataset.formattedCommand = JSON.stringify(candidate);
  box.append(el('strong', actions[candidate.publicIntent] ?? actions[candidate.kind] ?? candidate.publicIntent ?? candidate.kind),
    el('small', candidate.id));
  if (candidate.text) box.append(el('p', candidate.text));
  const rows = candidate.actions?.length ? candidate.actions : [candidate];
  for (const [index, row] of rows.entries()) {
    const line = el('div', '', 'action-row');
    const params = row.parameters ?? {};
    const target = params.to ?? params.destination ?? params.targetPosition ?? params.route?.at?.(-1);
    if (row.type) line.append(el('b', `${index + 1} · ${actions[row.type] ?? row.type}  ${row.actionId ?? ''}`));
    for (const unit of row.units ?? row.targetUnitIds ?? candidate.units ?? []) line.append(button(`⌖ ${unit}`, 'locate', () => locate(unit)));
    if (Number.isFinite(target?.lon) && Number.isFinite(target?.lat)) line.append(button(`目标 ${coord(target)}`, 'locate', () => locate(null, target)));
    for (const [name, value] of [['目标', row.targetId ?? row.targetUnit], ['条件', row.conditions ?? row.condition ?? params.condition],
      ['时序', row.timing ?? params.timing], ['速度 km/h', params.baseSpeedKmPerHour], ['地形', params.terrain]]) {
      if (value != null) line.append(el('small', `${name} · ${typeof value === 'object' ? JSON.stringify(value) : value}`));
    }
    if (line.childNodes.length) box.append(line);
  }
  for (const task of candidate.airOrders ?? []) box.append(button(`✈ ${task.baseId} · ${actions[task.mission] ?? task.mission} ${task.sorties} 架次`, 'locate', () => locate(task.baseId)));
  for (const [name, hour] of [['决策', candidate.decisionHour], ['最早生效', candidate.earliestEffectiveHour]]) if (hour != null) box.append(el('small', `${name} H+${hour}`));
  box.append(details('完整候选 JSON', candidate));
  return box;
}
function changes(previous, version) {
  const diff = el('div', '', 'review-diff');
  if (!previous) return diff;
  const keyed = v => new Map((v.candidate?.actions ?? []).map(a => [a.actionId, a]));
  const from = keyed(previous), to = keyed(version);
  const changes = [];
  if (previous.originalText !== version.originalText) changes.push('原话修改');
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    if (JSON.stringify(from.get(key)) !== JSON.stringify(to.get(key))) changes.push(`${!from.has(key) ? '新增' : !to.has(key) ? '删除' : '修改'} ${key}`);
  }
  if (!changes.length && JSON.stringify(previous.candidate) !== JSON.stringify(version.candidate)) changes.push('候选参数修改');
  diff.textContent = `相较 v${previous.version} · ${changes.join(' / ') || '行动无变化'}`;
  return diff;
}
export function card(intent, selected, options) {
  const root = el('article', '', 'command-intent');
  const versions = intent.versions?.length ? intent.versions : [{ ...intent, version: intent.currentVersion }];
  const v = versions.find(item => item.version === selected) ?? versions.at(-1);
  const current = v.version === intent.currentVersion;
  const state = current ? intent.status : v.status;
  Object.assign(root.dataset, { seat: intent.seat, intentId: intent.intentId, status: state, version: v.version, source: v.source ?? 'legacy' });
  const head = el('div', '', 'intent-head');
  head.append(el('b', seatLabel(intent.seat)), el('span', status[state] ?? state, 'badge'));
  const tabs = el('div', '', 'version-list');
  for (const item of versions) {
    const tab = button(`v${item.version}`, 'version-btn', () => options.select(item.version));
    tab.dataset.version = item.version;
    tab.setAttribute('aria-pressed', item === v);
    tabs.append(tab);
  }
  tabs.append(el('small', `${sources[v.source] ?? '来源不明'} · ${kinds[v.inputKind] ?? kinds.legacy}`));
  const original = el('div', '', 'command-original');
  original.append(el('strong', '决策原话'), el('p', v.originalText || (v.inputKind === 'structured' ? '结构化直交，未附原话' : '未保存原话')));
  if (v.originalText) original.dataset.originalText = v.originalText;
  if (v.inputCandidate) original.append(details('提交时的 JSON', v.inputCandidate));
  const pair = el('div', '', 'command-pair');
  pair.append(original, describe(v.candidate, options.locate));
  root.append(head, tabs, changes(versions[versions.indexOf(v) - 1], v), pair);
  const translation = v.translation?.errorCode ?? ({ ok: '翻译完成', failed: '翻译失败', skipped: '未翻译' })[v.translation?.status] ?? '无翻译记录';
  const validation = v.validationErrorCode ?? (v.intakeId ? '程序校验通过' : '无有效收单');
  root.append(el('small', `${translation} · ${validation}${current && intent.intakeStatus ? ` · 收单 ${status[intent.intakeStatus] ?? intent.intakeStatus}` : ''}`));
  for (const q of v.openQuestions ?? []) root.append(el('p', q.text ?? q, 'review-warning'));
  const reviews = v.assessments ?? (current ? intent.assessments : []) ?? [];
  if (!reviews.length) root.append(el('small', '本版暂无语义审核'));
  for (const review of reviews) {
    root.append(el('b', `语义审核 · ${review.reviewer.role.toUpperCase()} · ${review.errorCode ?? (review.findings.length ? `${review.findings.length} 项意见` : '无异议')}`));
    for (const f of review.findings) root.append(el('p', [f.actionId, f.message, f.basis].filter(Boolean).join(' · '), 'review-warning'));
    if (review.suggestedCandidate) root.append(details('审核建议 JSON', review.suggestedCandidate));
  }
  const preview = el('section', '', 'command-preview');
  const run = button('预演本条', 'preview-run', () => options.run(intent, v, preview));
  run.disabled = !current || !options.live || Boolean(intent.previewUnavailable);
  preview.append(run, el('small', run.disabled ? '历史记录只读，无法重算' : '未发布预演 · 按需计算'));
  root.append(preview);
  return root;
}
export function resultPanel(result, locate) {
  const panel = el('section', '', 'preview-result');
  const name = { ready: '已投影', pending_ruling: '复杂行动待裁判', needs_clarification: '待澄清', invalid: '无效候选' };
  panel.append(el('b', `未发布预演 · ${name[result.status] ?? result.status}`), el('small', result.summary),
    el('small', '兵牌 正式位置　━▶ 本轮推进　▣ 预计终点　┄○ 最终目标'));
  for (const item of result.unitPositions) {
    const row = el('div', '', 'action-row');
    row.append(button(item.name ?? item.unitId, 'locate', () => locate(null, item.before)),
      button(`预计 ${item.distanceKm ?? 0} km`, 'locate', () => locate(null, item.after)));
    if (item.target) {
      row.append(button(`目标 · 余 ${item.remainingKm ?? '未知'} km`, 'locate', () => locate(null, item.target)),
        button('查看全程', 'locate-route', () => locate(null, null, [item.before, item.after, ...(item.plannedRoute ?? []), item.target])));
    }
    panel.append(row);
  }
  for (const task of result.airTasks) panel.append(button(`✈ ${task.baseId} · ${task.mission} ${task.sorties} 架次`, 'locate', () => locate(task.baseId, task.baseLocation)));
  for (const area of result.contactAreas) panel.append(button(`接触候选 · ${area.distanceKm} km`, 'locate', () => locate(null, area.site)));
  for (const [title, list] of [['冲突', result.conflicts], ['警告', result.warnings], ['错误', result.errors]]) {
    for (const item of list ?? []) {
      const row = el('p', `${title} ${item.code} · ${item.message}`, 'review-warning');
      for (const seat of item.seats ?? []) row.append(el('small', seatLabel(seat)));
      if (item.intentIds?.length) row.append(el('small', item.intentIds.join(' / ')));
      if (item.unitId) row.append(button(item.unitId, 'locate', () => locate(item.unitId)));
      panel.append(row);
    }
  }
  if (result.missing?.length) panel.append(el('small', `缺项 · ${result.missing.join('、')}`));
  if (result.excluded?.length) panel.append(details(`未纳入 ${result.excluded.length} 条`, result.excluded));
  return panel;
}
