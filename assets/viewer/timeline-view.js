export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
export const short = id => id?.slice(-7) || '—';
export const hour = h => `H+${h}`;
export const kind = n => ({ opening: '开局', round: '结算', correction: '更正' })[n.kind];
export const label = n => `${hour(n.hour)} ${kind(n)} · ${short(n.nodeId)}`;
export const name = b => b.name === '正式线' && !b.isFormal ? '原正式线' : (b.name || b.branchId || '未命名分支');
export const option = (id, text, selected = false) => `<option value="${esc(id)}" ${selected ? 'selected' : ''}>${esc(text)}</option>`;
export const morale = { 'very-high': '极高', high: '高', medium: '中', low: '低', 'very-low': '极低', collapse: '崩溃' };
const fields = { morale: '士气', location: '位置', personnel: '人员', equipment: '装备', losses: '损失', status: '状态',
  'unit.morale': '士气', 'unit.position': '位置', 'unit.personnel': '人员', 'unit.equipment': '装备',
  'deployment.combatPower': '六维战力裁定', 'combatPower.selection': '规则战力与采用值',
  'unit.losses': '累计损失', 'airbase.status': '机场状态', 'intel.report.status': '情报状态' };
export const field = key => Object.hasOwn(fields, key) ? fields[key] : key;
export function value(v) {
  if (v == null) return '—';
  if (typeof v === 'string' && Object.hasOwn(morale, v)) return morale[v];
  if (typeof v !== 'object') return String(v);
  if (Number.isFinite(v.lon) && Number.isFinite(v.lat)) return `${v.lon.toFixed(4)}° E / ${v.lat.toFixed(4)}° N`;
  if (Number.isFinite(v.personnel) && v.equipment) return [`${v.personnel} 人`, ...Object.entries(v.equipment).map(([key,count]) => key === 'tank' ? `${count} 辆坦克` : `${key} × ${count}`)].join(' · ');
  return JSON.stringify(v);
}
export const row = (title, before, after) => `<div class="tl-row"><b>${esc(title)}</b><span>${esc(value(before))}</span><span>${esc(value(after))}</span></div>`;
export const rowsHead = `<div class="tl-row tl-muted"><span>对象 / 字段</span><span>原值</span><span>新值</span></div>`;
export const changes = list => rowsHead + list.map(c => row(`${c.target.unitId || c.target.deploymentId || c.target.airbaseId || c.target.reportId} · ${field(c.target.kind)} ${c.target.model || ''}`, c.before ?? c.expectedValue, c.after ?? c.newValue)).join('');
export const bind = b => ({ branchId: b.branchId, expectedVersion: b.revision, expectedHeadNodeId: b.headNodeId });

export function lineage(data, branch) {
  const path = [], seen = new Set();
  let id = branch.headNodeId;
  while (id) {
    const n = data.map.get(id);
    if (!n || seen.has(id)) throw Error('节点链有缺口，请刷新后核对存档');
    path.push(n); seen.add(id); id = n.parentId;
  }
  return path.reverse();
}

export const retired = branch => !branch.isFormal && !!branch.supersededAt && !branch.activeReplayId;

export function drawTree(ctx) {
  const { data, b, n, body } = ctx;
  // 每个时刻占一列，同刻的连续更正共用额外列，保持各线后续时刻对齐。
  const lanes = data.branches.filter(branch => ctx.history || !retired(branch)).map(branch => {
    const path = lineage(data,branch);
    return {branch, path:ctx.history ? path : path.filter((item,i) => item.hour !== path[i+1]?.hour)};
  });
  const widths = new Map();
  for (const {path} of lanes) {
    const counts = new Map();
    for (const node of path) {
      const count = (counts.get(node.hour) || 0) + 1;
      counts.set(node.hour,count); widths.set(node.hour,Math.max(count,widths.get(node.hour) || 0));
    }
  }
  // 侦察发布只供复盘，不冒充可编辑或分叉的正式存档节点。
  const reconAt = new Map();
  let latestRecon;
  const formal = lanes.find(lane => lane.branch.isFormal)?.path ?? [];
  for (const [index, recon] of (ctx.recons ?? []).entries()) {
    const commit = formal.find((item,i) => item.hour === recon.closing && item.kind !== 'correction' &&
      (!recon.commit || item.nodeId === recon.commit) && formal[i-1]?.hour === recon.opening);
    if (!commit) {
      if(recon.closing===undefined && formal.at(-1)?.hour===recon.opening){
        widths.set(recon.hour,1);latestRecon={index,hour:recon.hour};
      }
      continue;
    }
    widths.set(recon.hour,1);
    reconAt.set(commit.nodeId,{index,hour:recon.hour});
  }
  const cols = new Map(); let size = 0;
  for (const time of [...widths.keys()].sort((a,b) => a-b)) { cols.set(time,++size); size += widths.get(time)-1; }
  const rows = lanes.map(({branch,path}) => {
    let offset = 0, last = 0;
    const forkIndex = branch.isFormal || retired(branch) ? -1 : path.findIndex(i => i.nodeId === branch.forkNodeId ||
      (!ctx.history && i.hour === data.map.get(branch.forkNodeId)?.hour));
    let nodes = path.map((item,i) => {
      offset = path[i-1]?.hour === item.hour ? offset + 1 : 0;
      const recon = branch.isFormal && reconAt.get(item.nodeId);
      let receipt = '';
      if (recon) {
        const col = cols.get(recon.hour);
        receipt = `<button type="button" data-recon-index="${recon.index}" style="grid-column:${col};--gap:${col-last}" title="查看侦察回执和覆盖范围"><strong>${hour(recon.hour)}</strong><i></i><small>侦察回执</small></button>`;
        last = col;
      }
      const col = cols.get(item.hour) + offset, gap = col - last; last = col;
      const fork = i === forkIndex && !branch.isFormal;
      const text = item.kind === 'correction' ? (fork ? '分叉 · 已更正' : '已更正') : fork ? '分叉' : i === 0 ? '开局' : item === path.at(-1) ? '末端' : '';
      return receipt + `<button type="button" data-node="${esc(item.nodeId)}" data-lane="${esc(branch.branchId)}"
        style="grid-column:${col};--gap:${gap}" class="${i < forkIndex ? 'tl-shared' : ''} ${fork ? 'tl-fork' : ''}"
        title="${esc(label(item))}" aria-pressed="${branch === b && item === n}"><strong>${hour(item.hour)}</strong><i></i><small>${text}</small></button>`;
    }).join('');
    if(branch.isFormal && latestRecon){
      const col=cols.get(latestRecon.hour);
      nodes+=`<button type="button" data-recon-index="${latestRecon.index}" style="grid-column:${col};--gap:${col-last}"><strong>${hour(latestRecon.hour)}</strong><i></i><small>侦察回执</small></button>`;
    }
    const trial = ctx.trials.has(branch.branchId) && !branch.activeReplayId;
    const style = branch.isFormal ? 'tl-live' : retired(branch) ? 'tl-retired' : trial ? 'tl-trial' : '';
    return `<div class="tl-lane ${style}"><button type="button" data-branch="${esc(branch.branchId)}" title="${esc(name(branch))}" aria-pressed="${branch === b}">
      <small>${branch.isFormal ? '◆ 正式' : branch.activeReplayId ? '● 待处理' : retired(branch) ? '已替代' : trial ? '◇ 试验' : '◇ 候选'}</small><strong>${esc(name(branch))}</strong></button>
      <div class="tl-path" style="--cols:${size}">${nodes}</div></div>`;
  }).join('');
  const oldScroll = body.querySelector('.tl-side')?.scrollTop || 0;
  const count = data.branches.filter(retired).length;
  const history = document.getElementById('tl-history');
  history.hidden = !count && !data.nodes.some(item => item.kind === 'correction');
  history.textContent = `${ctx.history ? '隐藏' : '显示'}${count ? `已废弃时间线 (${count})` : '同刻原节点'}`;
  history.setAttribute('aria-pressed',String(!!ctx.history));
  body.innerHTML = `<div class="tl-main"><div class="tl-side">${rows}</div>
    <div class="tl-bottom"><span>${esc(name(b))}　${esc(label(n))}</span><div class="tl-tools"></div></div></div>
    <div class="tl-inspector" hidden><div class="tl-strip"><strong></strong><button id="tl-hide">收起 ›</button></div><div id="tl-panel" hidden></div></div>`;
  body.querySelector('.tl-side').scrollTop = oldScroll;
  ctx.panel = body.querySelector('#tl-panel');
  ctx.tools = body.querySelector('.tl-tools');
  const inspector = body.querySelector('.tl-inspector');
  ctx.openPanel = title => {
    inspector.hidden = ctx.panel.hidden = false;
    inspector.querySelector('strong').textContent = `${title} · ${hour(n.hour)} / ${short(n.nodeId)}`;
    ctx.panel.scrollTop = 0;
  };
  ctx.hidePanel = () => {
    inspector.hidden = ctx.panel.hidden = true;
    for (const btn of ctx.tools.children) btn.setAttribute('aria-pressed','false');
    body.querySelector('[data-node][aria-pressed=true]')?.focus({preventScroll:true});
  };
  body.querySelector('#tl-hide').onclick = ctx.hidePanel;
  for (const btn of body.querySelectorAll('[data-branch]')) btn.onclick = () => ctx.select(btn.dataset.branch);
  for (const btn of body.querySelectorAll('[data-node]')) {
    btn.onclick = () => ctx.select(btn.dataset.lane, btn.dataset.node);
    btn.onkeydown = e => {
      if (!['ArrowRight','ArrowLeft'].includes(e.key)) return;
      e.preventDefault();
      const next = e.key === 'ArrowRight' ? btn.nextElementSibling : btn.previousElementSibling;
      next?.click();
    };
  }
  const current = body.querySelector('[data-node][aria-pressed=true]');
  const side = body.querySelector('.tl-side');
  const left = current.offsetLeft - side.querySelector('[data-branch]').offsetWidth;
  if (left < side.scrollLeft) side.scrollLeft = left;
  current.focus({preventScroll:true});
  current.scrollIntoView({block:'nearest', inline:'nearest'});
}

export function showSummary(ctx) {
  const { n, b, panel, data } = ctx;
  const tip = n.nodeId === b.headNodeId;
  const guidance = data.upgradeRequired ? '当前为旧版战局。升级后可创建分支，系统将保留升级前备份。' :
    b.isFormal || !tip ? '选择纠错起点并创建分支。更正只写入新分支，原线保留。' :
    b.activeReplayId ? '当前分支正在重推。请先查看进度并处理待办。' : '可在此更正状态，或沿用原线命令重推到后续时刻。';
  const corrections = ctx.path.filter(item => item.hour === n.hour && item.correction && (!ctx.history || item === n));
  panel.innerHTML = `${corrections.map(item => `<h3>更正 · ${esc(item.correction.reason)}</h3>${changes(item.correction.changes)}`).join('')}
    <p class="tl-note">${retired(b) ? '这条线已被替代，保留用于追溯和比较。' : guidance}</p><dl>
    <dt>当前节点</dt><dd>${esc(n.nodeId)}</dd><dt>父节点</dt><dd>${esc(n.parentId || '开局')}</dd>
    <dt>状态摘要</dt><dd>${esc(n.stateDigest)}</dd>
    ${n.sourceRoundId ? `<dt>原令来源</dt><dd>${esc(n.sourceRoundId)}</dd>` : ''}
    <dt>记录时间</dt><dd>${esc(n.createdAt)}</dd></dl>`;
}
