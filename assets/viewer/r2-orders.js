const $ = id => document.getElementById(id);
let session, draft, writing, confirmId, busy, exported;
const message = text => { $('status').textContent = text; };
const add = (select, label, value) => select.add(new Option(label, value));
const point = p => `${p.lon.toFixed(5)}, ${p.lat.toFixed(5)}`;
function clearExport() { exported = undefined; $('download').disabled = true; $('report').textContent = ''; }
function reset() {
  session = draft = writing = confirmId = undefined;
  $('unit').replaceChildren(); $('route').replaceChildren(); $('tactic').replaceChildren(); $('receipt').textContent = '';
  for (const el of $('orders').querySelectorAll('select, input')) el.disabled = false;
  $('orders').hidden = $('export').hidden = true;
  clearExport();
}
async function call(method, input) {
  const response = await fetch('/api/runtime/call', { method:'POST', cache:'no-store', redirect:'error',
    headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${session.token}` }, body:JSON.stringify({ method, input }) });
  const body = await response.json();
  if (response.status === 401 || response.status === 403) { reset(); $('token').value = ''; }
  if (!response.ok || !body.ok) {
    if (method === 'report_export' && body.errorCode === 'VERSION_CONFLICT') {
      clearExport(); throw Error('战报已过期，请重新核对正式回执');
    }
    throw Error(body.errorCode || '请求未确认');
  }
  return body.result;
}
async function work(handler) {
  if (busy) return;
  busy = true;
  for (const id of ['connect','orders','export']) $(id).inert = true;
  try { await handler(); } catch (error) { message(`未完成：${error.message}`); }
  finally { busy = false; for (const id of ['connect','orders','export']) $(id).inert = false; }
}
const unit = () => session.brief.movementOptions.find(row => row.unitId === $('unit').value);
function renderAction() {
  const selected = unit(), move = $('kind').value === 'move';
  $('route').replaceChildren(); $('route-field').hidden = !move;
  for (const target of selected?.destinations ?? []) add($('route'), `自动选路 → ${point(target)}`, JSON.stringify({ destination:target }));
  for (const lane of selected?.availableRoutes ?? []) if (!lane.withdrawalOnly) {
    add($('route'), `指定 ${lane.id} → ${point(lane.arrival)}（${lane.seconds} 秒）`, JSON.stringify({ routeLaneIds:[lane.id] }));
  }
  $('fire-field').hidden = !selected?.contactFireAvailable || $('kind').value === 'defend' || !['screen','active'].includes($('authorization').value);
  if ($('fire-field').hidden) $('fire').checked = false;
  $('record').disabled = !!draft || !selected || move && !$('route').options.length;
}
$('connect').onsubmit = event => {
  event.preventDefault();
  void work(async () => {
    reset();
    session = { seat:$('seat').value.trim(), token:$('token').value };
    $('token').value = '';
    session.brief = await call('seat_briefing', { seat:session.seat, stage:'orders' });
    const brief = session.brief;
    if (!brief.movementOptions) { reset(); message('当前战局未开放 R2 席位原令。'); return; }
    $('export').hidden = false;
    $('hour').value = Math.max(0, brief.officialHour - 4);
    if (brief.phase !== 'orders_intake') { message('当前不在正式命令收单阶段，可核对已发布回执。'); return; }
    session.tactics = await call('command_tactic_catalog', { seat:session.seat });
    for (const row of brief.movementOptions) add($('unit'), row.unitId, row.unitId);
    renderTactics();
    $('orders').hidden = false; $('confirm').disabled = true;
    renderAction();
    message(`H+${brief.openingHour} · ${session.seat} 正式命令收单`);
  });
};
$('disconnect').onclick = () => { reset(); $('token').value = ''; message('已断开。'); };
function renderTactics() {
  const list = $('tactic'), catalog = session.tactics;
  const row = catalog.nodes.find(node => node.deploymentId === $('unit').value);
  const choice = row?.mandatory ?? row?.superior ?? row?.formation;
  list.replaceChildren();
  add(list, `${row?.mandatory ? '必用' : '自动继承'} · ${choice?.preset ?? choice?.cardId ?? (choice?.unavailable ? '受限' : 'balanced')}`, '');
  list.disabled = !row?.allowExplicit || !!row.mandatory;
  if (!list.disabled) for (const preset of catalog.presets) add(list, `本次指定 · ${preset.id}`, preset.id);
}
$('unit').onchange = () => { renderTactics(); renderAction(); };
$('authorization').onchange = renderAction;
$('kind').onchange = () => { if ($('kind').value === 'screen') $('authorization').value = 'screen'; renderAction(); };
$('orders').onsubmit = event => {
  event.preventDefault();
  void work(async () => {
    if (draft) return;
    const type = $('kind').value, targetUnit = unit().unitId;
    const route = type === 'move' ? JSON.parse($('route').value) : {};
    const preset = $('tactic').value;
    const parameters = { ...route, engagementAuthorization:$('authorization').value, ...(preset ? { tacticSelection:{ preset } } : {}),
      ...($('fire').checked ? { contactFire:true } : {}) };
    const shape = JSON.stringify({ type,targetUnit,parameters });
    if (writing && writing.shape !== shape) throw Error('上次登记未确认，请先恢复原表单内容并重试。');
    writing ??= { shape, operationId:crypto.randomUUID(), actionId:crypto.randomUUID() };
    draft = await call('action_record', { openingHour:session.brief.openingHour, operationId:writing.operationId, seat:session.seat, stage:'orders',
      candidate:{ kind:'command', units:[targetUnit], actions:[{ actionId:writing.actionId, type,targetUnit,parameters }] } });
    $('receipt').textContent = `已登记 ${draft.intakeId} · V${draft.version}，请确认。`;
    for (const el of $('orders').querySelectorAll('select, input')) el.disabled = true;
    $('record').disabled = true; $('confirm').disabled = false;
  });
};
$('confirm').onclick = () => void work(async () => {
  if (!draft) return;
  confirmId ??= crypto.randomUUID();
  await call('action_confirm', { openingHour:session.brief.openingHour, operationId:confirmId,
    intakeId:draft.intakeId, expectedVersion:draft.version });
  $('confirm').disabled = true;
  $('receipt').textContent = `已确认 ${draft.intakeId} · V${draft.version}，等待主持人冻结。`;
});
$('hour').oninput = clearExport;
$('export').onsubmit = event => {
  event.preventDefault();
  void work(async () => {
    clearExport();
    exported = await call('report_export', { openingHour:Number($('hour').value), seat:session.seat });
    $('report').textContent = JSON.stringify(exported.r2Actions ?? [], null, 2);
    $('download').disabled = !exported.r2Actions;
  });
};
$('download').onclick = () => void work(async () => {
  if (!exported) return;
  const openingHour = Number($('hour').value);
  const verified = await call('report_export', { openingHour, seat:session.seat, expectedDigest:exported.publishedDigest });
  const url = URL.createObjectURL(new Blob([JSON.stringify(verified, null, 2)], { type:'application/json' }));
  const file = document.createElement('a'); file.href = url; file.download = `r2-h${openingHour}-receipts.json`; file.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener('pagehide', () => { reset(); $('token').value = ''; });
