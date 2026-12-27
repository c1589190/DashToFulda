import { isAnchor, sameGroup, roleName } from './command-overlay.js';
const hq = (u) => !u.commandGroup && u.symbol?.arm === "headquarters";
const names = { blue: "蓝方", red: "红方", fulda: "富尔达", northag: "北德", south: "南德", hq: "总部" };
const label = (s) =>
  s
    ? s
        .split(":")
        .map((k) => names[k] ?? k)
        .join(" · ")
    : "未配属";
function add(box, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  box.append(el);
  return el;
}
function link(box, u, select, text = u.name) {
  const b = add(box, "button", text);
  b.className = `row ${u.side}`;
  b.dataset.id = u.id;
  b.onclick = () => select(u, true);
  return b;
}
function confirmation(n, seat) {
  if(n.trace && n.trace.seats===undefined)return '确认明细受限';
  const entry = n.trace?.confirmations.find((c) => c.seat === seat);
  return entry?.dm ? "DM 已确认" : entry ? "DM 确认未核实" : "无确认记录";
}
export function directory(box, n, select) {
  box.replaceChildren();
  add(box, "p", n.trace ? `H+${n.trace.from} → ${n.label}　${n.trace.seats===undefined?'确认明细受限':`冻结 ${n.trace.seats} 席`}` : "本节点无已发布收单记录");
  const commands = n.state.units.filter(hq);
  for (const u of commands) {
    const b = link(box, u, select);
    add(b, "em", confirmation(n, u.formation.seat));
  }
  for (const entry of n.trace?.confirmations ?? [])
    if (!commands.some((u) => u.formation.seat === entry.seat))
      add(box, "p", `${label(entry.seat)} · ${confirmation(n, entry.seat)} · 无关联驻地`);
  add(box, "h3", "授权与签署");
  add(box, "p", "GA 参谋 · 起草者未留档");
  add(box, "p", `GM 主持 · ${n.trace?.gm ? (n.trace.signed ? "签署摘要匹配" : "签署摘要异常") : "无签署记录"}`);
  add(box, "small", "仅列已发布记录。选择指挥部可查看驻地和配属。");
}
const intents = {
  "move-north": "向富尔达北侧机动",
  pressure: "保持压迫",
  delay: "组织迟滞防御",
  secure: "守住要点",
  advance: "向富尔达推进",
  contact: "维持接触",
  redeploy: "调整部署",
  defend: "继续固守",
};
function decisions(box, seat, nodes, n, visit) {
  add(box, "h3", "历轮决策 · 公开摘要");
  if (n === nodes[0]) add(box, "small", "开局尚无已发布决策");
  for (let i = nodes.indexOf(n); i > 0; i--) {
    const step = nodes[i],
      record = step.trace?.confirmations.find((x) => x.seat === seat);
    const title = record
      ? (intents[record.publicIntent] ??
        { command: "下达命令 · 意图未留档", request: "提出请求", hold: "维持现状", transfer: "调拨" }[
          record.kind
        ] ??
        "未知")
      : "未留档";
    const row = add(box, "button", `第 ${i} 轮　${nodes[i - 1].label} → ${step.label}　${title}`);
    row.className = "decision";
    row.onclick = () => visit(i);
    if (record?.units.length)
      add(
        row,
        "small",
        record.units.map((id) => step.state.units.find((u) => u.id === id)?.name ?? id).join("、"),
      );
  }
}
export function dossier(box, n, u, select, nodes, visit) {
  box.replaceChildren();
  box.scrollTop = 0;
  const units = n.state.units,
    f = u.formation;
  add(box, "h3", u.name);
  add(box, 'small', u.location ? `${u.symbol?.label ?? u.id}　${u.location.lon}°E · ${u.location.lat}°N` : `${u.id} · 场外`);
  if(u.commandGroup){
    const group=u.commandGroup;
    add(box,'h3',`${group.name} · ${group.code}`);
    add(box,'small',`${roleName(u)}${group.estimated?' · 归属推定':''} · 席位 ${label(f?.seat)}`);
    if(isAnchor(u)){
      const members=units.filter(v=>v!==u && sameGroup(u,v));
      add(box,'p',`编制所属 · 在场 ${members.length} 牌（含跨席单位）`);
      for(const v of members){
        const b=link(box,v,select);
        add(b,'em',`${v.commandGroup.estimated?'推定 · ':''}${label(v.formation?.seat)}`);
      }
    } else {
      const anchor=units.find(v=>sameGroup(u,v) && isAnchor(v));
      if(anchor)link(box,anchor,select,`查看全组 · ${anchor.name}`);
    }
  }
  if (!f) {
    if (u.role) add(box, 'p', `${u.side === 'civilian' ? '民用' : u.side === 'blue' ? '蓝方' : '红方'} · ${u.role} · ${u.main ? '主用' : '非主用'}`);
    add(
      box,
      "p",
      `机场状态 ${{ normal: "正常", damaged: "受损", destroyed: "全毁" }[u.status] ?? u.status}　剩余修复 ${u.repairHoursRemaining} h`,
    );
    return;
  }
  if (u.combatRadiusKm) add(box, 'p', `作战半径 ${u.combatRadiusKm} km · ${u.radiusEstimated ? '估算示意' : '地图示意'}`);
  const parent = units.find((v) => v.formation.nodeId === f.parentId);
  if (parent) link(box, parent, select, `建制上级　${parent.name}`);
  else add(box, "p", `建制上级　${f.parent ?? "无"}`);
  if (hq(u)) {
    add(box, "p", `${label(f.seat)}　${confirmation(n, f.seat)}`);
    decisions(box, f.seat, nodes, n, visit);
    add(box, "small", "合成驻地 · GA 起草者未留档 · 下表仅计指挥部直属兵力");
  } else {
    const command = units.find((v) => hq(v) && v.formation.seat === f.seat);
    if (command) link(box, command, select, `当前指挥　${command.name}`);
    else add(box, "p", `当前配属　${label(f.seat)}`);
  }
  const table = add(box, "table", "");
  function row(...cells) {
    const tr = add(table, "tr", "");
    for (const value of cells) add(tr, "td", value ?? "未知");
  }
  row("类别", "现有", "标准", "累计损失");
  row("人员", u.personnel, f.template?.personnel, u.losses.personnel);
  for (const k of new Set([
    ...Object.keys(u.equipment),
    ...Object.keys(f.template?.equipment ?? {}),
    ...Object.keys(u.losses.equipment),
  ]))
    row(
      { tank: "坦克", ifv: "步战车" }[k] ?? k,
      u.equipment[k],
      f.template?.equipment[k],
      u.losses.equipment[k] ?? 0,
    );
  const children = units.filter((v) => v.formation.parentId === f.nodeId);
  if (hq(u)) {
    const members = units.filter((v) => v !== u && f.seat && v.formation.seat === f.seat);
    add(box, "h3", `当前直接配属 · ${members.length}`);
    for (const v of members) {
      const b = link(box, v, select);
      add(b, "em", `${v.personnel} 人`);
    }
    if (
      members.length &&
      members.length === f.children.length &&
      children.length === members.length &&
      children.every((v) => members.includes(v))
    ) {
      add(box, "small", "当前直接配属与建制下级一致");
      return;
    }
  }
  add(box, "h3", `建制下级 · ${f.children.length}`);
  for (const v of children) link(box, v, select);
  if (f.children.length > children.length) add(box, "small", f.children.join("、"));
  if (!f.children.length) add(box, "small", "暂无下级编制记录");
}
