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
const colors = { blue: "#a1bdd1", red: "#dca099" };

// Group only when minimum-size counters of the same side would overlap.
function cluster(items, screen, w, h, participants) {
  const groups = [];
  for (const item of items) {
    const [x, y] = screen(item.location);
    if (x < 0 || y < 0 || x > w || y > h) continue;
    const key = participants.has(item)
      ? `participant-${item.id}`
      : item.side + (item.status ? "air" : item.symbol?.arm === "headquarters" ? "hq" : "field");
    const near =
      !item.status && groups.find((g) => g.key === key && Math.abs(g.x - x) < 40 && Math.abs(g.y - y) < 38);
    if (near) {
      const n = near.items.push(item);
      near.x += (x - near.x) / n;
      near.y += (y - near.y) / n;
    } else groups.push({ key, x, y, items: [item] });
  }
  return groups;
}
function layout(groups, w, h, point) {
  const placed = point ? [{ x: point[0], y: point[1], width: 56, height: 56 }] : [];
  for (const g of groups) {
    const u = g.items[0];
    g.ax = g.x;
    g.ay = g.y;
    const variants = u.status
      ? [[25, 25]]
      : g.items.length > 1
        ? [[42, 34]]
        : [
            [70, 66],
            [68, 52],
            [42, 40],
          ];
    let best = Infinity;
    for (let k = 0; k < variants.length; k++) {
      const [width, height] = variants[k];
      for (let r = 0; r < 10; r++)
        for (let j = 0; j < (r ? 12 : 1); j++) {
          const x = Math.max(width / 2, Math.min(w - width / 2, g.ax + Math.cos((j * Math.PI) / 6) * r * 20));
          const y = Math.max(height / 2, Math.min(h - height / 2, g.ay + Math.sin((j * Math.PI) / 6) * r * 20));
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
        }
    }
    if (!g.width) [g.width, g.height] = variants.at(-1);
    placed.push(g);
  }
  return groups;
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
  if (items.some((i) => i.id === selected)) {
    c.save();
    const multi = items.length > 1;
    const dx = u.status ? 14 : 21,
      dy = multi ? 17 : 14;
    if (!multi && !u.status) c.translate(0, height >= 66 ? -8 : height >= 52 ? -1 : 5);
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
  if (u.status) {
    c.beginPath();
    c.arc(0, 0, 11, 0, 2 * Math.PI);
    c.fill();
    c.stroke();
    c.rotate(0.5);
    c.strokeStyle = u.status === "normal" ? "#183448" : "#ae310f";
    c.lineWidth = 3;
    line(0, -8, 0, 8);
    line(-7, -2, 7, -2);
    line(-3, 6, 3, 6);
  } else if (items.length > 1) {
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
    if (label) caption(sym.label ?? u.id, 19);
    if (stats && Number.isFinite(u.personnel)) caption(`${u.personnel} P`, 33);
  }
  c.restore();
}
export function counters(c, items, screen, w, h, selected, battle) {
  const participants = new Set(battle?.units);
  const groups = layout(cluster(items, screen, w, h, participants), w, h, battle?.point);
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
    if (Math.hypot(g.x - g.ax, g.y - g.ay) > 6) {
      c.beginPath();
      c.moveTo(g.ax, g.ay);
      c.lineTo(g.x, g.y);
      c.stroke();
      c.fillRect(g.ax - 2, g.ay - 2, 4, 4);
    }
  for (const group of groups) paint(c, group, selected);
  return groups;
}
