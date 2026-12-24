// Published nodes are immutable. Project once per layer, then query in map pixels.
const tile = 32;
const groupSide = item => `${item.side}:${item.formation?.seat ?? '?'}`;
export const farView = zoom => zoom < 2;
const radiusFor = zoom => zoom < 3 ? 88 : zoom < 8 ? 60 : zoom < 16 ? 40 : 14;

// Each bundle has the same side and category. Only use a bundle when its entire
// tile fits inside both the viewport and one cluster radius.
function bundles(points) {
  const groups = new Map();
  for (const { item, x, y } of points) {
    const key = groupSide(item) + (item.symbol?.arm === 'headquarters' ? '-hq' : '');
    if (!groups.has(key)) groups.set(key, { item, x: 0, y: 0, members: [] });
    const group = groups.get(key);
    const n = group.members.push(item);
    group.x += (x - group.x) / n;
    group.y += (y - group.y) / n;
  }
  return [...groups.values()];
}
export function counterIndex(items, project) {
  const rows = new Map();
  const byId = new Map();
  for (const item of items) {
    if (!item.location || item.hidden || item.visible === false || byId.has(item.id)) continue;
    const [x, y] = project(item.location);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    byId.set(item.id, item);
    const i = Math.floor(x / tile), j = Math.floor(y / tile);
    if (!rows.has(j)) rows.set(j, new Map());
    const row = rows.get(j);
    if (!row.has(i)) row.set(i, []);
    row.get(i).push({ x, y, item });
  }
  for (const row of rows.values()) {
    for (const points of row.values()) {
      if (points.length >= 4 && !points.some(p => p.item.status || (p.item.commandGroup && p.item.commandGroup.role !== 'member'))) points.bundles = bundles(points);
    }
  }
  function visible({ left, top, scale, w, h, zoom, battle, expanded }, result) {
    const size = tile * scale;
    const compact = !expanded && !battle && size * Math.SQRT2 < radiusFor(zoom);
    const x0 = Math.floor(-left / scale / tile), x1 = Math.floor((w - left) / scale / tile);
    const y0 = Math.floor(-top / scale / tile), y1 = Math.floor((h - top) / scale / tile);
    for (const [j, row] of rows) {
      if (j < y0 || j > y1) continue;
      for (const [i, points] of row) {
        if (i < x0 || i > x1) continue;
        const inside = compact && points.bundles && i > x0 && i < x1 && j > y0 && j < y1;
        for (const point of inside ? points.bundles : points) {
          const x = left + point.x * scale, y = top + point.y * scale;
          if (x >= 0 && x <= w && y >= 0 && y <= h) result.push({ x, y, item: point.item, members: point.members });
        }
      }
    }
  }
  return { visible, byId };
}

// Distances are CSS pixels. Never combine opposing forces, airports or battle participants.
export function cluster(points, zoom, participants) {
  const radius = radiusFor(zoom);
  const groups = [], buckets = new Map();
  for (const { item, x, y, members } of points) {
    if (item.status || participants.has(item) || (!farView(zoom) && item.commandGroup && item.commandGroup.role !== 'member')) {
      groups.push({ x, y, items: [item] });
      continue;
    }
    const kind = farView(zoom) ? item.side : groupSide(item) + (item.symbol?.arm === 'headquarters' ? '-hq' : '');
    const col = Math.floor(x / radius), row = Math.floor(y / radius);
    let match, distance = radius * radius;
    for (let j = row - 1; j <= row + 1; j++) {
      for (let i = col - 1; i <= col + 1; i++) {
        const candidates = buckets.get(`${kind}:${i}:${j}`);
        if (!candidates) continue;
        for (const g of candidates) {
          const d = (x - g.x) ** 2 + (y - g.y) ** 2;
          if (d < distance) { match = g; distance = d; }
        }
      }
    }
    if (match) {
      if (members) {
        for (const member of members) match.items.push(member);
      } else match.items.push(item);
      const weight = (members?.length ?? 1) / match.items.length;
      match.x += (x - match.x) * weight;
      match.y += (y - match.y) * weight;
      const key = `${kind}:${Math.floor(match.x / radius)}:${Math.floor(match.y / radius)}`;
      if (key === match.key) continue;
      buckets.get(match.key).delete(match);
      match.key = key;
    } else {
      match = { x, y, countOnly: farView(zoom), items: members ? [...members] : [item], key: `${kind}:${col}:${row}` };
      groups.push(match);
    }
    if (!buckets.has(match.key)) buckets.set(match.key, new Set());
    buckets.get(match.key).add(match);
  }
  return groups;
}
