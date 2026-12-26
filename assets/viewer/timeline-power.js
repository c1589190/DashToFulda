import { esc, option } from './timeline-view.js';

const dimensions = { antiArmor:'反装甲', infantry:'步战', fireSupport:'火力支援', airDefense:'防空', breakthrough:'突破', defense:'防御' };
const modes = { '':'自动', set:'固定', add:'增减', multiply:'比例' };

export function powerInputs(original) {
  return `<div class="tl-power">${Object.entries(dimensions).map(([dim, label]) => {
    const entry = original?.dimensions[dim];
    return `<div><label>${label}<select name="mode:${dim}">${Object.entries(modes).map(([key,title]) => option(key,title,key === (entry?.mode ?? ''))).join('')}</select></label>
      <label>参数<input type="number" name="value:${dim}" step="any" value="${esc(entry?.value ?? '')}" ${entry ? '' : 'disabled'} required aria-label="${label}参数"></label></div>`;
  }).join('')}<label>生效（游戏小时）<input type="number" name="fromHour" step="any" min="0" value="${esc(original?.fromHour ?? '')}" placeholder="留空从本节点生效"></label>
    <label>到期（游戏小时）<input type="number" name="untilHour" step="any" min="0" value="${esc(original?.untilHour ?? '')}" placeholder="留空持续有效"></label>
    <label>交战编号（选填）<input name="engagementId" maxlength="200" value="${esc(original?.engagementId ?? '')}"></label>
    <button type="button" data-restore-power>恢复自动</button></div>`;
}

export function bindPowerInputs(root) {
  const controls = [...root.querySelectorAll('select')];
  const update = select => {
    const input = root.querySelector(`[name="${select.name.replace('mode:', 'value:')}"]`);
    input.disabled = !select.value;
    if (select.value === 'add') input.removeAttribute('min');
    else input.min = '0';
  };
  for (const select of controls) {
    update(select);
    select.addEventListener('change', () => update(select));
  }
  root.querySelector('[data-restore-power]').onclick = () => {
    for (const select of controls) { select.value = ''; update(select); }
    root.dispatchEvent(new Event('change', { bubbles:true }));
  };
}

export function readPowerInputs(data) {
  const selected = Object.fromEntries(Object.keys(dimensions).flatMap(dim => {
    const mode = data.get(`mode:${dim}`);
    return mode ? [[dim, { mode, value:Number(data.get(`value:${dim}`)) }]] : [];
  }));
  if (!Object.keys(selected).length) return null;
  const fromHour = data.get('fromHour'), untilHour = data.get('untilHour'), engagementId = data.get('engagementId')?.trim();
  return { dimensions:selected, ...(fromHour ? { fromHour:Number(fromHour) } : {}), ...(untilHour ? { untilHour:Number(untilHour) } : {}), ...(engagementId ? { engagementId } : {}) };
}

export function showPowerValues(view) {
  if (!view?.rules || !view.adopted) return '<p class="tl-note">当前部署缺少可复核的战力定义或余额。</p>';
  return `<div class="tl-row"><b>六维</b><span>规则计算</span><span>当前采用</span></div>${Object.entries(dimensions).map(([dim,label]) =>
    `<div class="tl-row"><b>${esc(label)}</b><span>${esc(view.rules[dim])}</span><span>${esc(view.adopted[dim])}</span></div>`).join('')}`;
}
