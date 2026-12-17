// 编制图详情面板渲染（仅展示视图数据，不访问存档或主地图）。

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function quantityFlags(quantity) {
  if (!quantity) return "";
  const flags = [];
  if (!quantity.complete) flags.push('<span class="badge warn">不完整</span>');
  if (quantity.unknown > 0) flags.push('<span class="badge warn">含未知</span>');
  if (quantity.ambiguous > 0) flags.push('<span class="badge warn">含歧义</span>');
  if (quantity.estimated > 0) flags.push(`<span class="badge">估算 ${quantity.estimated}</span>`);
  if (quantity.missing > 0) flags.push(`<span class="badge warn">缺报 ${quantity.missing}</span>`);
  return flags.join("");
}

function equipmentList(strength) {
  const entries = Object.entries(strength?.equipment ?? {});
  if (entries.length === 0) return '<p class="strength-line">无装备条目</p>';
  const rows = entries.map(([id, item]) => {
    const flags = item.complete ? "" : ` <span class="badge warn">不完整</span>`;
    const est = item.estimated > 0 ? ` <span class="badge">估算 ${item.estimated}</span>` : "";
    return `<li><span>${escapeHtml(item.name || id)} <small>(${escapeHtml(id)})</small></span><span>${item.total}${flags}${est}</span></li>`;
  });
  return `<ul class="equip-list">${rows.join("")}</ul>`;
}

function strengthBlock(section, title, strength, extra = "") {
  if (!strength) {
    return `<div class="strength-block" data-section="${section}"><h3>${title}</h3><p class="strength-line">无数据</p></div>`;
  }
  const p = strength.personnel;
  const unallocated = strength.unallocatedLoss
    ? `<p class="strength-line warn">未分配聚合损失：人员 ${strength.unallocatedLoss.personnel}，装备 ${escapeHtml(JSON.stringify(strength.unallocatedLoss.equipment))}</p>`
    : "";
  return [
    `<div class="strength-block" data-section="${section}">`,
    `<h3>${title}</h3>`,
    `<p class="strength-line" data-personnel-total="${p.total}">人员 ${p.total} ${quantityFlags(p)}</p>`,
    `<p class="strength-line">装备合计 ${strength.equipmentTotal} ${strength.complete ? "" : '<span class="badge warn">数据不完整</span>'}</p>`,
    unallocated,
    extra,
    equipmentList(strength),
    "</div>",
  ].join("");
}

function standardBlock(node) {
  if (!node.standard) {
    return '<div class="strength-block" data-section="standard"><h3>标准编制对照</h3><p class="strength-line">未提供标准编制或模板</p></div>';
  }
  const actual = node.permanent?.personnel?.total ?? 0;
  const standard = node.standard.personnel?.total ?? 0;
  const delta = actual - standard;
  return [
    '<div class="strength-block" data-section="standard">',
    "<h3>标准编制对照</h3>",
    `<p class="strength-line" data-standard-personnel="${standard}">标准人员 ${standard} · 实际永久汇总 ${actual} · 差值 ${delta >= 0 ? "+" : ""}${delta}</p>`,
    `<p class="strength-line">标准装备合计 ${node.standard.equipmentTotal} · 实际装备合计 ${node.permanent?.equipmentTotal ?? 0}</p>`,
    equipmentList(node.standard),
    "</div>",
  ].join("");
}

export function renderNodeDetails(container, data, nodeId) {
  const node = data?.nodes?.[nodeId];
  if (!node) {
    container.innerHTML = '<p class="hint">未选择节点。</p>';
    return;
  }
  const deployment = node.deployment
    ? `${escapeHtml(node.deployment.name)}（${escapeHtml(node.deployment.id)}，${node.deployment.inherited ? "随上级继承部署" : "独立/锚定部署"}，${node.deployment.isHeadquarters ? "指挥部" : "部队"}）`
    : "未部署";
  const source = node.source
    ? `${escapeHtml(node.source.kind)}${node.source.note ? ` · ${escapeHtml(node.source.note)}` : ""}`
    : "未标注";
  container.innerHTML = [
    `<h2 class="detail-title">${escapeHtml(node.name)}</h2>`,
    `<p class="detail-sub">${escapeHtml(node.callsign ?? node.shortName ?? node.id)} · ${escapeHtml(node.id)}</p>`,
    '<dl class="kv">',
    `<dt>编制级别</dt><dd data-echelon="${escapeHtml(node.echelon.id)}">${escapeHtml(node.echelon.label)} (${escapeHtml(node.echelon.symbol)})</dd>`,
    `<dt>兵种/类型</dt><dd>${escapeHtml(node.branch ?? "未知")} / ${escapeHtml(node.type ?? "未知")}</dd>`,
    `<dt>阵营/体系</dt><dd>${escapeHtml(node.side)} · ${escapeHtml(node.system ?? "未标注")} · ${escapeHtml(node.country ?? "未标注")}</dd>`,
    `<dt>军事符号</dt><dd>${escapeHtml(node.sidc ?? node.symbolFallback ?? "回退符号")}</dd>`,
    `<dt>模板引用</dt><dd>${escapeHtml(node.templateId ?? "无")}</dd>`,
    `<dt>数据来源</dt><dd>${source}</dd>`,
    `<dt>部署</dt><dd>${deployment}</dd>`,
    "</dl>",
    strengthBlock("direct", "本级直属", node.direct),
    strengthBlock("permanent", "永久建制汇总", node.permanent),
    strengthBlock("operational", "当前作战兵力", node.operational, node.operational?.unallocatedLoss ? "" : ""),
    standardBlock(node),
  ].join("");
  container.dataset.nodeId = nodeId;
}
