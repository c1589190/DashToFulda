// Same Web Mercator grid as the local detail view, with the complete German border.
export async function national(canvas, grid) {
  const load = async (name) => {
    const img = new Image();
    img.src = `/${name}.webp`;
    await img.decode();
    return img;
  };
  const [base, roads, water, country] = await Promise.all([
    load("overview"),
    load("roads"),
    load("rivers"),
    fetch("/germany.json").then((r) => r.json()),
  ]);
  const c = canvas.getContext("2d");
  const xy = ({ lon, lat }) => [
    ((grid.worldPixels * (lon + 180)) / 360 - grid.tileX * 256) / 2,
    ((grid.worldPixels * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2 - grid.tileY * 256) / 2,
  ];
  const boundary = new Path2D();
  for (const poly of country.coordinates)
    for (const ring of poly) {
      ring.forEach(([lon, lat], i) => boundary[i ? "lineTo" : "moveTo"](...xy({ lon, lat })));
      boundary.closePath();
    }
  const towns = [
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
  ];
  let points = [];
  function draw(n, layers, selected) {
    c.fillStyle = "#e5e2cf";
    c.fillRect(0, 0, canvas.width, canvas.height);
    for (const [key, img] of [
      ["relief", base],
      ["roads", roads],
      ["rivers", water],
    ])
      if (layers[key]) c.drawImage(img, 0, 0, canvas.width, canvas.height);
    const shade = new Path2D(boundary);
    shade.rect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#172a3559";
    c.fill(shade, "evenodd");
    c.strokeStyle = "#5a4333";
    c.lineWidth = 4;
    c.stroke(boundary);
    function text(str, x, y) {
      c.font = "bold 37px sans-serif";
      c.lineWidth = 8;
      c.strokeStyle = "#fff7e3";
      c.strokeText(str, x, y);
      c.fillStyle = "#283434";
      c.fillText(str, x, y);
    }
    if (layers.towns)
      for (const [name, lon, lat] of towns) {
        const [x, y] = xy({ lon, lat });
        c.fillRect(x - 6, y - 6, 12, 12);
        text(name, x + 10, y + 10);
      }
    const { col, row } = grid.crop;
    c.strokeStyle = "#463322";
    c.lineWidth = 4;
    c.strokeRect(col / 2, row / 2, grid.width / 2, grid.height / 2);
    text("富尔达", col / 2 - 125, row / 2 + 75);
    points = [];
    for (const item of [...(layers.units ? n.state.units : []), ...(layers.airports ? n.state.airbases : [])]) {
      const [x, y] = xy(item.location);
      points.push({ item, x, y });
      c.fillStyle = item.side === "red" ? "#983022" : "#123f76";
      c.strokeStyle = item.id === selected ? "#ffd136" : "#fff";
      c.lineWidth = 3;
      c.beginPath();
      if (item.status) c.arc(x, y, 9, 0, Math.PI * 2);
      else c.rect(x - 12, y - 8, 24, 16);
      c.fill();
      c.stroke();
    }
  }
  return { xy, draw, hit: (x, y) => points.findLast((p) => Math.hypot(p.x - x, p.y - y) < 15)?.item };
}
