const $ = id => document.getElementById(id);
let credentials, catalog, approval, session = 0, powerQuery = 0;
const text = (id, value) => { $(id).textContent = value; };
const clearApproval = () => { approval = undefined; $('apply').disabled = true; };
const label = choice => choice?.preset ?? choice?.cardId ?? (choice?.unavailable ? '权限范围外' : '—');

function disconnect() {
  session++;
  powerQuery++;
  credentials = catalog = undefined;
  clearApproval();
  $('token').value = $('source').value = '';
  for (const id of ['nodes', 'preset', 'shared', 'peers', 'result', 'status', 'power-summary']) $(id).replaceChildren();
  $('workshop').hidden = true;
}

async function call(method, input) {
  const current = session;
  if (!credentials) throw Error('请先连接席位');
  const res = await fetch('/api/runtime/call', { method:'POST', cache:'no-store', redirect:'error', headers:{
    Authorization:`Bearer ${credentials.token}`, 'Content-Type':'application/json',
  }, body:JSON.stringify({ method, input:{ seat:credentials.seat, ...input } }) });
  const body = await res.json();
  if (current !== session) throw Error('已断开');
  if (!res.ok || !body.ok) {
    if (res.status === 401 || res.status === 403) disconnect();
    const issues = Array.isArray(body.details?.issues) ? body.details.issues.map(row => `${row.path}: ${row.code}`).join('；') : '';
    throw Error(issues || body.message || '操作未通过');
  }
  return body.result;
}
function selected() { return [...$('nodes').querySelectorAll('input:checked')].map(row => row.value); }
function render(value) {
  catalog = value;
  const old = new Set(selected());
  $('nodes').replaceChildren(...value.nodes.map(node => {
    const el = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = node.id; input.checked = old.has(node.id);
    el.append(input, `${node.name || node.id} · 必用 ${label(node.mandatory)} · 上级 ${label(node.superior)} · 本级 ${label(node.formation)}`);
    return el;
  }));
  $('preset').replaceChildren(...value.presets.map(preset => new Option(preset.id, preset.id)));
  $('peers').replaceChildren(...value.peers.map(seat => {
    const label = document.createElement('label'), box = document.createElement('input');
    box.type = 'checkbox'; box.value = seat; label.append(box, seat); return label;
  }));
  $('shared').replaceChildren(...value.shared.map((card,i) => new Option(`${card.owner} · ${card.id} · v${card.version}`, String(i))));
  $('copy-shared').disabled = !value.shared.length;
  $('workshop').hidden = false;
}
function input() {
  const nodeIds = selected();
  if (!nodeIds.length) throw Error('请至少勾选一个部队');
  const choice = $('mode').value === 'inherit' ? null : $('mode').value === 'preset' ? { preset:$('preset').value } : { source:JSON.parse($('source').value) };
  const sharedWith = [...$('peers').querySelectorAll('input:checked')].map(row => row.value);
  if (choice?.source && sharedWith.length) choice.sharedWith = sharedWith;
  return { nodeIds, choice };
}
const run = async task => { try { await task(); } catch (error) { text('status', error.message); } };
$('connect').onsubmit = event => {
  event.preventDefault();
  const token = $('token').value.trim(), seat = $('seat').value.trim();
  disconnect(); credentials = { token, seat };
  void run(async () => { render(await call('command_tactic_catalog', {})); text('status','已读取本席辖区'); });
};
$('disconnect').onclick = disconnect;
$('workshop').oninput = () => { powerQuery++; clearApproval(); text('power-summary',''); };
const dimensions = { antiArmor:'反装甲', infantry:'步战', fireSupport:'火力支援', airDefense:'防空', breakthrough:'突破', defense:'防御' };
const vector = power => power ? Object.entries(dimensions).map(([key, label]) => `${label} ${Number(power[key].toFixed(3))}`).join(' · ') : '待核';
function describePower(row, name) {
  const unit = row.kind === 'detachment' ? '独立分遣' : '独立部署';
  const limited = row.scope === 'authorized-subtotal';
  const status = row.readiness;
  const equipment = Object.entries(row.losses.equipment).map(([name,count]) => `${name} × ${count}`).join('、');
  const supply = { normal:'正常', limited:'受限', cutoff:'断供', isolated:'被围' };
  return [`${name} · H+${row.hour} · ${unit}${limited ? '（仅授权小计）' : ''}`,
    `满编对照：${vector(row.ideal)}`, `当前规则：${vector(row.rules)}`,
    ...(limited ? [] : [`当前采用：${vector(row.adopted)}`, status ? `组织度 ${status.organization} · 补给 ${supply[status.supplyStatus] ?? '待核'}${status.stale ? '（已过期）' : ''}` : '战备待核']),
    `所属节点累计损失：人员 ${row.losses.personnel} · 装备 ${equipment || '无记录'}${row.losses.unresolved ? '（另有未分配损失）' : ''}`,
    ...(row.gaps.length ? [`待核：${[...new Set(row.gaps.map(gap => gap.code))].join('、')}`] : [])].join('\n');
}
$('power').onclick = () => void run(async () => {
  const query = ++powerQuery;
  const ids = new Set(selected());
  const nodes = catalog.nodes.filter(row => ids.has(row.id) && row.deploymentId);
  if (nodes.length < 1 || nodes.length > 6) throw Error('请选择 1–6 个独立部署');
  const values = await Promise.all(nodes.map(row => call('seat_combat_power', { deploymentId:row.deploymentId })));
  if (query === powerQuery) text('power-summary', values.map((row,i) => describePower(row, nodes[i].name || nodes[i].id)).join('\n\n'));
});
$('mode').onchange = () => {
  $('preset-label').hidden = $('mode').value !== 'preset';
  $('custom').hidden = $('mode').value !== 'custom';
};
$('copy-shared').onclick = () => {
  clearApproval();
  const card = catalog?.shared[$('shared').selectedIndex];
  if (!card) return;
  for (const box of $('peers').querySelectorAll('input')) box.checked = false;
  $('source').value = JSON.stringify(card.source, null, 2);
};
$('copy').onclick = () => {
  clearApproval();
  const found = catalog?.nodes.find(node => selected().includes(node.id) && node.editable);
  if (!found) { text('status','所选没有可复制的本席自定义卡片'); return; }
  $('source').value = JSON.stringify(found.editable, null, 2);
};
$('workshop').onsubmit = event => {
  event.preventDefault(); clearApproval();
  void run(async () => {
    const payload = input();
    const preview = await call('command_tactic_preview', payload);
    if (JSON.stringify(payload) !== JSON.stringify(input())) return;
    approval = { ...payload, expectedVersion:preview.version, operationId:crypto.randomUUID() };
    text('result', JSON.stringify({ 分享给:payload.choice?.sharedWith, 指令:preview.instructions, 标价:preview.prices, 十分钟估算:preview.estimates, 影响部队:preview.counts.targets }, null, 2));
    $('apply').disabled = false; text('status','已核对卡片与费用标价');
  });
};
$('apply').onclick = () => {
  if (!approval) return;
  const pending = approval; clearApproval();
  void run(async () => {
    await call('command_tactic_set_batch', pending);
    render(await call('command_tactic_catalog', {}));
    text('result',''); text('status','已写入所选部队；已确认原令保持原绑定');
  });
};
window.addEventListener('pagehide', disconnect);