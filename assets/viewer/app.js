import { installIntel } from './intel.js';
import { battleUnits } from "./battles.js";
import { workspace } from "./workspace.js";
import { national } from "./overview.js";
import { shortName } from "./cartography.js";
const el = (id) => document.getElementById(id);
const canvas = el("map"),
  stage = el("stage"),
  panel = document.querySelector("aside");
const layers = { relief: true, roads: true, rivers: true, towns: true, airports: true, units: true };
const labels = { normal: "正常", damaged: "受损", destroyed: "全毁" };
const unitParts = { tank: "坦克", ifv: "步战车" };
const equipment = (items) =>
  Object.entries(items)
    .map(([key, n]) => `${unitParts[key] ?? key} ${n}`)
    .join(" · ");
const airStatus = (a) =>
  `${labels[a.status]}${a.repairHoursRemaining ? " · " + a.repairHoursRemaining + " h" : ""}`;
const coords = (p) => `${p.lon.toFixed(3)}°E ${p.lat.toFixed(3)}°N`;
const make = (tag, text) => {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
};
let map,
  windows,
  projection,
  node,
  elevation,
  slope,
  selected,
  battleSite,
  zoom = 1,
  offsetX = 0,
  offsetY = 0;
function redraw() {
  if (!el("sample-pin").hidden) {
    el("sample-pin").hidden = true;
    el("terrain-query").textContent = "点选地图查看高程与坡度";
  }
  if (node) map.draw(node, layers, selected, zoom, offsetX, offsetY, battleSite);
}
function fit() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  const { fullWidth, fullHeight } = projection.terrain.grid;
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
  const { fullWidth, fullHeight } = projection.terrain.grid;
  const ratio = Math.min(stage.clientWidth / fullWidth, stage.clientHeight / fullHeight);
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
function focusOn(item, move) {
  if (battleSite) el("terrain-query").textContent = "点选地图查看高程与坡度";
  battleSite = null;
  selected = item?.id;
  windows.inspect(item);
  notifySelection();
  if (item && move) {
    const layer = item.status ? "airports" : "units";
    if (!layers[layer]) el(layer).click();
    center(item);
  }
  redraw();
}
function group(box, title) {
  box.append(make("h3", title));
}
function row(box, item, subtitle, value) {
  const button = make("button", "");
  button.className = "row " + item.side;
  button.dataset.id = item.id;
  button.dataset.search = [item.name, item.id, item.symbol?.label].join(" ").toLowerCase();
  const text = make("span", shortName(item));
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
function render(index) {
  if (battleSite) el("terrain-query").textContent = "点选地图查看高程与坡度";
  battleSite = null;
  node = projection.nodes[index];
  const { units, airbases } = node.state,
    objects = [...units, ...airbases];
  const get = (id) => objects.find((item) => item.id === id);
  const latest = index === projection.nodes.length - 1;
  el("latest").hidden = latest;
  el("mode").textContent = latest ? "当前战局" : `历史复盘 · ${node.label}`;
  el("round").textContent = node.trace
    ? `第 ${index} 轮已发布 · H+${node.trace.from} → ${node.label}`
    : index
      ? "阶段记录不完整"
      : "战役开局";
  el("selected-time").textContent = node.label;
  [...el("timeline").children].forEach((button, i) => {
    button.classList.toggle("active", i === index);
    button.setAttribute("aria-current", i === index ? "step" : "false");
  });
  el("prev").disabled = !index;
  el("next").disabled = index === projection.nodes.length - 1;
  const list = el("state-list"),
    diff = el("diff"),
    changes = node.changesFromPrevious;
  list.replaceChildren();
  diff.replaceChildren();
  group(list, `机场 · ${airbases.length}`);
  for (const a of airbases) row(list, a, coords(a.location), airStatus(a));
  for (const side of ["blue", "red"]) {
    group(list, side === "blue" ? "蓝方部队" : "红方部队");
    for (const u of units.filter((item) => item.side === side))
      row(list, u, equipment(u.equipment), `人员 ${u.personnel}`);
  }
  if (!changes) {
    group(diff, "H+0 初始态");
    diff.append(make("p", `${units.length} 支部队 · ${airbases.length} 座机场`));
    for (const a of airbases) row(diff, a, coords(a.location), airStatus(a));
  } else {
    const { unitMoves, losses, facilityChanges } = changes;
    group(diff, `位置变化 · ${unitMoves.length}`);
    for (const m of unitMoves)
      row(diff, get(m.unitId), `${m.from.lon}, ${m.from.lat} → ${m.to.lon}, ${m.to.lat}`, `${m.distanceKm} km`);
    group(diff, `本轮损失 · ${losses.reduce((n, l) => n + l.personnelDelta, 0)} 人`);
    for (const l of losses)
      row(diff, get(l.unitId), equipment(l.equipmentDelta) || "无装备损失", `人员 ${l.personnelDelta}`);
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
  const v = node.state.victory;
  el("verdict").hidden = !v;
  if (v)
    el("verdict").textContent =
      `H+${v.hour} 越境 · ${{ red: "红方胜利", blue: "蓝方胜利", draw: "平局" }[v.winner]}`;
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
    new CustomEvent("campaign:selection", { detail: { hour: node.hour, nodeId: unit?.formation.nodeId ?? null } }),
  );
}
function controls() {
  window.addEventListener("campaign:locate", (e) => {
    if (e.detail?.hour !== node?.hour) return;
    const { sample, deploymentId, nodeId } = e.detail;
    if (sample) {
      focusOn(null);
      showPanel();
      center(sample);
      el("terrain-query").textContent = `合成样例驻地 · ${sample.name}　${coords(sample.location)}`;
      el("sample-pin").hidden = false;
      return;
    }
    const u = node.state.units.find((v) => (deploymentId ? v.id === deploymentId : v.formation.nodeId === nodeId));
    if (u) focusOn(u, true);
  });
  el("latest").onclick = () => render(projection.nodes.length - 1);
  el("find-unit").oninput = () => {
    const q = el("find-unit").value.trim().toLowerCase();
    for (const row of el("state-list").querySelectorAll("button")) row.hidden = !row.dataset.search.includes(q);
  };
  for (const id of ["reports", "roster"])
    el(id).onclick = () => showPanel(el(id).getAttribute("aria-pressed") === "true" ? null : id);
  windows = workspace(
    focusOn,
    projection.nodes,
    (battle) => {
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
      const ratio = Math.min(stage.clientWidth / grid.fullWidth, stage.clientHeight / grid.fullHeight);
      const journal = el("journal");
      const margin = journal.hidden ? 0 : Math.min(journal.offsetWidth + 24, stage.clientWidth * 0.4);
      const available = Math.min(stage.clientWidth - margin, stage.clientHeight);
      zoom = Math.max(1, Math.min(128, (available * 0.37) / (extent * ratio)));
      offsetX =
        (grid.fullWidth / 2 - cx) * ratio * zoom +
        (journal.offsetLeft < stage.clientWidth / 2 ? margin : -margin) / 2;
      offsetY = (grid.fullHeight / 2 - cy) * ratio * zoom;
      fit();
      el("terrain-query").textContent =
        `交战位置 · ${site.name}　${coords(site)} · 回合末部署　${units.map((u) => `${u.symbol?.label ?? u.name} ${u.combatRadiusKm ? u.combatRadiusKm + " km" : "半径未知"}`).join(" / ")}`;
    },
    render,
  );

  el("close").onclick = () => showPanel();
  if (innerWidth <= 910) showPanel();
  for (const [key, title, color] of [
    ["relief", "地形", "#a2bb8a"],
    ["roads", "道路", "#ef9c54"],
    ["rivers", "河流", "#60b8dd"],
    ["towns", "地名", "#e5ddbd"],
    ["airports", "机场", "#e3c179"],
    ["units", "兵牌", "#ce8074"],
  ]) {
    const button = make("button", title);
    button.id = key;
    button.style.setProperty("--key", color);
    button.setAttribute("aria-pressed", "true");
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
  if (innerWidth <= 610) el("layer-switch").click();
  projection.nodes.forEach((n, i) => {
    const b = make("button", n.label);
    b.dataset.hour = n.hour;
    b.append(make("small", i ? `第 ${i} 轮` : "开局"));
    b.onclick = () => render(i);
    el("timeline").append(b);
  });
  el("prev").onclick = () => render(projection.nodes.indexOf(node) - 1);
  el("next").onclick = () => render(projection.nodes.indexOf(node) + 1);
  el("reset").onclick = () => {
    zoom = 1;
    offsetX = offsetY = 0;
    fit();
  };
  el("in").onclick = () => changeZoom(1.25);
  el("out").onclick = () => changeZoom(0.8);
  canvas.onwheel = (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    changeZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.x - r.width / 2, e.clientY - r.y - r.height / 2);
  };
  let drag,
    moved = false;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = [e.clientX, e.clientY, offsetX, offsetY];
    moved = false;
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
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
    const items = map.hit(x, y);
    if (items?.length > 1) {
      focusOn(null);
      windows.stack(items);
    } else focusOn(items?.[0]);
    const [px, py] = map.point(x, y);
    const { grid: g, elevation: dem, slope: sl } = projection.terrain;
    const lon = ((px + g.tileX * 256) / g.worldPixels) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (py + g.tileY * 256)) / g.worldPixels))) * 180) / Math.PI;
    const col = Math.floor(px - g.crop.col),
      row = Math.floor(py - g.crop.row),
      i = row * g.width + col;
    el("terrain-query").textContent =
      col < 0 ||
      row < 0 ||
      col >= g.width ||
      row >= g.height ||
      elevation[i] === dem.nodata ||
      slope[i] === sl.nodata
        ? `${lon.toFixed(3)}°E ${lat.toFixed(3)}°N · 无精确地形数据`
        : `栅格 (${col}, ${row})　高程 ${elevation[i]} 米　坡度 ${(slope[i] * sl.scale).toFixed(2)}°`;
  };
  new ResizeObserver(fit).observe(stage);
  fit();
}
async function get(path, binary = false) {
  const res = await fetch(path);
  if (!res.ok) throw Error("无法读取复盘数据，请检查演示存档与地图文件");
  return binary ? res.arrayBuffer() : res.json();
}

async function init() {
  const [data, dem, sl, vectors] = await Promise.all([
    get("/api/projection"),
    get("/api/terrain/elevation.bin", true),
    get("/api/terrain/slope.bin", true),
    get("/layers.json"),
  ]);
  projection = data;
  elevation = new Int16Array(dem);
  slope = new Uint16Array(sl);
  if (
    ["originPixelX", "originPixelY", "worldPixels", "width", "height"].some(
      (k) => vectors.grid[k] !== data.terrain.grid[k],
    )
  )
    throw Error("地图图层范围与地形不一致");
  map = await national(canvas, data.terrain.grid, vectors);
  installIntel(data.terrain.grid, vectors, () => node.hour);
  controls();
  render(data.nodes.length - 1);
  el("current-time").textContent = data.currentLabel;
  el("loading").hidden = true;
}
init().catch((e) => {
  el("loading").textContent = e.message;
});
