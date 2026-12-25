import { esc, option, morale, field, value, bind, changes } from './timeline-view.js';
import { bindPowerInputs, powerInputs, readPowerInputs, showPowerValues } from './timeline-power.js';

const power = 'deployment.combatPower';

const types = ['unit.morale', 'unit.position', 'unit.personnel', 'unit.equipment', 'unit.losses', 'airbase.status', 'intel.report.status'];
const select = (key, options, current) => `<select name="${key}">${Object.entries(options).map(([k,v]) => option(k,v,k === current)).join('')}</select>`;
const number = (key, v, min = 0, step = 1) => `<input name="${key}" type="number" min="${min}" step="${step}" required value="${esc(v)}">`;

function inputs(type, old, object) {
  switch (type) {
    case power: return powerInputs(old);
    case 'unit.morale': return select('next', morale, old);
    case 'unit.position': return `<label>经度${number('lon', old.lon, -180, 'any')}</label><label>纬度${number('lat', old.lat, -90, 'any')}</label>`;
    case 'airbase.status': return `<label>状态${select('next', { normal:'正常', damaged:'受损', destroyed:'摧毁' }, old.status)}</label>
      <label>剩余修复小时${number('repair',old.repairHoursRemaining,0,'any')}</label>`;
    case 'intel.report.status': return select('next',{ active:'有效', withdrawn:'撤回', false:'误报', destroyed:'摧毁' },old);
    case 'unit.losses': {
      const models = new Set([...Object.keys(object.equipment), ...Object.keys(old.equipment)]);
      return `<label>累计人员损失${number('loss',old.personnel)}</label>` + [...models].map(model =>
        `<label>${esc(model)}${number('equipment:'+esc(model),old.equipment[model] || 0)}</label>`).join('');
    }
    default: return number('next',old);
  }
}
function read(type, data) {
  switch (type) {
    case power: return readPowerInputs(data);
    case 'unit.morale': case 'intel.report.status': return data.get('next');
    case 'airbase.status': return { status:data.get('next'), repairHoursRemaining:Number(data.get('repair')) };
    case 'unit.position': return { lon:Number(data.get('lon')), lat:Number(data.get('lat')) };
    case 'unit.losses': return {
      personnel:Number(data.get('loss')),
      equipment:Object.fromEntries([...data].filter(([key,v]) => key.startsWith('equipment:') && Number(v)).map(([key,v]) => [key.slice(10), Number(v)])),
    };
    default: return Number(data.get('next'));
  }
}

export async function showEditor(ctx) {
  const { panel, n, b, run, post } = ctx;
  const { units, airbases, reports, deployments = [] } = await ctx.editor(n.nodeId);
  const fields = deployments.length ? [...types, power] : types;
  const id = o => o.unitId || o.deploymentId || o.airbaseId || o.reportId;
  const latest = new Map();
  for (const r of reports) {
    const k = `${r.side}:${r.reportId}`;
    if ((latest.get(k)?.version ?? -1) < r.version) latest.set(k, r);
  }
  panel.innerHTML = `<h3>同刻更正 · H+${n.hour}</h3>
    <form id="tl-edit"><div class="tl-grid"><label>字段<select id="tl-field">${fields.map(t => option(t, field(t))).join('')}</select></label>
      <label>搜索对象<input type="search" placeholder="名称或编号" id="tl-search"></label></div>
      <label>对象<select id="tl-object" required></select></label><div id="tl-model"></div>
      <div id="tl-before"></div><div id="tl-power-values"></div><div class="tl-grid" id="tl-after"></div>
      <button id="tl-add">加入更正单</button></form>
    <div id="tl-cart"></div><label>更正原因<input required id="tl-reason" maxlength="2000" placeholder="说明依据与影响范围"></label>
    <button class="tl-primary" id="tl-preview">预览更正</button><div id="tl-result"></div>`;
  const $ = id => panel.querySelector('#tl-' + id);
  const cart = new Map();
  let records, original, target, powerRequest = 0;
  const invalidate = () => $('result').replaceChildren();
  panel.oninput = invalidate;
  panel.onchange = invalidate;
  function fill() {
    const type = $('field').value, query = $('search').value.toLowerCase();
    records = (type === power ? deployments : type.startsWith('unit.') ? units : type === 'airbase.status' ? airbases : [...latest.values()])
      .filter(o => `${o.name || ''} ${id(o)}`.toLowerCase().includes(query));
    $('object').innerHTML = records.map((o,i) => option(i, `${o.name || o.side || ''} · ${id(o)}`)).join('');
    choose();
  }
  function choose() {
    const type = $('field').value, o = records[$('object').value];
    $('model').innerHTML = o && type === 'unit.equipment' ? `<label>型号<select required>${Object.keys(o.equipment).map(m => option(m,m)).join('')}</select></label>` : '';
    const model = $('model').querySelector('select');
    function update() {
      const request = ++powerRequest;
      $('power-values').replaceChildren();
      $('add').disabled = !o || (model && !model.value);
      if ($('add').disabled) {
        $('before').textContent = '没有符合条件的对象或装备'; $('after').replaceChildren(); return;
      }
      target = { kind:type, ...(o.deploymentId ? {deploymentId:o.deploymentId} : o.unitId ? {unitId:o.unitId} : o.airbaseId ? {airbaseId:o.airbaseId} : {reportId:o.reportId, side:o.side}),
        ...(model ? {model:model.value} : {}) };
      original = type === 'airbase.status' ? {status:o.status, repairHoursRemaining:o.repairHoursRemaining} :
        type === 'unit.position' ? o.location : model ? o.equipment[model.value] : o[type.split('.').at(-1)];
      if (type === 'unit.losses') original = {personnel:original?.personnel ?? 0,equipment:original?.equipment ?? {}};
      $('before').textContent = `原值：${value(original)} → 拟改为`;
      $('after').innerHTML = inputs(type, original, o);
      if (type === power) {
        bindPowerInputs($('after'));
        const output = $('power-values');
        ctx.powerView(n.nodeId, o.deploymentId).then(view => {
          if (request === powerRequest && output.isConnected) output.innerHTML = showPowerValues(view);
        }).catch(() => {
          if (request === powerRequest && output.isConnected) output.textContent = '无法读取战力，请重新打开节点。';
        });
      }
    }
    if (model) model.onchange = update;
    update();
  }
  function drawCart() {
    invalidate();
    $('preview').disabled = !cart.size;
    $('cart').innerHTML = [...cart.values()].map((item,i) => `<div class="tl-entry">${changes([item])}<button type="button" data-remove="${i}">移除</button></div>`).join('');
    for (const button of $('cart').querySelectorAll('button')) button.onclick = () => {
      cart.delete([...cart.keys()][Number(button.dataset.remove)]); drawCart();
    };
  }
  $('search').oninput = fill;
  $('field').onchange = () => { $('search').value = ''; fill(); };
  $('object').onchange = choose;
  $('edit').onsubmit = event => {
    event.preventDefault();
    if ($('add').disabled) return;
    const newValue = read(target.kind, new FormData(event.target));
    cart.set(JSON.stringify(target), {target, expectedValue:original, newValue}); drawCart();
  };
  $('preview').onclick = () => run(async () => {
    if (!$('reason').reportValidity()) return;
    const input = {...bind(b), sourceNodeId:n.nodeId, reason:$('reason').value.trim(), changes:[...cart.values()]};
    const result = await post('corrections/preview', input);
    const weights = result.diff.items.filter(item => item.field === 'combatPower.selection');
    $('result').innerHTML = `<h3>预览 · ${result.counts.changedItems} 项差异</h3>${changes(result.changes)}
      ${weights.map(item => `<div><h4>${esc(item.objectId)} · 拟采用</h4>${showPowerValues(item.after)}</div>`).join('')}
      ${result.issues.map(issue => `<p class="tl-warn">${esc(issue.message)}</p>`).join('')}
      ${result.valid ? '<button class="tl-primary" id="tl-apply">确认写入分支</button>' : ''}`;
    if (result.valid) $('apply').onclick = () => run(async () => {
      await post('corrections/apply', {...input, previewDigest:result.previewDigest});
      await ctx.refresh(b.branchId, null, '已创建同刻更正节点');
    });
    $('result').scrollIntoView({block:'nearest'});
  });
  fill(); drawCart();
}
