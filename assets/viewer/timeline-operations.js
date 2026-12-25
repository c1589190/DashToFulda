import { esc, short, label, hour, field, value, option, row, rowsHead, bind } from './timeline-view.js';

export function showStart(ctx) {
  const { data, b, n, panel, run, post } = ctx;
  const targets = data.nodes.filter(item => item.kind === 'round' && item.hour > n.hour && item.branchIds.some(id => id !== b.branchId));
  if (!targets.length) {
    panel.innerHTML = '<p>没有更晚的已结算节点。请从需要重算的回合期初创建分支。</p>'; return;
  }
  const choices = targets.flatMap(item => item.branchIds.filter(id => id !== b.branchId).map(id => {
    const source = data.branches.find(x => x.branchId === id);
    return { item, id, title:`${source.isFormal ? '正式' : '分支'} · ${source.name || short(id)} / ${label(item)}` };
  }));
  const preferred = choices.findIndex(x => x.item.nodeId === data.formal.headNodeId && x.id === data.formal.branchId);
  panel.innerHTML = `<h3>沿用原令重推</h3><p>从 ${hour(n.hour)} 起逐轮复制已确认命令，使用分支状态重新计算。每轮需独立审签。</p>
    <form><label>原令来源 / 终点<select id="tl-target">${choices.map((x,i) => option(i,x.title,i === preferred)).join('')}</select></label>
    <button type="button" id="tl-replay-options">核对 R2 战果及保留范围</button><div id="tl-r2-replay-options"></div>
    <button class="tl-primary" id="tl-start">开始重推</button></form>`;
  const target = panel.querySelector('#tl-target');
  const optionsPanel = panel.querySelector('#tl-r2-replay-options');
  let reviewed = [];
  target.onchange = () => { reviewed = []; optionsPanel.replaceChildren(); };
  function choicesForSubmission(fields) {
    return reviewed.map((history, i) => {
      const reason = String(fields.get(`r2-reason:${i}`) || '').trim();
      const retain = history.r2Review.engagements.flatMap((event, j) => {
        const effects = fields.getAll(`r2-retain:${i}:${j}`);
        if (!effects.length) return [];
        if (!reason) throw Error('请填写保留依据');
        return [{ targetId:event.contest, operationId:`event-${i}-${j}`, reason, effects }];
      });
      const decisions = history.r2Review.engagements.flatMap((event, j) => {
        const source = fields.get(`r2-override:${i}:${j}`);
        if (!source) return [];
        if (retain.some(row => row.targetId === event.contest && row.effects.includes('outcome'))) throw Error('一场只能保留原战果或改判，请取消其中一项');
        if (!reason) throw Error('请填写改判依据');
        const common = { targetId:event.contest, operationId:`decision-${i}-${j}`, basis:reason };
        if (source === 'outcome') return [{ ...common, mode:'outcome', outcome:fields.get(`r2-outcome:${i}:${j}`) }];
        const roll = Number(fields.get(`r2-roll:${i}:${j}`));
        if (!Number.isInteger(roll) || roll < 1 || roll > 100) throw Error('请填写 1 至 100 的整数骰点');
        return [{ ...common, mode:'specified', source, roll }];
      });
      return { openingHour:history.openingHour, selection:{ mode:fields.get(`r2-mode:${i}`), operationId:`selection-${i}`, retain,
        ...(fields.get(`r2-range:${i}`)==='range-v1' ? {distanceModel:'range-v1'} : {}),
        ...(decisions.length ? { decisions } : {}) } };
    });
  }
  panel.querySelector('#tl-replay-options').onclick = () => run(async () => {
    const { item } = choices[target.value];
    const nodes = [];
    for (let at = item; at && at.hour > n.hour; at = data.map.get(at.parentId)) if (at.kind === 'round') nodes.unshift(at);
    reviewed = (await Promise.all(nodes.map(async node => ({ ...await ctx.r2Review(node.nodeId), sourceNodeId:node.nodeId })))).filter(history => history.r2Review);
    optionsPanel.innerHTML = reviewed.length ? reviewed.map((history, i) => `<fieldset><legend>${hour(history.openingHour)} · R2</legend>
      ${data.campaignId==='fulda-central' && !history.r2Review.distanceModel ? `<label>接敌规则<select name="r2-range:${i}"><option value="">沿用开局规则</option><option value="range-v1">临时 10 km · 仅供分支对照，不能转正</option></select></label>`:''}
      <label>重推方式<select name="r2-mode:${i}"><option value="faithful">忠实重推 · 沿原骰</option><option value="independent">独立重推 · 新骰</option></select></label>
      ${history.r2Review.engagements.map((event, j) => `<div class="tl-entry"><b>${esc(event.contest)}</b>
        <p>原战果 ${esc(event.effects.outcome)} · ${event.dice.roll === undefined ? '无骰' : `骰 ${esc(event.dice.roll)}`} · 表 ${esc(value(event.dice.table.cells))}</p>
        <label>本场改判<select name="r2-override:${i}:${j}"><option value="">按本轮重推方式</option><option value="external">外骰实录</option><option value="gm">GM 指定骰点</option><option value="outcome">指定战果（无骰）</option></select></label>
        <label hidden>骰点<input type="number" min="1" max="100" name="r2-roll:${i}:${j}" disabled></label>
        <label hidden>指定战果<select name="r2-outcome:${i}:${j}" disabled><option value="a-decisive">攻方大胜</option><option value="a-limited">攻方小胜</option><option value="draw">僵持</option><option value="b-limited">守方小胜</option><option value="b-decisive">守方大胜</option></select></label>
        ${[['outcome','原战果'],['a.losses','攻方损失'],['b.losses','守方损失'],['a.organization','攻方组织度效果'],['b.organization','守方组织度效果'],['a.position','攻方位置及撤退'],['b.position','守方位置及撤退'],['supply','补给费用'],['control','目标控制'],['delay','迟滞回执']].map(([key,title]) =>
          `<label><input type="checkbox" name="r2-retain:${i}:${j}" value="${key}">${title}</label>`).join('')}</div>`).join('')}
      <label>保留或改判依据<input name="r2-reason:${i}" maxlength="1000"></label></fieldset>`).join('') +
      '<button type="button" id="tl-keep-all">全部勾选</button><button type="button" id="tl-dependency-check">预检保留依赖</button><pre id="tl-dependencies"></pre>' : '<p>该段来源没有 R2 战果。</p>';
    if (reviewed.length) {
      for (const select of optionsPanel.querySelectorAll('[name^="r2-override:"]')) select.onchange = () => {
        const entry = select.closest('.tl-entry');
        for (const key of ['roll','outcome']) {
          const control = entry.querySelector(`[name^="r2-${key}:"]`);
          const shown = key === 'roll' ? ['gm','external'].includes(select.value) : select.value === 'outcome';
          control.disabled = control.closest('label').hidden = !shown;
        }
      };
      optionsPanel.querySelector('#tl-keep-all').onclick = () => {
        for (const input of optionsPanel.querySelectorAll('input[type=checkbox]')) input.checked = true;
      };
      optionsPanel.querySelector('#tl-dependency-check').onclick = () => run(async () => {
        const selected = choicesForSubmission(new FormData(panel.querySelector('form')));
        const result = await Promise.all(selected.map((row,i) => post('replays/retention-preview', {
          branchId:b.branchId, sourceNodeId:reviewed[i].sourceNodeId, selection:row.selection,
        })));
        optionsPanel.querySelector('#tl-dependencies').textContent = result.flatMap(row => row.events).map(event =>
          `${event.eventId}：${event.effects.join('、')}\n${event.debits.map(debit => `${debit.nodeId} · ${debit.equipmentId || '人员'}：需要 ${debit.required} / 期初 ${debit.available ?? '须试算'}`).join('\n')}`).join('\n') || '未选择保留项。';
      });
    }
  });
  panel.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const { item, id } = choices[target.value];
    const fields = new FormData(e.target);
    run(async () => {
      const r2Selections = choicesForSubmission(fields);
      const result = await post('replays/start', {...bind(b), sourceBranchId:id, targetNodeId:item.nodeId, ...(r2Selections.length ? { r2Selections } : {})});
      await ctx.refresh(b.branchId, null, '', result);
    });
  };
}

const actions = { provide_ruling:'补充裁定', provide_referee_input:'补充裁判输入', provide_recon:'补充侦察', retry:'重新核验' };
const status = { pending:'待处理', committed:'已提交', awaiting_signature:'待签署', blocked:'受阻' };
function reviewHtml(r) {
  if (!r) return '<p class="tl-warn">待签试算缺失或摘要不一致，请取消并核对战局。</p>';
  return `<div class="tl-note">${r.movements} 次机动 · ${r.engagements} 场交战 · ${r.events} 条事件</div>
    ${(r.r2Engagements || []).map(event => `<details><summary>${esc(event.contest)} · ${esc(event.effects.outcome)}</summary>
      <p>本次表 ${esc(value(event.dice.table.cells))} · ${event.dice.roll === undefined ? '无骰' : `骰 ${esc(event.dice.roll)}`}</p>
      ${event.dice.ruling ? `<p>${esc(event.dice.ruling.mode === 'specified' ? (event.dice.ruling.source === 'external' ? '外骰实录' : 'GM 指定骰点') : event.dice.ruling.mode === 'outcome' ? '指定战果' : '独立重推')} · ${esc(event.dice.ruling.basis)}</p>` : ''}
      ${event.dice.origin ? `<p>来源骰稿 ${esc(event.dice.origin.diceDigest.slice(0,16))}</p>` : ''}
      ${event.retention ? `<p>保留 ${esc(event.retention.effects.join('、'))} · ${esc(event.retention.reason)}</p>` : ''}</details>`).join('')}
    <details open><summary>人员、装备总量与部署变化 · ${r.units.length} 个单位</summary>
    ${r.units.map(u => `<div class="tl-entry"><b>${esc(u.unitId)}</b>　人员 ${u.personnelDelta}　装备 ${u.equipmentDelta}
      ${u.location ? `　到达 ${esc(value(u.location))}` : ''}${u.morale ? `　士气 ${esc(value(u.morale))}` : ''}</div>`).join('')}</details>`;
}
export function showReplay(ctx, replay) {
  const { panel, run, post, b } = ctx;
  const step = replay.currentStep, pending = replay.pendingItems.find(p => p.stepIndex === step?.stepIndex);
  const sign = pending?.kind === 'signature_required';
  const { total, committed } = replay.progress;
  const choices = pending?.allowedActions.filter(a => Object.hasOwn(actions,a)) || [];
  panel.innerHTML = `<h3>重推进度 · ${committed} / ${total}</h3><progress value="${committed}" max="${total}"></progress>
    ${replay.steps.map(s => `<div class="tl-entry">${hour(s.openingHour)} → ${hour(s.closingHour)}　${s.rulePath === 'traditional' ? '传统裁判' : esc(s.rulePath)}　${status[s.status]}</div>`).join('')}
    ${replay.sourceCorrections.map(c => `<p>原线 ${hour(c.hour)} 更正未自动沿用：${esc(c.reason)}</p>`).join('')}
    ${pending ? `<p class="tl-note">${esc(pending.message)} ${esc(pending.missing?.join('、'))}</p>` : ''}
    ${sign ? `${reviewHtml(replay.review)}<p>试算 ${esc(pending.trialId)} · 摘要 ${esc(pending.resultDigest?.slice(0,16))}</p>` : ''}
    ${choices.length ? `<label>处理方式<select id="tl-resolution">${choices.map(a => option(a,actions[a])).join('')}</select></label>
      <label>裁判材料（JSON）<textarea id="tl-evidence" rows="5" placeholder='填写 rulings、refereeInput、frozenRecon 或 reconRefereeInput 对象字段'></textarea></label>` : ''}
    ${sign && replay.review || !pending || choices.length ? `<button class="tl-primary" id="tl-resume">${sign ? `签署 ${hour(step.closingHour)} 并继续` : '继续重推'}</button>` : ''}
    ${pending?.allowedActions.includes('reselect') ? `<label>保留及改判方案（JSON）<textarea id="tl-reselect-choice" rows="6">${esc(JSON.stringify(step.r2Selection ?? {mode:'faithful',operationId:crypto.randomUUID(),retain:[]}, null, 2))}</textarea></label>
      <button id="tl-reselect">重新预演并废止旧确认</button>` : ''}
    <button id="tl-cancel">取消重推</button>`;
  const send = async (op, input) => {
    const result = await post(`replays/${encodeURIComponent(replay.replayId)}/${op}`, {expectedVersion:replay.version, ...input});
    const message = result.status === 'completed' ? '重推完成，可对比正式线并选择是否切换。' : result.status === 'cancelled' ? '已取消。已提交的分支节点保留。' : '';
    await ctx.refresh(b.branchId, null, message, result);
    if (result.status === 'completed') await showCompare(ctx);
  };
  const resume = panel.querySelector('#tl-resume');
  if (resume) resume.onclick = () => run(async () => {
    if (!pending) return send('resume', {});
    if (sign) return send('resume', {resolution:{action:'sign', stepIndex:step.stepIndex, trialId:pending.trialId, resultDigest:pending.resultDigest}});
    const action = panel.querySelector('#tl-resolution').value;
    let evidence;
    try { evidence = JSON.parse(panel.querySelector('textarea').value || '{}'); }
    catch { throw Error('裁判材料格式有误，请核对 JSON。'); }
    if (!evidence || Array.isArray(evidence) || Object.keys(evidence).some(key => !['refereeInput','rulings','frozenRecon','reconRefereeInput','note'].includes(key))) throw Error('请只填写裁判材料字段');
    await send('resume', {resolution:{...evidence, action, stepIndex:step.stepIndex}});
  });
  const reselect = panel.querySelector('#tl-reselect');
  if (reselect) reselect.onclick = () => run(async () => {
    let r2Selection;
    try { r2Selection = JSON.parse(panel.querySelector('#tl-reselect-choice').value); }
    catch { throw Error('保留方案格式有误，请核对 JSON。'); }
    await send('resume', {resolution:{action:'reselect',stepIndex:step.stepIndex,r2Selection}});
  });
  panel.querySelector('#tl-cancel').onclick = () => {
    if (confirm('取消后保留已提交的分支节点，停止后续重推？')) run(() => send('cancel', {reason:'主持人在时间线取消重推'}));
  };
}

export async function showCompare(ctx) {
  const { panel, data, b, n, run } = ctx;
  const candidates = data.nodes.filter(item => item !== n);
  if (!candidates.length) { panel.textContent = '还没有其他节点可比较。'; return; }
  panel.innerHTML = `<label>基准节点 → 当前查看节点<select id="tl-from">${candidates.map(item =>
    option(item.nodeId, `${item.isFormalHead ? '◆ 正式末端' : item.branchIds.map(short).join('/')} · ${label(item)}`, item.isFormalHead)).join('')}</select></label>
    <div id="tl-diff"></div>`;
  const from = panel.querySelector('#tl-from');
  const diff = panel.querySelector('#tl-diff');
  async function load(cursor) {
    if (!cursor) diff.replaceChildren();
    const query = new URLSearchParams({fromNodeId:from.value, toNodeId:n.nodeId, limit:'30'});
    if (cursor) query.set('cursor',cursor);
    const result = await ctx.get('compare?' + query);
    const {summary:s, page, items} = result;
    if (!cursor) {
      diff.innerHTML = `<p class="tl-note">${s.totalItems} 项差异 · 单位 ${s.unitsChanged} · 账目 ${s.ledgersChanged} · 受影响战报 ${s.reportsAffected} · 依据不足 ${s.missingBasis}</p>${rowsHead}`;
    }
    diff.querySelector('#tl-more')?.remove();
    for (const item of items) {
      const entry = document.createElement('div');
      entry.innerHTML = row(`${item.objectId} · ${field(item.field || item.objectType)}`, item.before, item.after);
      if (item.missingBasis) entry.querySelector('b').append('（依据不足）');
      if (['unit','facility'].includes(item.category)) {
        const locate = document.createElement('button');
        locate.textContent = '定位';
        locate.onclick = () => run(async () => {
          const {units,airbases} = await ctx.editor(n.nodeId);
          const object = [...units,...airbases].find(o => (o.unitId ?? o.airbaseId) === item.objectId);
          if (!object?.location) throw Error('当前节点没有可定位坐标');
          ctx.locate(object.location, item.objectId);
        });
        entry.querySelector('b').append(' ', locate);
      }
      diff.append(entry);
    }
    if (page.hasMore) {
      diff.insertAdjacentHTML('beforeend', '<button id="tl-more">查看更多差异</button>');
      diff.querySelector('#tl-more').onclick = () => run(() => load(page.nextCursor));
    } else if (!b.isFormal && !b.activeReplayId && b.headNodeId === n.nodeId && n.replayId && from.value === data.formal.headNodeId) {
      addApproval(ctx, diff, result);
    }
  }
  from.onchange = () => run(() => load());
  await load();
}

function addApproval(ctx, diff, result) {
  const { b, n, data, post, run } = ctx;
  const f = data.formal;
  diff.insertAdjacentHTML('beforeend', `<form id="tl-approval"><h3>更换正式线</h3>
    <p>正式 ${hour(f.hour)} · ${esc(short(f.headNodeId))} → ${esc(label(n))}。原线保留，旧版战报需复核。</p>
    <label>切换依据<input required maxlength="500" name="reason"></label>
    <label class="tl-check"><input type="checkbox" required> 已核对差异并确认后续从此节点推进</label>
    <button id="tl-activate" class="tl-danger">切换正式线并重载地图</button></form>`);
  diff.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const reason = e.target.elements.reason.value.trim();
    run(async () => {
      if (!reason) throw Error('请填写切换依据');
      await post('activate', { branchId:b.branchId, nodeId:n.nodeId, expectedFormalHeadNodeId:f.headNodeId,
        expectedFormalRevision:f.revision, expectedTargetRevision:b.revision, approval:{reason,comparisonDigest:result.comparisonDigest} });
      location.reload();
    });
  };
}
