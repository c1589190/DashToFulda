import { installIntel } from './intel.js';
import { seatName, sideName } from './intel-detail.js';
import { battleMap, eventsFor, battleCount } from './battle-map.js';
import { frontView } from './battle-front.js';
const branch = new URLSearchParams(location.search).get('branch');
import { battleUnits } from "./battles.js";
import { workspace } from "./workspace.js";
import { inspectTerrain } from './atlas.js';
import { national } from "./overview.js";
import { shortName, seatStyle } from "./cartography.js";
import { installCommandReview, readWorkbenchToken } from "./command-review.js";
const el = (id) => document.getElementById(id);
const canvas = el("map"),
  stage = el("stage"),
  panel = document.querySelector("aside");
import { isAnchor, sameGroup } from './command-overlay.js';
const layers = { relief: true, roads: true, rivers: true, towns: true, airports: true, units: true, reforger: true };
const labels = { normal: "正常", damaged: "受损", destroyed: "全毁" };
const unitParts = { tank: "坦克", ifv: "步战车" };
const equipment = (items) =>
  Object.entries(items)
    .map(([key, n]) => `${unitParts[key] ?? key} ${n}`)
    .join(" · ");
const airStatus = (a) =>
  `${labels[a.status]}${a.repairHoursRemaining ? " · " + a.repairHoursRemaining + " h" : ""}`;
const coords = (p) => p ? `${p.lon.toFixed(3)}°E ${p.lat.toFixed(3)}°N` : '场外';
const make = (tag, text) => {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
};
let map, battleLayer, intel, gmReview,
  windows,
  reviewPanel,
  reviewController,
  previewState = null,
  projection,
  node,
  selected,
  battleSite,
  beforeBattle,
  zoom = 1,
  offsetX = 0,
  offsetY = 0;
function paintMap() {
  if (node) map.draw(gmReview?.mapNode??node, layers, selected, zoom, offsetX, offsetY, battleSite, undefined, previewState);
  if (canvas.dataset.atlas === 'error') el('terrain-query').textContent = '战区图块读取失败，部分图层缺失';
}
function redraw() {
  paintMap();
}
function fit() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  const { fullWidth, fullHeight } = map.bounds;
  const ratio = Math.min(w / fullWidth, h / fullHeight) * zoom;
  const width = fullWidth * ratio,
    height = fullHeight * ratio;
  const clip = (v, max) => Math.max(-max, Math.min(max, v));
  // Keep the pointer anchored even while the theater is narrower than the viewport.
  offsetX = clip(offsetX, width / 2);
  offsetY = clip(offsetY, height / 2);
  redraw();
}
function changeZoom(factor, x = 0, y = 0) {
  const next = Math.max(1, Math.min(128, zoom * factor));
  offsetX = x + ((offsetX - x) * next) / zoom;
  offsetY = y + ((offsetY - y) * next) / zoom;
  zoom = next;
  fit();
}
function center(item) {
  const { fullWidth, fullHeight } = map.bounds;
  const ratio = Math.min(stage.clientWidth / fullWidth, stage.clientHeight / fullHeight);
  if (isAnchor(item)) {
    const points=node.state.units.filter(u=>sameGroup(item,u) && u.location).map(u=>map.xy(u.location));
    const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
    const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys), maxY=Math.max(...ys);
    zoom=Math.max(1,Math.min(8,stage.clientWidth*.68/((maxX-minX || 1)*ratio),stage.clientHeight*.62/((maxY-minY || 1)*ratio)));
    offsetX=(fullWidth-minX-maxX)*ratio*zoom/2;
    offsetY=(fullHeight-minY-maxY)*ratio*zoom/2;
    fit();
    return;
  }
  zoom = Math.max(zoom, Math.min(128, 2.5 / ratio));
  if (item.combatRadiusKm) {
    const pixels =
      (projection.terrain.grid.worldPixels * item.combatRadiusKm) /
      (2 * Math.PI * 6371 * Math.cos((item.location.lat * Math.PI) / 180));
    zoom = Math.max(
      1,
      Math.min(zoom, (Math.min(stage.clientWidth, stage.clientHeight) * 0.37) / (pixels * ratio)),
    );
  }
  const [x, y] = map.xy(item.location);
  offsetX = (fullWidth / 2 - x) * ratio * zoom;
  offsetY = (fullHeight / 2 - y) * ratio * zoom;
  fit();
}
function locateBattle(event, detail=false) {
  beforeBattle ??= { zoom, offsetX, offsetY };
  battleSite = event.site && { site:event.site, units:battleUnits(gmReview?.mapNode??node,event) };
  const front=event.review?.front;
  if (front?.disks.length) {
    const view=frontView(front,stage,event.desk ?? el('battle-map'),map,detail && event.site);
    zoom=view.zoom;offsetX=view.x;offsetY=view.y;
    fit();
  } else if (event.site) center({location:event.site});
  else redraw();
}
function clearBattle() {
  if (!beforeBattle) return;
  ({zoom,offsetX,offsetY}=beforeBattle);
  beforeBattle=undefined;
  battleSite=null;
  fit();
}
function focusOn(item, move) {
  if (battleSite) el("terrain-query").textContent = "点选地图查看高程与坡度";
  battleSite = null;
  selected = item?.id;
  windows.inspect(item);
  notifySelection();
  if (item?.location && (move || isAnchor(item))) {
    const layer = item.status ? "airports" : "units";
    if (!layers[layer]) el(layer).click();
    center(item);
  }
  redraw();
}
function group(box, title) {
  box.append(make("h3", title));
}
function reinforcementRows(list, state) {
  const entries = state.reinforcements ?? [];
  if (!entries.length) return;
  const arrived = entries.filter(item => item.arrived).length;
  group(list, `增援 · ${entries.length - arrived} 待到达，${arrived} 已到达`);
  const ordered = [...entries].sort((a,b) => Number(a.arrived) - Number(b.arrived) || a.hour - b.hour);
  for (const entry of ordered) {
    const unit = entry.arrived && state.units.find(u => u.id === entry.unitId);
    const owner = `${sideName(entry.side)} · ${seatName(entry.seat) ?? entry.seat}`;
    const when = `H+${entry.hour}`;
    const status = entry.arrived ? '已到达' : entry.remaining > 0 ? `剩余 ${entry.remaining} h` : '待入场';
    const line = make(unit ? 'button' : 'div', '');
    line.className = `row ${entry.side}`;
    line.dataset.search = `${entry.name} ${entry.unitId} ${owner} ${entry.seat} ${when} ${status} 增援`.toLowerCase();
    line.title = entry.basis;
    const name = make('span', entry.name);
    name.append(make('small', `${owner} · ${when}`));
    line.append(name, make('em', status));
    if (unit) line.onclick = () => focusOn(unit, true);
    list.append(line);
  }
}
function reforgerSiteRows(list, state) {
  const sites = state.reforgerSites ?? [];
  if (!sites.length) return;
  group(list, `返德者预置库点 · ${sites.length}（仅库址公开）`);
  for (const site of sites) {
    const line = make('div', '');
    line.className = 'row';
    line.dataset.search = `${site.name} ${site.siteId} ${site.town} ${site.region} 预置仓库`.toLowerCase();
    const name = make('span', site.name);
    name.append(make('small', `${site.region} · ${coords(site.location)}`));
    line.append(name, make('em', '库点'));
    list.append(line);
  }
}
function row(box, item, subtitle, value) {
  const button = make("button", "");
  button.className = "row " + item.side;
  button.dataset.id = item.id;
  button.dataset.search = [item.name, item.id, item.symbol?.label, item.commandGroup?.name, item.commandGroup?.code].join(" ").toLowerCase();
  const text = make("span", (isAnchor(item)?'★ ':'')+shortName(item));
  if (item.commandGroup) subtitle=`${item.commandGroup.name}${item.commandGroup.estimated?'（推定）':''} · ${subtitle}`;
  text.append(make("small", subtitle));
  button.append(text, make("em", value));
  button.title = item.name;
  button.onclick = () => {
    const layer = item.status ? "airports" : "units";
    if (!layers[layer]) el(layer).click();
    focusOn(item, true);
    if (innerWidth <= 910) {
      showPanel();
      el("terrain-query").textContent =
        item.name + " · " + (item.status ? airStatus(item) : `人员 ${item.personnel}`);
    }
  };
  box.append(button);
}
function render(index, options = {}) {
  if(!projection.nodes[index])return;
  const {follow=false,virtual,entry}=options;
  previewState = null;
  if (battleSite) el("terrain-query").textContent = "点选地图查看高程与坡度";
  battleSite = null;
  if(beforeBattle) {
    ({zoom,offsetX,offsetY}=beforeBattle);
    beforeBattle=undefined;
  }
  node = virtual??projection.nodes[index];
  battleLayer.update(node);
  // 自动跟进只更新时间点；主动点选侦察节点才打开情报层并切换审阅阶段。
  const reviewRecon = node.kind === 'recon' && !follow;
  intel.changeNode(reviewRecon);
  const reconButton = el('map-recon');
  if (reconButton) {
    const next = projection.nodes[index + 1];
    const target = next?.kind === 'recon' ? index + 1 : projection.nodes.findLastIndex((n,i) => i <= index && n.kind === 'recon');
    reconButton.hidden = target < 0;
    if (target >= 0) {
      reconButton.textContent = `${projection.nodes[target].label} 侦察回执`;
      reconButton.onclick = () => render(target);
    }
  }
  reviewController?.changeNode(node.openingHour ?? node.hour, !virtual && index === projection.nodes.length - 1, reviewRecon);
  const { units, airbases } = node.state,
    objects = [...units, ...airbases];
  const get = (id) => objects.find((item) => item.id === id);
  const latest = !virtual && index === projection.nodes.length - 1;
  el("latest").hidden = latest;
  const liveBranch=el('mode').dataset.liveBranch;
  el("mode").textContent = liveBranch ? `试验分支 · ${liveBranch}` : branch ? `分支复盘 · ${node.label}` : latest ? "当前战局" : `历史复盘 · ${node.label}`;
  el("round").textContent = node.trace
    ? `第 ${projection.nodes.slice(0, index + 1).filter(n => n.kind === 'commit').length} 轮${branch?'分支结果':'已发布'} · H+${node.trace.from} → ${node.label}`
    : node.kind === 'recon' ? '侦察已发布 · 查看敌情、报告与侦察覆盖' : node.kind === 'correction' ? '同刻更正 · 时钟未推进' : index ? '阶段记录不完整' : '战役开局';
  if(entry){
    el('mode').textContent=node.kind==='candidate'?'候选复核':'轮内进度';
    el('round').textContent=entry.title;
  }
  el("selected-time").textContent = node.label;
  el('timeline').querySelectorAll('button[data-hour]').forEach((button, i) => {
    button.classList.toggle("active", i === index);
    if (i === index) button.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    button.setAttribute("aria-current", i === index ? "step" : "false");
  });
  el("prev").disabled = !index;
  el("next").disabled = index === projection.nodes.length - 1;
  const list = el("state-list"),
    diff = el("diff"),
    changes = node.changesFromPrevious;
  list.replaceChildren();
  diff.replaceChildren();
  reinforcementRows(list, node.state);
  reforgerSiteRows(list, node.state);
  const inMap = airbases.filter(a => a.location).length;
  group(list, `机场 · ${airbases.length}（在图 ${inMap}，场外 ${airbases.length - inMap}）`);
  for (const a of airbases) row(list, a, coords(a.location), airStatus(a));
  for (const side of ["blue", "red"]) {
    group(list, side === "blue" ? "蓝方部队" : "红方部队");
    for (const u of units.filter((item) => item.side === side))
      row(list, u, equipment(u.equipment), `人员 ${u.personnel}`);
  }
  if (!changes) {
    group(diff, `H+${node.hour} 初始态`);
    diff.append(make("p", `${units.length} 支部队 · ${airbases.length} 座机场`));
    for (const a of airbases) row(diff, a, coords(a.location), airStatus(a));
  } else {
    const { unitMoves, losses, facilityChanges } = changes;
    group(diff, `位置变化 · ${unitMoves.length}`);
    for (const m of unitMoves)
      row(diff, get(m.unitId), `${m.from.lon}, ${m.from.lat} → ${m.to.lon}, ${m.to.lat}`, `${m.distanceKm} km`);
    group(diff, `本轮损失 · ${losses.reduce((n, l) => n + l.personnelDelta, 0)} 人`);
    if (changes.lossEvidence==='legacy-unverified') diff.append(make('p','旧档缺少事件，按部署估算，无法核实。'));
    for (const l of losses) {
      const unit=units.find(u=>u.formation.nodeId===l.unitId) ?? get(l.unitId);
      const detail=equipment(l.equipmentDelta) || '无装备损失';
      if(unit) row(diff,unit,detail,`人员 ${l.personnelDelta}`);
      else diff.append(make('p',`${l.name} · 人员 −${l.personnelDelta} · ${detail}`));
    }
    group(diff, `机场变化 · ${facilityChanges.length}`);
    for (const f of facilityChanges)
      row(
        diff,
        get(f.airbaseId),
        `${labels[f.fromStatus]} → ${labels[f.toStatus]}`,
        `修复 ${f.repairHoursBefore} → ${f.repairHoursAfter} h`,
      );
  }
  el("find-unit").oninput();
  windows.update(node);
  notifySelection();
  if (node.kind === 'recon') {
    diff.replaceChildren(make('p', '本节点显示期初部署。打开命令审阅，点预演查看侦察覆盖及回执。'));
  }
  gmReview?.select(node,options);
  redraw();
}
function showPanel(id) {
  panel.hidden = !id;
  if (id) windows.raisePanel();
  for (const key of ["reports", "roster"]) el(key).setAttribute("aria-pressed", key === id);
  el("find-unit").hidden = id !== "roster";
  if (!id) return;
  el("panel-title").textContent = el(id).textContent;
  el("diff").hidden = id === "roster";
  el("state-list").hidden = id === "reports";
  el("scroll").scrollTop = 0;
}
function notifySelection() {
  const unit = node.state.units.find((u) => u.id === selected);
  window.dispatchEvent(
    new CustomEvent("campaign:selection", { detail: { hour: node.hour, timelineNodeId: node.nodeId, nodeId: unit?.formation.nodeId ?? null } }),
  );
}
function controls() {
  window.addEventListener("campaign:locate", (e) => {
    if (e.detail?.hour !== node?.hour) return;
    const { deploymentId, nodeId } = e.detail;
    const u = node.state.units.find((v) => (deploymentId ? v.id === deploymentId : v.formation.nodeId === nodeId));
    if (u) focusOn(u, true);
  });
  el("latest").onclick = () => render(projection.nodes.length - 1,{follow:true});
  el("find-unit").oninput = () => {
    const q = el("find-unit").value.trim().toLowerCase();
    for (const row of el("state-list").querySelectorAll("[data-search]")) row.hidden = !row.dataset.search.includes(q);
  };
  for (const id of ["reports", "roster"])
    el(id).onclick = () => showPanel(el(id).getAttribute("aria-pressed") === "true" ? null : id);
  const workspaceApi = workspace(
    focusOn,
    projection.nodes,
    (battle) => {
      if (battle.review?.front) {
        el('journal').querySelector('.heading button').click();
        battleLayer.show(battle);
        return;
      }
      focusOn(null);
      if (!layers.units) el("units").click();
      showPanel();
      const { site } = battle;
      const units = battleUnits(node, battle);
      battleSite = { site, units };
      const [cx, cy] = map.xy(site);
      const grid = projection.terrain.grid;
      let extent = 1;
      for (const u of units) {
        const [x, y] = map.xy(u.location);
        const r =
          (grid.worldPixels * (u.combatRadiusKm ?? 0)) /
          (2 * Math.PI * 6371 * Math.cos((u.location.lat * Math.PI) / 180));
        extent = Math.max(extent, Math.abs(x - cx) + r, Math.abs(y - cy) + r);
      }
      const {fullWidth, fullHeight} = map.bounds;
      const ratio = Math.min(stage.clientWidth / fullWidth, stage.clientHeight / fullHeight);
      const journal = el("journal");
      const margin = journal.hidden ? 0 : Math.min(journal.offsetWidth + 24, stage.clientWidth * 0.4);
      const available = Math.min(stage.clientWidth - margin, stage.clientHeight);
      zoom = Math.max(1, Math.min(128, (available * 0.37) / (extent * ratio)));
      offsetX =
        (fullWidth / 2 - cx) * ratio * zoom +
        (journal.offsetLeft < stage.clientWidth / 2 ? margin : -margin) / 2;
      offsetY = (fullHeight / 2 - cy) * ratio * zoom;
      fit();
      el("terrain-query").textContent =
        `交战位置 · ${site.name}　${coords(site)} · 回合末部署　${units.map((u) => `${u.symbol?.label ?? u.name} ${u.combatRadiusKm ? u.combatRadiusKm + " km" : "半径未知"}`).join(" / ")}`;
    },
    render,
  );
  windows = workspaceApi;
  reviewPanel = workspaceApi.reviewPanel;

  el("close").onclick = () => showPanel();
  if (innerWidth <= 910) showPanel();
  for (const [key, title, color] of [
    ["relief", "地形", "#a2bb8a"],
    ["roads", "道路", "#ef9c54"],
    ["rivers", "河流", "#60b8dd"],
    ["towns", "地名", "#e5ddbd"],
    ["airports", "机场", "#e3c179"],
    ["units", "兵牌", "#ce8074"],
    ["battles", "战斗", "#efcf8d"],
    ["reforger", "预置库", "#d4a017"],
    ...(map.atlas ? [
      ['forest', '森林', '#439562'], ['built', '建成区', '#967c85'], ['rail', '铁路', '#a397ae'],
      ['history', '1980 国界', '#bc7b93'], ['modern', '现代判胜界', '#a48a76'],
      ['sites', '设施 · ◇推断桥', '#e9c491'],
    ] : []),
  ]) {
    const button = make("button", title);
    button.id = key;
    button.style.setProperty("--key", color);
    layers[key] = key !== 'modern';
    button.setAttribute('aria-pressed', layers[key]);
    button.onclick = () => {
      layers[key] = !layers[key];
      button.setAttribute("aria-pressed", layers[key]);
      el("legend").hidden = !layers.relief;
      redraw();
    };
    el("toggles").append(button);
  }
  el("layer-switch").onclick = () => {
    el("toggles").hidden = !el("toggles").hidden;
    el("layer-switch").setAttribute("aria-expanded", !el("toggles").hidden);
  };
  document.querySelector('.track').hidden = projection.nodes.length < 2;
  let roundNumber = 0;
  projection.nodes.forEach((n, i) => {
    const b = make('button', n.label);
    b.dataset.hour = n.hour;
    if (n.nodeId) b.dataset.timelineNode = n.nodeId;
    if (n.kind === 'recon') b.append(' 侦察');
    else b.append(make('small', n.kind === 'correction' ? `更正 · ${n.nodeId.slice(-5)}` : i ? `第 ${++roundNumber} 轮` : '开局'));
    b.onclick = () => render(i);
    const total = battleCount(eventsFor(n));
    if (total) b.append(make('small', `⚔ ${total}`));
    el("timeline").append(b);
  });
  const step=by=>{
    const buttons=[...el('timeline').querySelectorAll('button:not(#timeline-pending)')];
    buttons[buttons.findIndex(b=>b.classList.contains('active'))+by]?.click();
  };
  el('prev').onclick=()=>step(-1);
  el('next').onclick=()=>step(1);
  el("reset").onclick = () => {
    reviewController?.clear();
    zoom = 1;
    offsetX = offsetY = 0;
    fit();
  };
  el("in").onclick = () => changeZoom(1.25);
  el("out").onclick = () => changeZoom(0.8);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!e.deltaY) return;
    const r = stage.getBoundingClientRect();
    const delta = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? r.height : 1);
    changeZoom(1.15 ** Math.max(-2, Math.min(2, -delta/100)), e.clientX - r.x - r.width / 2, e.clientY - r.y - r.height / 2);
  }, {passive:false});
  let drag,
    moved = false;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = [e.clientX, e.clientY, offsetX, offsetY];
    moved = false;
  };
  let highlighted;
  function highlight(item) {
    if (highlighted === item?.id) return;
    highlighted = item?.id;
    canvas.title = item?.name ?? '';
    canvas.style.cursor = item ? 'pointer' : '';
    if (node) map.draw(gmReview?.mapNode??node, layers, selected, zoom, offsetX, offsetY, battleSite, highlighted, previewState);
  }
  canvas.onpointerleave = () => highlight(null);
  canvas.onpointermove = (e) => {
    if (!drag) {
      const rect = canvas.getBoundingClientRect();
      const x=e.clientX-rect.left, y=e.clientY-rect.top;
      const marker=battleLayer.marker(x,y);
      highlight(marker ? {id:`battle:${marker.x}:${marker.y}`, name:marker.items.length>1 ? `查看 ${marker.items.length} 条接战记录` :
        marker.items[0].contact ? '查看未交火接触面' : '查看战斗详情'} : map.hit(x,y)?.[0]);
      return;
    }
    const dx = e.clientX - drag[0],
      dy = e.clientY - drag[1];
    if (Math.hypot(dx, dy) > 4) moved = true;
    if (moved) {
      offsetX = drag[2] + dx;
      offsetY = drag[3] + dy;
      fit();
    }
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onclick = (e) => {
    if (moved) return;
    const r = canvas.getBoundingClientRect(),
      x = e.clientX - r.x,
      y = e.clientY - r.y;
    if (battleLayer.hit(x, y)) return;
    const items = map.hit(x, y);
    if (battleLayer.focus?.review?.front) {
      battleLayer.selectSource(items?.[0]?.id);
      redraw();
      return;
    }
    if (items?.length && !items[0].status && canvas.dataset.detail==='side' && !battleSite) {
      changeZoom(2.25/zoom, x-r.width/2, y-r.height/2);
    } else if (items?.length > 1) {
      focusOn(null);
      windows.stack(items);
    } else focusOn(items?.[0]);
    void inspectTerrain(el('terrain-query'), map, projection.terrain.grid, x, y);
  };
  new ResizeObserver(()=>{
    const event=battleLayer.focus;
    if(event?.review?.front) locateBattle(event);
    else fit();
  }).observe(stage);
  fit();
}
async function get(path) {
  const res = await fetch(path,branch && path.startsWith('/api/projection') ? {headers:{'x-fulda-workbench':'local'}} : undefined);
  if (!res.ok) throw Error("无法读取复盘数据，请检查演示存档与地图文件");
  return res.json();
}

async function init() {
  const [data, vectors] = await Promise.all([get('/api/projection'+(branch?`?branch=${encodeURIComponent(branch)}`:'')), get('/layers.json')]);
  if (branch) {
    const back = make('button','返回正式线'); back.id='back-formal'; back.title=`分支：${branch}`;
    back.onclick=()=>location.assign(location.pathname); el('intel-toggle').before(back);
  }
  // 侦察生效点不是正式提交，复用期初部署，不能带入轮末战果或更正节点身份。
  data.nodes = data.nodes.flatMap((n, i, nodes) => {
    const hour = n.trace?.reconHour, previous = nodes[i - 1];
    if (!previous || !(hour > previous.hour && hour < n.hour) || n.trace.from !== previous.hour) return [n];
    return [{ kind: 'recon', label: `H+${hour}`, hour, openingHour: previous.hour,reconRef:n.trace.reconRef,
      state: previous.state, changesFromPrevious: null }, n];
  });
  const latest=data.nodes.at(-1);
  if(data.liveReconHour>latest.hour && latest.hour===data.currentHour){
    data.nodes.push({kind:'recon',label:`H+${data.liveReconHour}`,hour:data.liveReconHour,openingHour:latest.hour,reconRef:data.progress?.recon,
      state:latest.state,changesFromPrevious:null});
  }
  projection = data;
  if (
    ["originPixelX", "originPixelY", "worldPixels", "width", "height"].some(
      (k) => vectors.grid[k] !== data.terrain.grid[k],
    )
  )
    throw Error("地图图层范围与地形不一致");
  const palette=data.counterColors ?? {};
  const legend=make('details'); legend.id='counter-key';
  legend.append(make('summary','兵牌图例'), make('small','远景数字为各阵营可见单位数，含总部。点击数字展开。'));
  const seen=new Set();
  for(const n of data.nodes) for(const u of n.state.units){
    const seat=u.formation?.seat, key=seat ?? u.side;
    if(seen.has(key)||u.hidden||u.visible===false)continue;
    seen.add(key);
    const {color,ink,label}=seatStyle(seat,u.side,palette);
    const chip=make('span',label); chip.style.backgroundColor=color;chip.style.color=ink;legend.append(chip);
  }
  stage.append(legend);
  battleLayer = battleMap(stage, locateBattle, clearBattle, unit=>windows.inspect(unit),e=>gmReview?.focus(e));
  const recons = data.nodes.flatMap((n,index) => n.kind === 'recon' ? [{ hour:n.hour, opening:n.openingHour,
    commit:data.nodes[index+1]?.nodeId, closing:data.nodes[index+1]?.hour, open:()=>render(index) }] : []);
  if (recons.length) {
    const button = make('button', '侦察回执');
    button.id = 'map-recon';
    el('battle-count').before(button);
  }
  const totals = data.nodes.map(n => battleCount(eventsFor(n)));
  const total = totals.reduce((a,b)=>a+b,0);
  const summary = make('button', `全局 ${total} 场`);
  summary.id = 'battle-total';
  summary.disabled = total === 0;
  summary.title = '跳至最近一次有战斗的节点';
  summary.onclick = () => {
    render(totals.findLastIndex(count => count > 0));
    el('battle-count').click();
  };
  el('battle-count').after(summary);
  map = await national(canvas, data.terrain.grid, vectors, paintMap, {palette, battles: battleLayer});
  if (!map.atlas) el('terrain-query').textContent = '未安装战区包 · 仅富尔达样例可点查';
  const south = data.nodes[0].state.units.some(u => u.id === 'blue-south-hq');
  intel = installIntel(data.terrain.grid, vectors, () => {
    if(node.kind==='candidate'||node.kind==='progress')return null;
    if(node.kind==='recon')return `${node.openingHour}-recon`;
    return node.parentId!==undefined?node.nodeId:String(node.hour);
  }, south, branch);
  if (data.capabilities?.operations) {
    const { installOperations } = await import('/operations.js');
    installOperations();
  }
  if(!branch){
    const {installGMReview}=await import('/gm-timeline.js');
    gmReview=installGMReview(data,render,battleLayer,e=>{if(e.site)center({location:e.site});else redraw()});
    const { installTimeline } = await import('/timeline-desk.js');
    installTimeline(data.campaignId, location => {
      center({ location });
      fit();
    }, (id, hour) => {
      const i = projection.nodes.findIndex(item => item.nodeId ? item.nodeId === id : item.hour === hour);
      if (i >= 0) render(i);
    }, recons,gmReview,!!data.capabilities?.manage);
  }
  // 同步安装底条和首帧，避免点击早于异步模块加载，随后被初始节点覆盖。
  controls();
  const token = readWorkbenchToken();
  el('review-toggle').hidden = !data.commandReview;
  el('review-desk-toggle').hidden=!data.capabilities?.review;
  el('chat-toggle').hidden=!data.capabilities?.chat;
  if (reviewPanel && data.commandReview) {
    reviewController = installCommandReview({
      campaignId: data.campaignId,
      locate(id, point, route) {
        const rect = reviewPanel.win.getBoundingClientRect();
        const narrow = rect.width > stage.clientWidth * .65;
        if (route) {
          const { fullWidth, fullHeight } = map.bounds;
          const width = stage.clientWidth, height = stage.clientHeight;
          const ratio = Math.min(width / fullWidth, height / fullHeight);
          const pixels = route.map(p => map.xy(p));
          const xs = pixels.map(p => p[0]), ys = pixels.map(p => p[1]);
          const left = Math.min(...xs), right = Math.max(...xs);
          const top = Math.min(...ys), bottom = Math.max(...ys);
          const visibleW = width - (narrow ? 0 : rect.width);
          const visibleH = height - (narrow ? rect.height : 0);
          zoom = Math.max(1, Math.min(128, visibleW * .72 / ((right-left || 1)*ratio), visibleH * .6 / ((bottom-top || 1)*ratio)));
          offsetX = (fullWidth - left - right) * ratio * zoom / 2;
          offsetY = (fullHeight - top - bottom) * ratio * zoom / 2;
        } else {
          const location = point ?? [...node.state.units, ...node.state.airbases].find(u => u.id === id)?.location;
          if (!Number.isFinite(location?.lon) || !Number.isFinite(location?.lat)) return;
          center({ location });
        }
        battleSite = null;
        if (narrow) offsetY -= rect.height / 2;
        else offsetX += (rect.left < stage.clientWidth / 2 ? 1 : -1) * rect.width / 2;
        fit();
      },
      ...reviewPanel,
      token,
      onPreview: (preview) => {
        intel.changeNode(false);
        previewState = preview;
        redraw();
      },
      onClearPreview: () => {
        previewState = null;
        redraw();
      },
    });
  }
  const selectedNode = new URLSearchParams(location.search).get('node');
  const requestedIndex = branch && selectedNode ? data.nodes.findIndex(n=>n.nodeId===selectedNode) : -1;
  render(requestedIndex<0 ? data.nodes.length-1 : requestedIndex, { follow: requestedIndex < 0 });
  el("current-time").textContent = data.currentLabel;
  if (data.follow && !branch) {
    const {installFollow}=await import('/gm-follow.js');
    void gmReview.refresh();
    installFollow(data,()=>node,gmReview);
  }
  if (data.capabilities?.dice && !branch) {
    const {installDice}=await import('/dice.js');
    installDice((event,desk,detail)=>{
      if(!event?.map) battleLayer.preview(null);
      if (!event) {battleSite=null;fit();return;}
      if (node!==projection.nodes.at(-1)) render(projection.nodes.length-1, { follow: true });
      else intel.changeNode(false);
      if (event.map) {
        showPanel();
        const preview={desk,site:event.map.site,review:{front:event.map.front,forces:event.forces}};
        battleLayer.preview(preview);
        locateBattle(preview,detail);
        return;
      }
      const units=event.forces.map(f=>{
        const u=node.state.units.find(row=>row.id===f.id);
        return u && {...u,location:f.position};
      }).filter(Boolean);
      const midpoint=key=>event.forces.reduce((sum,f)=>sum+f.position[key],0)/event.forces.length;
      const site={lon:midpoint('lon'),lat:midpoint('lat')};
      battleSite={site,units};
      center({location:site});
    },id=>projection.nodes.at(-1).state.units.find(u=>u.id===id && !u.hidden && u.visible!==false)?.name,
      ()=>gmReview.following && !document.querySelector('dialog[open]:not(#dice-desk)'));
  }
  el("loading").hidden = true;
}
init().catch((e) => {
  el("loading").textContent = e.message;
});
