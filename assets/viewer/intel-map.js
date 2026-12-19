import { isAnchor } from './command-overlay.js';
import { national } from "./overview.js";

export const keyOf = (u) => `${u.side}:${u.id}`;
export function level(u) {
  if (["false-report", "destroyed", "historical", "merged", "split"].includes(u.status)) return 0;
  if (u.identification === "full" && u.designation && u.movement && u.estimatedPosition && !u.stale) return 4;
  return { signs: 1, presence: 2, partial: 3, full: 3, false: 0 }[u.identification] ?? 1;
}
export function centerOf(area) {
  if (!area) return;
  if (area.center || area.point) return area.center ?? area.point;
  if (!area.points?.length) return;
  const n = area.points.length;
  return area.points.reduce((p, q) => ({ lon: p.lon + q.lon / n, lat: p.lat + q.lat / n }), { lon: 0, lat: 0 });
}
export const locate = (u) => u.estimatedPosition ?? centerOf(u.possibleActivityArea);

export async function intelMap(canvas, grid, vectors, onSelect, onPlace, render = {}) {
  const base = await national(canvas, grid, vectors, draw, render);
  const ctx = canvas.getContext("2d");
  let commandSelection, commandFrame;
  let zoom = 1,
    dx = 0,
    dy = 0,
    drag,
    frame,
    selected,
    hits = [],
    placing = false;
  const options = { ranges: true, coverage: true, units: true, history: false };
  const parent = canvas.parentElement;
  const {fullWidth, fullHeight} = base.bounds;
  const scale = () => Math.min(parent.clientWidth / fullWidth, parent.clientHeight / fullHeight) * zoom;
  function screen(point) {
    const [x, y] = base.xy(point);
    return [
      parent.clientWidth / 2 + dx + (x - fullWidth / 2) * scale(),
      parent.clientHeight / 2 + dy + (y - fullHeight / 2) * scale(),
    ];
  }
  function focus(p, km = 10) {
    if (!p) return;
    const [x, y] = base.xy(p);
    zoom = 1;
    const pxPerKm = grid.worldPixels / 40075 / Math.cos((p.lat * Math.PI) / 180);
    zoom = Math.max(
      1,
      Math.min(48, (Math.min(parent.clientWidth, parent.clientHeight) * 0.3) / (scale() * pxPerKm * Math.max(6, km))),
    );
    dx = (fullWidth / 2 - x) * scale();
    dy = (fullHeight / 2 - y) * scale();
    draw();
  }
  function area(shape, color, selected = false) {
    if (!shape) return;
    ctx.save();
    ctx.beginPath();
    if (shape.points) {
      for (const p of shape.points) ctx.lineTo(...screen(p));
      if (shape.kind === "polygon") ctx.closePath();
    } else {
      const p = centerOf(shape);
      const radius = ((shape.radiusKm ?? 0) * grid.worldPixels * scale()) / 40075 / Math.cos((p.lat * Math.PI) / 180);
      ctx.arc(...screen(p), Math.max(4, radius), 0, Math.PI * 2);
    }
    ctx.fillStyle = color + (selected ? "38" : "1c");
    ctx.strokeStyle = color;
    ctx.lineWidth = selected ? 2.5 : 1.5;
    ctx.setLineDash([6, 4]);
    if (shape.kind !== "route") ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  function marker(u) {
    const p = locate(u),
      grade = level(u);
    if (!p || !grade) return;
    const [x, y] = screen(p),
      active = selected === keyOf(u);
    const side = u.side === "red" ? "#194e79" : "#8e3027";
    const x1 = Math.round(x),
      y1 = Math.round(y);
    hits.push({ x, y, key: keyOf(u) });
    ctx.save();
    ctx.translate(x1, y1);
    ctx.lineWidth = active ? 3 : 1.6;
    ctx.strokeStyle = side;
    ctx.fillStyle = u.side === "red" ? "#c6e6fb" : "#ffcfbf";
    if (active) {
      ctx.fillStyle = "#f9dc83";
      ctx.shadowColor = "#1a2426";
      ctx.shadowBlur = 6;
    }
    if (u.stale) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    if (grade === 4) ctx.rect(-18, -11, 36, 22);
    else {
      ctx.moveTo(0, -16);
      ctx.lineTo(18, 0);
      ctx.lineTo(0, 16);
      ctx.lineTo(-18, 0);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.setLineDash([]);
    ctx.fillStyle = side;
    ctx.textAlign = "center";
    ctx.font = "bold 13px sans-serif";
    const arm = u.suspectedArm ?? "";
    if (grade === 4 && /armor|装甲|mechanized|机步|cavalry|骑兵/.test(arm)) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 12, 6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (grade === 4 && /infantry|步兵|mechanized|机步|cavalry|骑兵/.test(arm)) {
      ctx.beginPath();
      ctx.moveTo(-17, 10);
      ctx.lineTo(17, -10);
      if (!/cavalry|骑兵/.test(arm)) {
        ctx.moveTo(-17, -10);
        ctx.lineTo(17, 10);
      }
      ctx.stroke();
    } else if (grade < 4 || !/armor|装甲/.test(arm)) ctx.fillText(grade === 1 ? "?" : `L${grade}`, 0, 4);
    const title = u.designation || u.id;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#fffbea";
    ctx.strokeText(title, 0, 29, 126);
    ctx.fillText(title, 0, 29, 126);
    ctx.restore();
  }
  function draw() {
    if (!frame || !parent.clientWidth) return;
    let commandId = frame === commandFrame ? commandSelection : undefined;
    base.draw(
      { state: { units: frame.units, airbases: [] } },
      { units: options.units, relief: true, towns: true, roads: true, rivers: true, history: true, forest: true, built: true, rail: true },
      commandId,
      zoom,
      dx,
      dy,
    );
    hits = [];
    if (options.coverage) for (const task of frame.tasks) for (const a of task.actualCoverage) area(a, "#067965");
    const ordered = [...frame.contacts].sort((a, b) => Number(keyOf(a) === selected) - Number(keyOf(b) === selected));
    for (const u of ordered) {
      if (options.ranges && level(u))
        area(
          u.possibleActivityArea ??
            (u.estimatedPosition?.errorRadiusKm
              ? { center: u.estimatedPosition, radiusKm: u.estimatedPosition.errorRadiusKm }
              : null),
          u.side === "red" ? "#16547c" : "#932d28",
          selected === keyOf(u),
        );
      if (options.history && selected === keyOf(u))
        for (const h of u.history)
          if (h.estimatedPosition) {
            area({ point: h.estimatedPosition }, "#413252", true);
            ctx.fillStyle = "#302049";
            ctx.fillText(`H+${h.atHour}`, ...screen(h.estimatedPosition));
          }
    }
    ordered.forEach(marker);
    canvas.dataset.contacts = String(hits.length);
    canvas.setAttribute(
      "aria-label",
      `情报地图 · ${ordered
        .filter(level)
        .map((u) => u.designation ?? u.id)
        .join("、")}`,
    );
  }
  function magnify(factor, x = 0, y = 0) {
    const z = Math.max(0.8, Math.min(80, zoom * factor));
    dx = x + ((dx - x) * z) / zoom;
    dy = y + ((dy - y) * z) / zoom;
    zoom = z;
    draw();
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    magnify(e.deltaY < 0 ? 1.25 : 0.8, e.offsetX - parent.clientWidth / 2, e.offsetY - parent.clientHeight / 2);
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.offsetX, y: e.offsetY, dx, dy };
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      dx = drag.dx + e.offsetX - drag.x;
      dy = drag.dy + e.offsetY - drag.y;
      draw();
    }
  };
  canvas.onpointercancel = () => {
    drag = null;
  };
  canvas.onpointerup = (e) => {
    if (!drag) return;
    const { offsetX: x, offsetY: y } = e;
    const moved = Math.hypot(x - drag.x, y - drag.y) > 4;
    drag = null;
    if (moved) return;
    if (placing) {
      const [px, py] = base.point(x, y);
      onPlace({
        lon: ((px + grid.tileX * 256) / grid.worldPixels) * 360 - 180,
        lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (py + grid.tileY * 256)) / grid.worldPixels))) * 180) / Math.PI,
      });
      return;
    }
    const hit = hits.findLast((p) => Math.abs(x - p.x) < 19 && Math.abs(y - p.y) < 18);
    if (hit) { commandSelection=undefined; onSelect(hit.key); }
    else {
      const item=base.hit(x,y)?.find(isAnchor);
      commandSelection=item?.id===commandSelection ? undefined : item?.id;
      commandFrame=frame;
      draw();
    }
  };
  if (!render.snapshot) new ResizeObserver(draw).observe(parent);
  return {
    focus,
    magnify,
    reset() {
      zoom = 1;
      dx = dy = 0;
      draw();
    },
    set(f, id) {
      frame = f;
      selected = id;
      draw();
    },
    layer(name, value) {
      options[name] = value;
      draw();
    },
    place(value) {
      placing = value;
      canvas.style.cursor = value ? "crosshair" : "grab";
    },
  };
}
