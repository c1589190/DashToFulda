const root = '/api/atlas/';
const paint = {
  sea: '#a9cad2', lake: '#8abed4', waterbody: '#85bad0', river_polygon: '#85bad0',
  brook: ['#579bb9', 0.85], minor: ['#388db7', 1.25], river: ['#247ca5', 2],
  other: ['#fff8de', 1.25], main: ['#c67e35', 1.8], motorway: ['#aa4626', 2.5],
  rail: ['#514853', 1.3], frontier: ['#753955', 1.8],
  east1980: ['#753955', 1], west1980: ['#753955', 1],
};
const order = Object.keys(paint);
const group = { other: 'roads', main: 'roads', motorway: 'roads', rail: 'rail',
  frontier: 'history', west1980: 'history', east1980: 'history' };

// Combine once per block. Clip at ownership boundaries so shared paths are painted once.
function paths(rows) {
  const result = {};
  for (const [kind, , svg] of rows) {
    if (!Object.hasOwn(paint, kind)) continue;
    (result[kind] ??= new Path2D()).addPath(new Path2D(svg));
  }
  return result;
}
function trace(c, data, layers, scale) {
  c.lineJoin = 'round';
  for (const kind of order) {
    if (!data[kind] || !layers[group[kind] ?? 'rivers']) continue;
    const style = paint[kind];
    if (typeof style === 'string') {
      c.fillStyle = style;
      c.fill(data[kind], 'evenodd');
    } else {
      c.setLineDash(kind === 'rail' ? [6 / scale, 3 / scale] : kind === 'frontier' ? [8 / scale, 4 / scale] : []);
      c.strokeStyle = style[0];
      c.lineWidth = style[1] / scale;
      c.stroke(data[kind]);
    }
  }
  c.setLineDash([]);
}
async function resource(key, signal) {
  const response = await fetch(root + key, { signal });
  if (!response.ok) throw Error('ATLAS_BLOCK');
  if (!key.endsWith('.gz')) return createImageBitmap(await response.blob());
  return paths(await response.json());
}

function blocks(refresh) {
  const cache = new Map(), loading = new Map();
  let scheduled = false;
  function repaint() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; refresh(); });
  }
  return (wanted) => {
    for (const [key, controller] of loading) if (!wanted.has(key)) {
      controller.abort();
      loading.delete(key);
    }
    for (const key of wanted) {
      if (cache.has(key)) {
        const value = cache.get(key);
        cache.delete(key);
        cache.set(key, value);
      } else if (!loading.has(key) && loading.size < 6) {
        const controller = new AbortController();
        loading.set(key, controller);
        resource(key, controller.signal).catch(() => null).then(value => {
          if (controller.signal.aborted) return;
          loading.delete(key);
          cache.set(key, value);
          repaint();
        });
      }
    }
    for (const key of cache.keys()) {
      if (cache.size <= 60) break;
      if (!wanted.has(key)) cache.delete(key);
    }
    return cache;
  };
}

let queryId = 0;
export async function inspectTerrain(output, map, grid, x, y) {
  const id = ++queryId, [px, py] = map.point(x, y);
  const site = map.atlas?.nearest(x, y);
  const col = Math.floor(px), row = Math.floor(py);
  if (col >= grid.fullWidth && col < map.bounds.fullWidth && row >= 0 && row < grid.fullHeight) {
    const lon = (px + grid.tileX * 256) / grid.worldPixels * 360 - 180;
    const lat = Math.atan(Math.sinh(Math.PI * (1-2*(py + grid.tileY * 256)/grid.worldPixels))) * 180 / Math.PI;
    output.title = '';
    output.textContent = `${lon.toFixed(4)}°E ${lat.toFixed(4)}°N · 东侧参考图，无精确地形数据`;
    return;
  }
  const a = col - grid.crop.col, b = row - grid.crop.row;
  const path = map.atlas ? `atlas/point?col=${col}&row=${row}` : `terrain/point?col=${a}&row=${b}`;
  output.textContent = '读取地形…';
  output.title = '';
  const p = await fetch('/api/' + path).then(r => r.json()).catch(() => ({ errorCode: 'BLOCK_UNAVAILABLE' }));
  if (id !== queryId || output.textContent !== '读取地形…') return;
  if (!p.ok) {
    output.textContent = p.errorCode === 'OUT_OF_BOUNDS'
      ? (map.atlas ? '战区范围外' : '富尔达样例范围外') : `地形不可用 · ${p.errorCode}`;
    return;
  }
  const fields = [`栅格 (${p.col}, ${p.row})`];
  if (site) fields.unshift(site);
  if (map.atlas && a >= 0 && b >= 0 && a < grid.width && b < grid.height) fields.push(`样例栅格 (${a}, ${b})`);
  fields.push(`高程 ${p.elevationMeters} 米`, `坡度 ${p.slopeDegrees.toFixed(2)}°`);
  if (map.atlas) fields.push(p.forest ? '森林' : '无森林标记', `建成强度 ${p.builtIntensity}`);
  output.textContent = fields.join(' · ');
  output.title = `${p.lon.toFixed(4)}°E ${p.lat.toFixed(4)}°N`;
}

export async function theater(canvas, grid, refresh) {
  const meta = await fetch('/api/atlas').then(r => r.json());
  if (!meta) return null;
  const { w, h, x, y, z } = meta.grid;
  if (w !== grid.fullWidth || h !== grid.fullHeight || x !== grid.tileX || y !== grid.tileY || z !== grid.z)
    throw Error('战区地图配准不一致');
  const { overview, towns, sites } = await fetch(root + 'index.gz').then(r => r.json());
  const base = paths(overview), request = blocks(refresh), size = meta.size;
  let markers = [];
  return {
    towns,
    nearest: (x, y) => markers.find(p => Math.hypot(p.x - x, p.y - y) < 9)?.label,
    draw(c, layers, left, top, scale, width, height, fallback) {
      const keys = new Set(), tiles = [];
      if (scale >= 0.75) {
        for (let j = Math.max(0, Math.floor(-top / scale / size)); j * size < Math.min(h, (height-top)/scale); j++)
          for (let i = Math.max(0, Math.floor(-left / scale / size)); i * size < Math.min(w, (width-left)/scale); i++) {
            const id = `${i}_${j}`;
            if (layers.relief) keys.add(`relief-${id}.webp`);
            if (layers.roads || layers.rivers || layers.rail) keys.add(`vector-${id}.gz`);
            for (const k of ['forest', 'built']) if (layers[k]) keys.add(`${k}-${id}.png`);
            tiles.push([id, i*size, j*size]);
          }
      }
      const cache = request(keys);
      const missing = [...keys].some(k => cache.get(k) === null);
      canvas.dataset.atlas = missing ? 'error' : [...keys].some(k => !cache.has(k)) ? 'loading' : 'ready';
      canvas.dataset.blocks = String(tiles.length);
      for (const [id, x, y] of tiles) {
        const relief = cache.get(`relief-${id}.webp`);
        if (layers.relief && relief) c.drawImage(relief, x, y);
        for (const k of ['forest', 'built']) {
          const image = cache.get(`${k}-${id}.png`);
          if (layers[k] && image) c.drawImage(image, x, y);
        }
      }
      trace(c, base, { rivers: layers.rivers }, scale);
      if (!tiles.length) fallback();
      for (const [id, x, y] of tiles) {
        c.save();
        c.beginPath();
        c.rect(x, y, size, Math.min(size, h-y));
        c.clip();
        const data = cache.get(`vector-${id}.gz`);
        if (data) trace(c, data, layers, scale);
        else fallback();
        c.restore();
      }
      trace(c, base, { history: layers.history }, scale);
    },
    facilities(c, layers, screen, scale, width, height) {
      markers = [];
      if (!layers.sites || scale < 0.4) return;
      c.save();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const site of sites) {
        const bridge = site.kind === 'bridge';
        if (!site.point || site.mapped === false || (bridge && scale < 1.6)) continue;
        const [lon, lat] = site.point, [x, y] = screen({ lon, lat });
        if (x < 0 || x > width || y < 0 || y > height) continue;
        const symbol = bridge ? '◇' : site.kind === 'depot' ? '▣' : '✈';
        c.font = bridge ? 'bold 13px sans-serif' : 'bold 17px sans-serif';
        c.lineWidth = 2.5;
        c.strokeStyle = '#fff5df';
        c.fillStyle = bridge ? '#824219' : '#273946';
        c.strokeText(symbol, x, y);
        c.fillText(symbol, x, y);
        markers.push({ x, y, label: bridge ? `推断桥梁 ${site.id}` : `剧本设施 ${site.name}` });
      }
      c.restore();
    },
  };
}
