import { commandOverlay } from './command-overlay.js';
import { drawPreviewOverlay } from './command-preview-overlay.js';
import { theater } from './atlas.js';
import { battleEmblem } from "./battles.js";
import { drawFront, frontCounters } from './battle-front.js';
import { counterIndex } from './counter-index.js';
import { layoutCounters, panCounters, drawCounters, hitCounter } from "./cartography.js";
const towns = [
  ["布拉格", 14.42, 50.08],
  ["布尔诺", 16.61, 49.20],
  ["上米托", 16.161, 49.954],
  ["奥洛穆茨", 17.251, 49.593],
  ["布伦塔尔", 17.464, 49.988],
  ["兹沃伦", 19.126, 48.574],
  ["柏林", 13.4, 52.52],
  ["汉堡", 9.99, 53.55],
  ["慕尼黑", 11.58, 48.14],
  ["科隆", 6.96, 50.94],
  ["法兰克福", 8.68, 50.11],
  ["斯图加特", 9.18, 48.78],
  ["德累斯顿", 13.74, 51.05],
  ["汉诺威", 9.73, 52.37],
  ["纽伦堡", 11.08, 49.45],
  ["莱比锡", 12.37, 51.34],
  ["不来梅", 8.8, 53.08],
  ["基尔", 10.12, 54.32],
  ["罗斯托克", 12.14, 54.09],
  ["爱尔福特", 11.03, 50.98],
  ["多特蒙德", 7.46, 51.51],
  ["富尔达", 9.677, 50.555],
  ["许恩费尔德", 9.766, 50.674],
  ["格尔斯费尔德", 9.916, 50.451],
  ["施利茨", 9.562, 50.674],
  ["劳特巴赫", 9.396, 50.636],
  ["巴特萨尔茨施利夫", 9.507, 50.624],
  ["艾兴策尔", 9.696, 50.495],
  ["诺伊霍夫", 9.617, 50.453],
  ["坦恩", 10.023, 50.643],
  ["弗利登", 9.566, 50.424],
  ["黑尔布施泰因", 9.345, 50.562],
  ["希尔德斯", 10.003, 50.571],
  ["波彭豪森", 9.867, 50.488],
  ["申克伦格斯费尔德", 9.845, 50.82],
  ["施泰瑙", 9.46, 50.313],
  ["施吕希滕", 9.525, 50.348],
  ["巴特布吕克瑙", 9.789, 50.31],
  ["乌尔里希施泰因", 9.193, 50.576],
];
async function load(name) {
  const img = new Image();
  img.src = `/${name}.webp`;
  await img.decode();
  return img;
}
export async function national(canvas, g, vectors, refresh, render = {}) {
  const atlas = await theater(canvas, g, refresh);
  const preview = atlas ? 'api/atlas/' : '';
  // Mapzen Terrarium z7, tiles x69–71/y40–45, crop (192,0) 384×1344.
  // Extend the display only. Keep the atlas origin, resolution and query bounds intact.
  const eastWidth = g.z === 9 && g.tileX === 263 && g.tileY === 160 && g.fullWidth === 4096 && g.fullHeight === 5376 ? 2304 : 0;
  const [base, roads, water, country, east] = await Promise.all([
    load(preview + 'overview'),
    load(preview + 'roads'),
    load(preview + 'rivers'),
    fetch('/germany.json').then((r) => r.json()),
    eastWidth ? load('east-relief') : null,
  ]);
  const c = canvas.getContext("2d"),
    W = g.fullWidth + eastWidth,
    H = g.fullHeight;
  const xy = ({ lon, lat }) => [
    (g.worldPixels * (lon + 180)) / 360 - g.tileX * 256,
    (g.worldPixels * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2 - g.tileY * 256,
  ];
  const indices = new WeakMap();
  function index(items) {
    if (!indices.has(items)) indices.set(items, counterIndex(items, xy));
    return indices.get(items);
  }
  const names = new Set(atlas?.towns.map(([name]) => name));
  const allPlaces = atlas ? [...atlas.towns, ...towns.filter(([name]) => !names.has(name))] : towns;
  const border = new Path2D();
  for (const poly of country.coordinates)
    for (const ring of poly) {
      ring.forEach(([lon, lat], i) => border[i ? "lineTo" : "moveTo"](...xy({ lon, lat })));
      border.closePath();
    }
  const outside = new Path2D(border);
  outside.rect(0, 0, W, H);
  function lines(data) {
    const path = new Path2D();
    for (const [, ...points] of data)
      for (let i = 0; i < points.length; i += 2)
        path[i ? "lineTo" : "moveTo"](g.crop.col + points[i], g.crop.row + points[i + 1]);
    return path;
  }
  const extraRoads = lines(vectors.roads.filter(([kind]) => kind === "other")),
    streams = lines(vectors.rivers.filter(([order]) => order < 4));
  let cachedLayout;
  let scale = 1,
    left = 0,
    top = 0,
    hits = [];
  function screen(location) {
    const [x, y] = xy(location);
    return [left + x * scale, top + y * scale];
  }
  function draw(n, layers, selected, zoom, dx, dy, site, hovered, preview) {
    const w = canvas.parentElement.clientWidth,
      h = canvas.parentElement.clientHeight,
      dpr = render.pixelRatio ?? Math.min(devicePixelRatio, 2);
    if (!w || !h) return;
    const width = Math.round(w * dpr),
      height = Math.round(h * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    scale = Math.min(w / W, h / H) * zoom;
    left = (w - W * scale) / 2 + dx;
    top = (h - H * scale) / 2 + dy;
    canvas.dataset.view = [left, top, scale].join(",");
    c.save();
    c.translate(left, top);
    c.scale(scale, scale);
    c.fillStyle = "#e5e2cf";
    c.fillRect(0, 0, W, H);
    if (layers.relief) {
      c.drawImage(base, 0, 0, g.fullWidth, H);
      if (east) c.drawImage(east, g.fullWidth, 0, eastWidth, H);
    }
    function overview() {
      if (layers.roads) c.drawImage(roads, 0, 0, g.fullWidth, H);
      if (layers.rivers) c.drawImage(water, 0, 0, g.fullWidth, H);
    }
    if (atlas) atlas.draw(c, layers, left, top, scale, w, h, overview);
    else overview();
    if (!atlas && scale > 0.55) {
      c.globalAlpha = Math.min(1, (scale - 0.55) * 2);
      c.lineWidth = 1.4 / scale;
      if (layers.roads) {
        c.strokeStyle = "#f6f0d8";
        c.stroke(extraRoads);
      }
      if (layers.rivers) {
        c.strokeStyle = "#4a99bc";
        c.stroke(streams);
      }
    }
    c.globalAlpha = 1;
    if (!atlas || layers.modern) {
      c.fillStyle = "#172a3559";
      c.fill(outside, "evenodd");
      c.strokeStyle = "#574834";
      c.lineWidth = 1.2 / scale;
      c.stroke(border);
    }
    c.restore();
    atlas?.facilities(c, layers, screen, scale, w, h);
    const places = atlas ? allPlaces.filter(([, , , rank]) => rank === 1 || scale >= (rank === 2 ? 0.2 : 0.45)) : towns;
    if (layers.towns) {
      c.fillStyle = "#283434";
      for (const [, lon, lat] of places) {
        const [x, y] = screen({ lon, lat });
        c.fillRect(x - 2, y - 2, 4, 4);
      }
    }
    const reforgerSites = layers.reforger ? n.state.reforgerSites ?? [] : [];
    canvas.dataset.reforgerSites = String(reforgerSites.length);
    if (reforgerSites.length) {
      c.save();
      for (const site of reforgerSites) {
        const [x, y] = screen(site.location);
        const size = 5;
        c.beginPath();
        c.moveTo(x, y - size);
        c.lineTo(x + size, y);
        c.lineTo(x, y + size);
        c.lineTo(x - size, y);
        c.closePath();
        c.fillStyle = "#d4a017cc";
        c.fill();
        c.lineWidth = 1.4;
        c.strokeStyle = "#4a3509";
        c.stroke();
      }
      c.restore();
    }
    const event = render.battles?.focus;
    const front = event?.review?.front;
    const battle = !front && site && { ...site, point: screen(site.site), units: layers.units ? site.units : [] };
    const focused = !front && layers.units && selected && index(n.state.units).byId.get(selected);
    const units = battle ? battle.units : focused ? [focused] : [];
    const ranges = units.filter((u) => u.combatRadiusKm);
    canvas.removeAttribute("data-radius-km");
    if (ranges.length) canvas.dataset.radiusKm = ranges.map((u) => u.combatRadiusKm).join(",");
    for (const unit of ranges) {
      const rad = Math.PI / 180,
        lat = unit.location.lat * rad,
        angle = unit.combatRadiusKm / 6371;
      const color = unit.side === "blue" ? "#1a517c" : "#963c2e";
      c.save();
      c.beginPath();
      for (let i = 0; i <= 128; i++) {
        const az = (i * Math.PI) / 64;
        const phi = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(az));
        const delta = Math.atan2(
          Math.sin(az) * Math.sin(angle) * Math.cos(lat),
          Math.cos(angle) - Math.sin(lat) * Math.sin(phi),
        );
        c.lineTo(...screen({ lat: phi / rad, lon: unit.location.lon + delta / rad }));
      }
      c.closePath();
      c.fillStyle = color + "1c";
      c.fill();
      c.strokeStyle = color;
      c.lineWidth = 1.6;
      c.setLineDash([7, 4]);
      c.stroke();
      c.restore();
    }
    const expanded = render.individual ?? (render.palette ? zoom >= 4 : true);
    // Aggregate only visible members. Individual cards keep stable map coordinates while panning.
    const areaW = Math.max(w, W*scale), areaH = Math.max(h, H*scale);
    const padX = expanded ? (areaW-W*scale)/2 : left, padY = expanded ? (areaH-H*scale)/2 : top;
    const key = [n.state.units, n.state.airbases, layers.units, layers.airports, w, h, zoom, site, expanded, padX, padY];
    if (!front && (!cachedLayout || key.some((value,i) => value !== cachedLayout.key[i]))) {
      const fixedBattle = battle && {...battle, point: battle.point.map((v,i) => v - (i ? top-padY : left-padX))};
      const view = {left:padX, top:padY, scale, w:expanded ? areaW : w, h:expanded ? areaH : h, zoom, battle:fixedBattle, expanded};
      const points = [];
      if (layers.units) index(n.state.units).visible(view,points);
      if (layers.airports) index(n.state.airbases).visible(view,points);
      cachedLayout = {key, groups:layoutCounters(points,render.detail ? 4 : zoom,view.w,view.h,fixedBattle,expanded)};
    }
    // 接战时快照与轮末位置不能叠印；命中检测也同步切换。
    hits = front ? (layers.units ? frontCounters(canvas.parentElement,screen,event,n.state.units) : [])
      : panCounters(cachedLayout.groups,left-padX,top-padY,w,h);
    for (const hit of hits) hit.palette = render.palette;
    render.battles?.layout(c,screen,w,h,layers.battles,hits);
    if (!front) drawCounters(c,hits,hovered ?? selected,render.battles ? null : battle);
    const groups = n.state.units.some(u=>u.commandGroup);
    canvas.dataset.detail = front || expanded ? 'unit' : zoom < 2 ? 'side' : 'seat';
    canvas.dataset.units = hits.reduce((n,g) => n + (g.items[0].status ? 0 : g.items.length),0);
    if (!front && groups && expanded) commandOverlay(c,canvas,hits,n.state.units,selected,render.snapshot);
    else { canvas.dataset.command=''; canvas.dataset.commandCount='0'; }
    render.onCounters?.(hits);
    canvas.dataset.visibleObjects = hits.reduce((count, group) => count + group.items.length, 0);
    canvas.dataset.counters = hits.length;
    if (layers.towns) {
      const labels = [];
      c.font = "bold 12px sans-serif";
      c.lineWidth = 3;
      c.strokeStyle = "#fff7e3";
      c.fillStyle = "#283434";
      for (const [name, lon, lat] of places) {
        const [x, y] = screen({ lon, lat });
        if (
          x < 0 ||
          y < 0 ||
          x > w ||
          y > h ||
          hits.some(
            (p) =>
              Math.abs(p.y - y) < p.height / 2 + 9 &&
              x < p.x + p.width / 2 + 4 &&
              x + 10 + c.measureText(name).width > p.x - p.width / 2,
          ) ||
          labels.some(([a, b]) => Math.abs(x - a) < 85 && Math.abs(y - b) < 22)
        )
          continue;
        labels.push([x, y]);
        c.strokeText(name, x + 5, y + 4);
        c.fillText(name, x + 5, y + 4);
      }
    }
    if (front) drawFront(c,screen,event,hits,hovered ?? render.battles.selectedSource);
    canvas.dataset.frontGroups=String(front?.coverage.length ?? 0);
    canvas.dataset.frontUnits=String(front?.disks.length ?? 0);
    canvas.dataset.frontArcs=String(front?.arcs.length ?? 0);
    canvas.dataset.frontLines=String(front?.lines?.length ?? 0);
    if (render.battles) render.battles.draw(c);
    else if (battle) battleEmblem(c, ...battle.point);
    drawPreviewOverlay(c, preview, screen, scale, w, h, canvas);
    canvas.setAttribute(
      "aria-label",
      `德国战区 · ${hits.map(({ items }) => items.length > 6
        ? `${items[0].side === 'red' ? '红' : '蓝'}方 ${items.length} 支部队，点击查看`
        : items.map(i => i.name).join('、')).join(' / ')}`,
    );
  }
  return {
    atlas,
    bounds: { fullWidth: W, fullHeight: H },
    xy,
    draw,
    hit(x,y) {
      const badge=hits.findLast(({commandBadge:b})=>b && x>=b.left && x<=b.left+b.width && y>=b.top && y<=b.top+16);
      return badge?.items ?? hitCounter(hits,x,y);
    },
    point: (x, y) => [(x - left) / scale, (y - top) / scale],
  };
}
