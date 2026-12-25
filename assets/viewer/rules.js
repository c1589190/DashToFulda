const $ = id => document.getElementById(id);
let verified;
const clear = () => { verified = undefined; $('export').disabled = true; $('result').textContent = ''; };
async function call(method, input = {}) {
  const response = await fetch('/api/runtime/call', { method:'POST', redirect:'error', cache:'no-store', headers:{
    'X-Fulda-Workbench':'local', 'Content-Type':'application/json',
  }, body:JSON.stringify({ method, input }) });
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    if ([401,403,405].includes(response.status)) { clear(); resetEditor(); $('selection').value = ''; $('draft').hidden = true; $('status').textContent = '主持权限已失效，请重新连接。'; }
    throw Error(payload.message || '无法读取当前规则，请从本机主持工作台打开。');
  }
  return payload.result;
}
const dimensions = { antiArmor:'反装甲', infantry:'步战', fireSupport:'火力支援', airDefense:'防空', breakthrough:'突破', defense:'防御' };
let templateDirty = false;
function resetEditor() {
  $('template-editor').hidden = true;
  $('template').replaceChildren(); $('dimensions').replaceChildren(); $('affected').textContent = '';
  templateDirty = false; $('template').disabled = false;
  $('template').onchange = $('write-template').onclick = $('reset-template').onclick = null;
}
function loadTemplates() {
  resetEditor();
  const text = $('selection').value;
  const draft = JSON.parse(text);
  const entries = [];
  for (const component of draft.components ?? []) {
    if (!['equipment','personnel'].includes(component.kind)) continue;
    for (const [key, definition] of Object.entries(component.value?.templates ?? {})) {
      if (!definition?.vector) continue;
      const name = `${component.kind === 'equipment' ? '装备' : '人员'} · ${key}`;
      $('template').add(new Option(name, String(entries.length)));
      entries.push({ key, definition, component });
    }
  }
  if (!entries.length) return;
  const render = () => {
    templateDirty = false; $('template').disabled = false;
    const { key, definition, component } = entries[Number($('template').value)];
    const affected = Object.entries(component.value.models ?? {}).filter(([, row]) => row?.template === key);
    $('affected').textContent = component.kind === 'equipment' ? `涉及 ${affected.length} 个型号：${affected.map(([id]) => id).join('、')}。各型号权重和逐维覆盖保留。` : '适用于引用此模板的直属人员。';
    const controls = Object.entries(dimensions).map(([dim, label]) => {
      const wrap = document.createElement('label'); wrap.textContent = label;
      const field = document.createElement('input'); field.type = 'number'; field.step = 'any'; field.min = '0';
      field.id = `dim-${dim}`; field.value = definition.vector[dim] ?? '';
      field.oninput = () => { clear(); templateDirty = true; $('template').disabled = true; };
      wrap.append(field); return wrap;
    });
    $('dimensions').replaceChildren(...controls);
    $('write-template').onclick = () => {
      if (text !== $('selection').value) return resetEditor();
      const vector = {};
      for (const dim of Object.keys(dimensions)) {
        const number = $(`dim-${dim}`).valueAsNumber;
        if (!Number.isFinite(number) || number < 0) { $('result').textContent = `${dimensions[dim]}须为非负数`; return; }
        vector[dim] = number;
      }
      definition.vector = vector;
      clear(); $('selection').value = JSON.stringify(draft, null, 2);
      loadTemplates(); $('template').value = String(entries.findIndex(row => row.definition === definition)); $('template').onchange();
      $('result').textContent = '模板已写入草案，请重新验证。';
    };
  };
  $('template').onchange = render; $('reset-template').onclick = render; render();
  $('template-editor').hidden = false;
}
$('reload-template').onclick = () => {
  try { loadTemplates(); $('result').textContent = $('template-editor').hidden ? '请在草案中提供装备或人员模板。' : ''; }
  catch { $('result').textContent = '请检查草案格式。'; }
};
async function load() {
  try {
    const current = await call('combat_rules_get');
    $('status').textContent = current.status === 'locked' ? `当前锁定：${current.reference.version} · ${current.reference.digest}` : '当前为旧规则存档；草案用于独立开局。';
    $('selection').value = JSON.stringify(current.selection ?? { schemaVersion:1, version:'traditional', synthetic:true, rules:{}, components:[] }, null, 2);
    $('draft').hidden = false;
    loadTemplates();
  } catch (e) { $('status').textContent = e.message; }
}
$('selection').oninput = () => { clear(); resetEditor(); };
$('draft').onsubmit = async event => {
  event.preventDefault(); clear();
  if (templateDirty) { $('result').textContent = '请先写入或放弃模板调整。'; return; }
  try {
    const source = $('selection').value, selection = JSON.parse(source);
    const result = await call('combat_rules_preview', { selection });
    if ($('selection').value !== source || templateDirty) return;
    $('result').textContent = result.valid ? `${result.requiresNewSave ? '请使用独立存档' : '与当前清单一致'}\n摘要 ${result.digest}` :
      result.issues.map(item => `${item.path}: ${item.code}`).join('\n');
    if (result.scenarioCoverage) {
      const { complete, equipment } = result.scenarioCoverage;
      $('result').textContent += `\n当前剧本装备覆盖：${complete ? '完整' : '有待补资料'}（${equipment.length} 类）`;
      for (const row of equipment.filter(item => item.needsDefinition || item.unknownNodeIds.length)) {
        $('result').textContent += `\n${row.equipmentId}：${[row.needsDefinition && '缺战力定义', row.unknownNodeIds.length && `${row.unknownNodeIds.length} 个节点数量未核实`].filter(Boolean).join('、')}`;
      }
    }
    if (result.valid) { verified = source; $('export').disabled = false; }
  } catch (e) { $('result').textContent = e.message; }
};
$('export').onclick = async () => {
  const source = verified;
  if (!source || source !== $('selection').value) return;
  try {
    const check = await call('combat_rules_preview', { selection:JSON.parse(source) });
    if (!check.valid || source !== verified || source !== $('selection').value) return;
  } catch (e) { clear(); $('result').textContent = e.message; return; }
  const url = URL.createObjectURL(new Blob([source], { type:'application/json' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'combat-rules-draft.json'; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
window.addEventListener('pagehide', () => { clear(); resetEditor(); $('selection').value = ''; });
void load();
