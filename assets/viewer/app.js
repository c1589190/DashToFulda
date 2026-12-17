import { workspace } from "./workspace.js";
import { national } from "./overview.js";
import { atlas, shortName } from "./cartography.js";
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
  overview,
  local,
  projection,
  node,
  elevation,
  slope,
  selected,
  zoom = 1,
  offsetX = 0,
  offsetY = 0;
function redraw() {
  map.draw(node, layers, selected);
}
function fit() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  const ratio = Math.min(w / canvas.width, h / canvas.height) * zoom;
  const width = canvas.width * ratio,
    height = canvas.height * ratio;
  const clip = (v, max) => Math.max(-max, Math.min(max, v));
  offsetX = clip(offsetX, Math.max(0, (width - w) / 2));
  offsetY = clip(offsetY, Math.max(0, (height - h) / 2));
  Object.assign(canvas.style, {
    width: `${width}px`,
    height: `${height}px`,
    left: `${(w - width) / 2 + offsetX}px`,
    top: `${(h - height) / 2 + offsetY}px`,
  });
}
function changeZoom(factor, x = 0, y = 0) {
  const next = Math.max(1, Math.min(4, zoom * factor));
  offsetX = x + ((offsetX - x) * next) / zoom;
  offsetY = y + ((offsetY - y) * next) / zoom;
  zoom = next;
  fit();
}
function center(item) {
  const [x, y] = map.xy(item.location),
    scale = canvas.getBoundingClientRect().width / canvas.width;
  offsetX = (canvas.width / 2 - x) * scale;
  offsetY = (canvas.height / 2 - y) * scale;
  fit();
}
function focusOn(item, move) {
  selected = item?.id;
  windows.inspect(item);
  if (item && move) center(item);
  redraw();
}
function group(box, title) {
  box.append(make("h3", title));
}
function row(box, item, subtitle, value) {
  const button = make("button", "");
  button.className = "row " + item.side;
  button.dataset.id = item.id;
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
  node = projection.nodes[index];
  const { units, airbases } = node.state,
    objects = [...units, ...airbases];
  const get = (id) => objects.find((item) => item.id === id);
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
  windows.update(node);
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
  if (!id) return;
  el("panel-title").textContent = el(id).textContent;
  el("diff").hidden = id === "roster";
  el("state-list").hidden = id === "reports";
  el("scroll").scrollTop = 0;
}
function controls() {
  for (const id of ["reports", "roster"])
    el(id).onclick = () => showPanel(el(id).getAttribute("aria-pressed") === "true" ? null : id);
  windows = workspace(focusOn);
  el("country").onclick = () => {
    const full = map === local;
    canvas.width = full ? 2048 : 1920;
    canvas.height = full ? 2688 : 1536;
    map = full ? overview : atlas(canvas, projection.terrain, elevation, localVectors);
    if (!full) local = map;
    el("country").setAttribute("aria-pressed", full);
    el("country").textContent = full ? "富尔达局部" : "德国全图";
    el("terrain-query").textContent = full
      ? "现代德国国界 · 方框为富尔达局部 · 滚轮缩放"
      : "点选地图查询高程与坡度";
    el("reset").click();
    redraw();
  };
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
      x = (e.clientX - r.x) / r.width,
      y = (e.clientY - r.y) / r.height;
    const item = map.hit(x * canvas.width, y * canvas.height);
    focusOn(item);
    if (map === overview) {
      const g = projection.terrain.grid;
      const lon = ((x * g.fullWidth + g.tileX * 256) / g.worldPixels) * 360 - 180;
      const lat =
        (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * g.fullHeight + g.tileY * 256)) / g.worldPixels))) * 180) /
        Math.PI;
      el("terrain-query").textContent = `德国全图　${lon.toFixed(3)}°E ${lat.toFixed(3)}°N · 富尔达局部可查高程`;
      return;
    }
    const { grid: g, elevation: dem, slope: sl } = projection.terrain;
    const col = Math.floor(x * g.width),
      row = Math.floor(y * g.height),
      i = row * g.width + col;
    el("terrain-query").textContent =
      col < 0 ||
      row < 0 ||
      col >= g.width ||
      row >= g.height ||
      elevation[i] === dem.nodata ||
      slope[i] === sl.nodata
        ? "无地形数据"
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
let localVectors;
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
  localVectors = vectors;
  overview = await national(canvas, data.terrain.grid);
  local = map = atlas(canvas, data.terrain, elevation, vectors);
  controls();
  render(data.nodes.length - 1);
  el("current-time").textContent = data.currentLabel;
  el("loading").hidden = true;
}
init().catch((e) => {
  el("loading").textContent = e.message;
});
