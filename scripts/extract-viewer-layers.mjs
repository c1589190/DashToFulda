// Rebuild the offline overlay from the same historical archive as extract-fulda-terrain.mjs.
import { readFileSync, writeFileSync } from "node:fs";
const root = process.argv[2] ?? "old/unpacked/woran_精简可运行包/woran";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const g = read("assets/terrain/metadata.json").grid;
function project([lon, lat]) {
  return [
    (g.worldPixels * (lon + 180)) / 360 - g.originPixelX,
    (g.worldPixels * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2 - g.originPixelY,
  ];
}
// Clip each segment against all four edges, including segments crossing the entire crop.
function clip([x, y], [u, v]) {
  const dx = u - x,
    dy = v - y;
  let lo = 0,
    hi = 1;
  for (const [p, q] of [
    [-dx, x],
    [dx, g.width - x],
    [-dy, y],
    [dy, g.height - y],
  ]) {
    if (p === 0 && q < 0) return;
    if (p < 0) lo = Math.max(lo, q / p);
    if (p > 0) hi = Math.min(hi, q / p);
    if (lo > hi) return;
  }
  return [lo, hi].map((t) => [+(x + t * dx).toFixed(2), +(y + t * dy).toFixed(2)]);
}
function lines(file, key) {
  const result = [];
  for (const { geometry, properties } of read(`${root}/${file}`).features) {
    if (geometry.type !== "LineString") continue;
    let path, prev;
    for (const xy of geometry.coordinates) {
      const next = project(xy),
        segment = prev && clip(prev, next);
      prev = next;
      if (!segment) {
        path = null;
        continue;
      }
      const [a, b] = segment;
      if (!path || path.at(-2) !== a[0] || path.at(-1) !== a[1]) {
        path = [properties[key], ...a];
        result.push(path);
      }
      path.push(...b);
    }
  }
  return result;
}
const roads = lines("富尔达1980_H16/地图/roads-1980.json", "kind");
const rivers = lines("atlas1980/build062/water/water.geojson", "order");
writeFileSync("assets/viewer/layers.json", JSON.stringify({ grid: g, roads, rivers }));
console.log({ roads: roads.length, rivers: rivers.length });
