import { cluster } from './counter-index.js';

export const shortName = (item) => item.name.replace(/^(蓝方|红方)/, "").replace("合成", "");
const ranks = {
  battalion: "II",
  regiment: "III",
  brigade: "X",
  division: "XX",
  corps: "XXX",
  army: "XXXX",
  armyGroup: "XXXXX",
};
const colors = { blue: "#a1bdd1", red: "#dca099", civilian: '#d5d3bc' };

const offsets = [[0, 0]];
const pinOffsets = [[0, 0]];
for (let r = 1; r < 10; r++) {
  for (let j = 0; j < 12; j++) {
    const x = Math.cos(j * Math.PI / 6) * r, y = Math.sin(j * Math.PI / 6) * r;
    offsets.push([x * 20, y * 20]);
    pinOffsets.push([x * 12, y * 12]);
  }
}
function layout(groups, w, h, point, reserved = []) {
  const placed = [...reserved];
  if (point) placed.push({ x: point[0], y: point[1], width: 56, height: 56 });
  for (const g of groups) {
    const u = g.items[0];
    g.ax = g.x;
    g.ay = g.y;
    const variants = u.status
      ? [[9, 9]]
      : g.items.length > 1
        ? [[42, 34]]
        : [
            [70, 66],
            [68, 52],
            ...(u.posterCode ? [] : [[42, 40]]),
          ];
    let best = Infinity;
    for (let k = 0; k < variants.length; k++) {
      const [width, height] = variants[k];
      if (k * 8 >= best) break;
      for (const [dx, dy] of u.status ? pinOffsets : offsets) {
          const x = Math.max(width / 2, Math.min(w - width / 2, g.ax + dx));
          const y = Math.max(height / 2, Math.min(h - height / 2, g.ay + dy));
          const score = Math.hypot(x - g.ax, y - g.ay) + k * 8;
          if (
            score >= best ||
            placed.some(
              (p) =>
                Math.abs(x - p.x) < (p.width + width) / 2 + 2 && Math.abs(y - p.y) < (p.height + height) / 2 + 2,
            )
          )
            continue;
          Object.assign(g, { x, y, width, height });
          best = score;
          if (dx === 0 && dy === 0) break;
        }
    }
    if (!g.width) [g.width, g.height] = variants.at(-1);
    placed.push(g);
  }
  return groups;
}
// Use one slot per counter. Keep the actual station clear whenever the card moves.
function spread(troops, w, h, point) {
  if (!troops.length) return;
  const indexed = troops.some(g => g.items[0].posterCode);
  const sx = indexed ? 94 : Math.max(8, Math.min(42, Math.floor(Math.sqrt(w * h / (troops.length + 1) * 1.15))));
  const sy = indexed ? 50 : Math.max(6, Math.min(23, Math.floor(sx * .58)));
  const cols = Math.max(1, Math.floor(w / Math.max(1, sx)));
  const rows = Math.max(1, Math.floor(h / Math.max(1, sy)));
  const slots = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = (w - cols * sx) / 2 + (i + .5) * sx;
    const y = (h - rows * sy) / 2 + (j + .5) * sy;
    if (point && Math.abs(point[0] - x) < sx / 2 + 28 && Math.abs(point[1] - y) < sy / 2 + 28) continue;
    slots.push({ x, y, blocked: troops.some(g => Math.abs(g.x-x) < sx/2+2 && Math.abs(g.y-y) < sy/2+2) });
  }
  for (const g of troops) {
    g.ax = g.x;
    g.ay = g.y;
    let best = Infinity, index = -1;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const d = (s.x-g.x)**2 + (s.y-g.y)**2 + (s.blocked ? w*w+h*h : 0);
      if (d < best) { best = d; index = i; }
    }
    const slot = slots.splice(index, 1)[0];
    Object.assign(g, { x: slot?.x ?? g.x, y: (slot?.y ?? g.y)+(indexed?8:0), width: sx-4, height: indexed?28:sy-4, compact: true });
  }
  // Exchanging two destinations removes crossed leaders without moving the stations.
  const distance = (a,b) => Math.hypot(a.ax-b.x, a.ay-b.y);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i=0; i<troops.length; i++) for (let j=0; j<i; j++) {
      const a = troops[i], b = troops[j];
      if (distance(a,b)+distance(b,a) + .1 < distance(a,a)+distance(b,b)) {
        [a.x,b.x] = [b.x,a.x]; [a.y,b.y] = [b.y,a.y]; changed = true;
      }
    }
    if (!changed) break;
  }
}
function paint(c, g, selected) {
  const { x, y, items, height } = g,
    u = items[0],
    sym = u.symbol ?? {},
    hq = sym.arm === "headquarters";
  c.save();
  c.translate(x, y);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.strokeStyle = "#132532";
  c.lineWidth = 1.45;
  c.fillStyle = colors[u.side];
  if (g.compact) {
    const half = u.posterCode ? 32 : 19;
    c.scale(g.width / (2*half), g.height / 19);
    c.fillRect(.5-half,-9,2*half-1,18);
    c.strokeRect(.5-half,-9,2*half-1,18);
    if (u.id === selected) {
      c.strokeStyle = '#ffcf48'; c.lineWidth = 2;
      c.strokeRect(-20,-10.5,40,21);
      c.strokeStyle = '#132532';
    }
    c.fillStyle = '#132532';
    c.font = 'bold 10px sans-serif';
    const code = u.posterCode ?? u.id.replace(/^(NATO|WP)-/, '');
    if (hq) c.fillText(u.posterCode ?? sym.label ?? 'HQ',0,0,2*half-4);
    else if (!sym.arm) c.fillText(code,0,0,2*half-4);
    else {
      c.translate(19-half,0);
      c.lineWidth = 1.2;
      c.strokeRect(-16,-5,14,10);
      c.beginPath();
      if (['armor','mechanized','cavalry'].includes(sym.arm)) c.ellipse(-9,0,5,3,0,0,2*Math.PI);
      if (['infantry','mechanized','cavalry'].includes(sym.arm)) { c.moveTo(-16,5); c.lineTo(-2,-5); }
      if (['infantry','mechanized'].includes(sym.arm)) { c.moveTo(-16,-5); c.lineTo(-2,5); }
      c.stroke();
      c.font = 'bold 11px sans-serif';
      if (u.posterCode) c.fillText(code,21,0,43);
      else c.fillText(code.match(/\d+/)?.[0] ?? code,8.5,0,16);
    }
    c.restore();
    return;
  }
  if (u.status) {
    const ring = (radius) => {
      c.beginPath();
      c.arc(0, 0, radius, 0, 2 * Math.PI);
    };
    if (u.id === selected) {
      ring(6.5);
      c.lineWidth = 3;
      c.stroke();
      c.strokeStyle = '#ffda78';
      c.lineWidth = 1.5;
      c.stroke();
    }
    ring(3.8);
    c.fill();
    c.strokeStyle = u.status === 'normal' ? '#132532' : '#ae310f';
    c.lineWidth = 1.3;
    c.stroke();
    c.beginPath();
    c.moveTo(-1.3, 2.1);
    c.lineTo(1.3, -2.1);
    if (u.status === 'destroyed') {
      c.moveTo(-1.3, -2.1);
      c.lineTo(1.3, 2.1);
    }
    c.lineWidth = 1.7;
    c.stroke();
    c.restore();
    return;
  }
  if (items.some((i) => i.id === selected)) {
    c.save();
    const multi = items.length > 1;
    const dx = 21,
      dy = multi ? 17 : 14;
    if (!multi) c.translate(0, height >= 66 ? -8 : height >= 52 ? -1 : 5);
    c.beginPath();
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        c.moveTo(i * (dx - 6), j * dy);
        c.lineTo(i * dx, j * dy);
        c.lineTo(i * dx, j * (dy - 6));
      }
    c.strokeStyle = "#28312b";
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = "#ffda78";
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }
  const line = (a, b, d, e) => {
    c.beginPath();
    c.moveTo(a, b);
    c.lineTo(d, e);
    c.stroke();
  };
  if (items.length > 1) {
    for (const d of [4, 0, -4]) {
      c.fillRect(-14 + d, -10 - d, 28, 20);
      c.strokeRect(-14 + d, -10 - d, 28, 20);
    }
    c.fillStyle = "#142634";
    c.font = "bold 15px sans-serif";
    c.fillText(items.length, -4, 5);
  } else {
    const label = height >= 52,
      stats = height >= 66;
    c.translate(0, stats ? -8 : label ? -1 : 5);
    c.fillRect(-17, -10, 34, 20);
    c.strokeRect(-17, -10, 34, 20);
    if (hq) {
      line(-17, -10, -17, 17);
      c.fillStyle = "#142634";
      c.font = "bold 12px sans-serif";
      c.fillText("HQ", 0, 1);
    }
    if (["armor", "mechanized", "cavalry"].includes(sym.arm)) {
      c.beginPath();
      c.ellipse(0, 0, 12, 6, 0, 0, Math.PI * 2);
      c.stroke();
    }
    if (["mechanized", "infantry", "cavalry"].includes(sym.arm)) line(-17, 10, 17, -10);
    if (["mechanized", "infantry"].includes(sym.arm)) line(-17, -10, 17, 10);
    function caption(t, dy) {
      c.font = "bold 11px sans-serif";
      c.lineWidth = 3;
      c.strokeStyle = "#fffae9";
      c.fillStyle = "#132532";
      c.strokeText(t, 0, dy, 64);
      c.fillText(t, 0, dy, 64);
    }
    caption(ranks[sym.echelon] ?? "", -16);
    if (label) caption(u.posterCode ?? sym.label ?? u.id, 19);
    if (stats && Number.isFinite(u.personnel)) caption(`${u.personnel} P`, 33);
  }
  c.restore();
}
export function hitCounter(groups, x, y) {
  let closest, distance = 10 ** 2;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i], dx = g.x - x, dy = g.y - y;
    if (!g.items[0].status) {
      if (Math.abs(dx) <= g.width / 2 && Math.abs(dy) <= g.height / 2) return g.items;
    } else if (dx * dx + dy * dy < distance) {
      distance = dx * dx + dy * dy;
      closest = g.items;
    }
  }
  return closest;
}
export function counters(c, points, zoom, w, h, selected, battle, expanded = zoom >= 4) {
  const participants = new Set(battle?.units);
  const clustered = !expanded
    ? cluster(points, zoom, participants)
    : points.map(({ x, y, item }) => ({ x, y, items: [item] }));
  // Reserve troop positions first, then fit airfields in the remaining space.
  const troops = clustered.filter(g => !g.items[0].status);
  const pins = clustered.filter(g => g.items[0].status);
  if (zoom < 4) {
    spread(troops, w, h, battle?.point);
    layout(pins, w, h, battle?.point, [...troops, ...troops.map(g => ({x:g.ax,y:g.ay,width:5,height:5}))]);
  } else layout([...troops, ...pins], w, h, battle?.point);
  const groups = [...pins, ...troops];
  if (battle) {
    c.save();
    c.setLineDash([8, 5]);
    c.lineCap = "round";
    for (const g of groups) {
      const unit = g.items[0];
      if (!participants.has(unit)) continue;
      c.beginPath();
      c.moveTo(...battle.point);
      c.lineTo(g.x, g.y);
      c.strokeStyle = "#fff7dece";
      c.lineWidth = 4;
      c.stroke();
      c.strokeStyle = unit.side === "red" ? "#a1311d" : "#154e87";
      c.lineWidth = 2.3;
      c.stroke();
    }
    c.restore();
  }
  c.strokeStyle = "#162c3abc";
  c.fillStyle = "#152c39";
  c.lineWidth = 1;
  for (const g of groups)
    if ((!g.items[0].status || g.items[0].id === selected) && Math.hypot(g.x - g.ax, g.y - g.ay) > 6) {
      c.beginPath();
      c.moveTo(g.ax, g.ay);
      c.lineTo(g.x, g.y);
      c.stroke();
      if (g.items[0].status) c.fillRect(g.ax - 2, g.ay - 2, 4, 4);
    }
  for (const group of groups) paint(c, group, selected);
  for (const g of troops) {
    if (!g.compact && Math.hypot(g.x-g.ax,g.y-g.ay) <= 6) continue;
    const active = g.items[0].id === selected;
    if (active) {
      c.beginPath(); c.moveTo(g.ax,g.ay); c.lineTo(g.x,g.y);
      c.lineWidth = 4; c.strokeStyle = '#192835'; c.stroke();
      c.lineWidth = 2; c.strokeStyle = '#ffda64'; c.stroke();
      paint(c,g,selected);
    }
    c.beginPath(); c.arc(g.ax,g.ay,active ? 5 : 2.7,0,2*Math.PI);
    c.fillStyle = active ? '#ffda64' : colors[g.items[0].side]; c.fill();
    c.lineWidth = 1.3; c.strokeStyle = '#132532'; c.stroke();
  }
  return groups;
}
