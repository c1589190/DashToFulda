const towns = [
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
const names = {
  "blue-11acr": "11 ACR",
  "blue-3ad": "3 AD",
  "blue-northag-bde": "北德旅",
  "red-1st-armor": "1 装甲",
  "red-2nd-mech": "2 机步",
  "red-northag-regiment": "北德团",
};
export const shortName = (item) => names[item.id] || item.name.replace(/^(蓝方|红方)/, "").replace("合成", "");
const ramp = [
  [163, 191, 154],
  [221, 220, 182],
  [200, 178, 138],
  [241, 234, 217],
];

function shade(elev, g, nodata) {
  const relief = document.createElement("canvas");
  const { width: w, height: h } = g;
  relief.width = w;
  relief.height = h;
  const c = relief.getContext("2d"),
    pixels = c.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const z = elev[i];
    if (z === nodata) continue;
    const t = Math.min(2.999, Math.max(0, (z - 150) / 250)),
      k = Math.floor(t);
    const height = (j) => (elev[j] === nodata ? z : (elev[j] ?? z));
    const dx = height(i % w === w - 1 ? i : i + 1) - height(i % w === 0 ? i : i - 1);
    const dy = height(i + w) - height(i - w);
    // Northwest lighting, bounded to keep the line work legible.
    const light = Math.max(-42, Math.min(31, (dx + dy) * 0.56));
    for (let j = 0; j < 3; j++)
      pixels.data[i * 4 + j] = ramp[k][j] * (1 - t + k) + ramp[k + 1][j] * (t - k) + light;
    pixels.data[i * 4 + 3] = 255;
  }
  c.putImageData(pixels, 0, 0);
  return relief;
}

export function atlas(canvas, meta, elev, vectors) {
  const c = canvas.getContext("2d"),
    g = meta.grid,
    scale = 3;
  const wMap = g.width * scale,
    hMap = g.height * scale;
  c.scale(canvas.width / wMap, canvas.height / hMap);
  const relief = shade(elev, g, meta.elevation.nodata);
  const hits = [];
  function xy({ lon, lat }) {
    return [
      ((g.worldPixels * (lon + 180)) / 360 - g.originPixelX) * scale,
      ((g.worldPixels * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2 - g.originPixelY) * scale,
    ];
  }
  function stroke(path, color, width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke(path);
  }
  function routes(lines) {
    const paths = new Map();
    for (const [kind, ...points] of lines) {
      if (!paths.has(kind)) paths.set(kind, new Path2D());
      const path = paths.get(kind);
      path.moveTo(points[0] * scale, points[1] * scale);
      for (let i = 2; i < points.length; i += 2) path.lineTo(points[i] * scale, points[i + 1] * scale);
    }
    return paths;
  }
  const roads = routes(vectors.roads),
    rivers = routes(vectors.rivers);
  function label(text, x, y, size, color) {
    c.font = `600 ${size}px 'Noto Sans SC','Microsoft YaHei',sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineWidth = 3.5;
    c.strokeStyle = "#faf6e5e6";
    c.strokeText(text, x, y);
    c.fillStyle = color;
    c.fillText(text, x, y);
  }
  function dot(x, y, r, fill, border) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = border;
    c.lineWidth = 2;
    c.stroke();
  }
  function marker(item, airport, selected) {
    const [x, anchorY] = xy(item.location),
      color = item.side === "red" ? "#9f372c" : "#235685";
    const nearAirport =
      !airport &&
      hits.find((hit) => hit.item.status && Math.abs(hit.x - x) < 53 && Math.abs(hit.y - anchorY) < 42);
    const y = nearAirport ? nearAirport.y - 62 : anchorY;
    if (nearAirport) {
      c.beginPath();
      c.moveTo(x, anchorY);
      c.lineTo(x, y);
      c.strokeStyle = color;
      c.lineWidth = 1.6;
      c.stroke();
      dot(x, anchorY, 3, color, "#fff8dd");
    }
    const w = airport ? 15 : 32,
      h = airport ? 15 : 14;
    if (selected) dot(x, y, w + 6, "#f3d66477", "#fffaac");
    hits.push({ item, x, y, w, h });
    if (airport) {
      dot(x, y, 14, "#203237", "#fcf3d6");
      c.save();
      c.translate(x, y);
      c.rotate(Math.PI / 5);
      c.fillStyle = "#fff8db";
      c.fill(
        new Path2D(
          "M0 -11L2 -7L2 -2L10 3L10 5L2 2L1 7L4 9L4 10L0 9L-4 10L-4 9L-1 7L-2 2L-10 5L-10 3L-2 -2L-2 -7Z",
        ),
      );
      c.restore();
      dot(x + 11, y - 10, 5, item.status === "normal" ? "#81dd9a" : "#ff983d", "#273433");
      label(shortName(item), x, y + 25, 14, color);
    } else {
      const armored = /装甲|机步/.test(item.name);
      const mechanized = item.name.includes("机步");
      const cavalry = item.name.includes("骑兵");
      const rank = item.name.endsWith("师")
        ? "XX"
        : item.name.endsWith("旅")
          ? "X"
          : item.name.endsWith("团")
            ? "III"
            : "II";
      c.save();
      c.translate(x, y);
      c.fillStyle = item.side === "red" ? "#ffb5a0" : "#a4daf6";
      c.shadowBlur = 4;
      c.shadowColor = "#17222988";
      c.fillRect(-25, -14, 50, 28);
      c.shadowBlur = 0;
      c.strokeStyle = color;
      c.lineWidth = 2.4;
      c.strokeRect(-25, -14, 50, 28);
      c.beginPath();
      if (armored) c.ellipse(0, 0, 17, 8, 0, 0, 2 * Math.PI);
      if (mechanized || cavalry) {
        c.moveTo(-25, 14);
        c.lineTo(25, -14);
      }
      if (mechanized) {
        c.moveTo(-25, -14);
        c.lineTo(25, 14);
      }
      c.stroke();
      if (!armored) label(rank === "X" ? "旅" : "团", 0, 0, 14, color);
      label(rank, 0, -21, 13, color);
      label(shortName(item), 0, 24, 14, color);
      c.restore();
    }
  }
  function draw(node, layers, selected) {
    hits.length = 0;
    c.fillStyle = "#e4e2cf";
    c.fillRect(0, 0, wMap, hMap);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.lineJoin = "round";
    c.lineCap = "round";
    if (layers.relief) c.drawImage(relief, 0, 0, wMap, hMap);
    if (layers.rivers)
      for (const [order, path] of rivers) {
        stroke(path, "#dcf5f699", 1.5 + order * 0.57);
        stroke(path, order < 2 ? "#5496ad" : "#3186ac", 0.4 + order * 0.55);
      }
    if (layers.roads)
      for (const [key, width, color] of [
        ["other", 1.4, "#fff9e5"],
        ["main", 2.2, "#fff2b6"],
        ["motorway", 3.3, "#ef9c54"],
      ]) {
        const path = roads.get(key);
        if (path) {
          stroke(path, "#836c54", width + 1.4);
          stroke(path, color, width);
        }
      }
    if (layers.towns)
      for (const [name, lon, lat] of towns) {
        const [x, y] = xy({ lon, lat });
        if (name === "富尔达") label("富尔达  FULDA", x - 99, y + 8, 18, "#393733");
        else if (name === "格尔斯费尔德") label(name, x - 61, y - 3, 13, "#443e31");
        else {
          dot(x, y, 3, "#544833", "#fff6db");
          label(name, x, y + 14, 13, "#443e31");
        }
      }
    if (layers.airports) for (const a of node.state.airbases) marker(a, true, a.id === selected);
    if (layers.units) for (const u of node.state.units) marker(u, false, u.id === selected);
  }
  return {
    draw,
    xy: (item) => xy(item).map((v) => v * 2),
    hit: (px, py) => hits.findLast(({ x, y, w, h }) => Math.abs(px / 2 - x) < w && Math.abs(py / 2 - y) < h)?.item,
  };
}
