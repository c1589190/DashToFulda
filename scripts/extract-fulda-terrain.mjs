#!/usr/bin/env node
/**
 * 离线提取富尔达局部高程/坡度样例。
 * 仅在维护者本地保留 old/ 完整栅格时运行；构建、测试、演示和 viewer 均不依赖本脚本或 old/。
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const OLD_ATLAS =
  "old/unpacked/woran_精简可运行包/woran/atlas1980/cache";
const GRID_FILE = join(ROOT, OLD_ATLAS, "grid.json");
const ELEV_FILE = join(ROOT, OLD_ATLAS, "metres.npy");
const SLOPE_FILE = join(ROOT, OLD_ATLAS, "slope.npy");
const OUT_DIR = join(ROOT, "assets/terrain");

const CROP = { col: 1570, row: 3050, width: 320, height: 256 };

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function parseNpy(buffer) {
  const magic = buffer.subarray(0, 6).toString("latin1");
  if (magic !== "\x93NUMPY") {
    throw new Error("Not a NumPy .npy file");
  }
  const major = buffer[6];
  const headerLen = major >= 2 ? buffer.readUInt32LE(8) : buffer.readUInt16LE(8);
  const headerStart = major >= 2 ? 12 : 10;
  const header = buffer
    .subarray(headerStart, headerStart + headerLen)
    .toString("latin1");
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1];
  const fortran = /'fortran_order':\s*(True|False)/.exec(header)?.[1];
  const shapeMatch = /'shape':\s*\(([^)]+)\)/.exec(header)?.[1] ?? "";
  const shape = shapeMatch
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number.parseInt(part, 10));
  if (fortran !== "False") {
    throw new Error("Only C-order rasters are supported");
  }
  return {
    descr,
    shape,
    dataOffset: headerStart + headerLen,
    data: buffer,
  };
}

function extractRaster(npy, expectedDescr, width, height) {
  if (npy.descr !== expectedDescr) {
    throw new Error(`Unexpected dtype ${npy.descr}, wanted ${expectedDescr}`);
  }
  if (npy.shape.length !== 2) {
    throw new Error(`Unexpected shape ${npy.shape.join("x")}`);
  }
  const [fullRows, fullCols] = npy.shape;
  if (
    CROP.col < 0 ||
    CROP.row < 0 ||
    CROP.col + width > fullCols ||
    CROP.row + height > fullRows
  ) {
    throw new Error("Crop is outside source raster");
  }
  const out = Buffer.alloc(width * height * 2);
  const rowBytes = width * 2;
  for (let row = 0; row < height; row += 1) {
    const sourceStart =
      npy.dataOffset + ((CROP.row + row) * fullCols + CROP.col) * 2;
    npy.data.copy(out, row * rowBytes, sourceStart, sourceStart + rowBytes);
  }
  return out;
}

function readPoint(buffer, kind, col, row, width) {
  const offset = (row * width + col) * 2;
  return kind === "i16"
    ? buffer.readInt16LE(offset)
    : buffer.readUInt16LE(offset);
}

const grid = JSON.parse(readFileSync(GRID_FILE, "utf8"));
if (grid.w !== 4096 || grid.h !== 5376 || grid.z !== 9) {
  throw new Error(`Unexpected source grid: ${JSON.stringify(grid)}`);
}
const elevNpy = parseNpy(readFileSync(ELEV_FILE));
const slopeNpy = parseNpy(readFileSync(SLOPE_FILE));
if (elevNpy.shape[0] !== grid.h || elevNpy.shape[1] !== grid.w) {
  throw new Error("Elevation shape mismatch");
}
if (slopeNpy.shape[0] !== grid.h || slopeNpy.shape[1] !== grid.w) {
  throw new Error("Slope shape mismatch");
}
const elev = extractRaster(elevNpy, "<i2", CROP.width, CROP.height);
const slope = extractRaster(slopeNpy, "<u2", CROP.width, CROP.height);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "fulda-elevation-i16.bin"), elev);
writeFileSync(join(OUT_DIR, "fulda-slope-u16.bin"), slope);

const world = 256 * 2 ** grid.z;
const originPixelX = grid.x * 256 + CROP.col;
const originPixelY = grid.y * 256 + CROP.row;
function pixelToLonLat(fullX, fullY) {
  return {
    lon: (fullX / world) * 360 - 180,
    lat:
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * fullY) / world))) * 180) /
      Math.PI,
  };
}
const west = pixelToLonLat(originPixelX, originPixelY).lon;
const east = pixelToLonLat(originPixelX + CROP.width, originPixelY).lon;
const north = pixelToLonLat(originPixelX, originPixelY).lat;
const south = pixelToLonLat(originPixelX, originPixelY + CROP.height).lat;

const samplePoints = [
  ["西北角", 0, 0],
  ["东北角", CROP.width - 1, 0],
  ["西南角", 0, CROP.height - 1],
  ["东南角", CROP.width - 1, CROP.height - 1],
  ["北边界不对称点", 250, 0],
  ["西边界中段", 0, 60],
  ["富达市中心附近", 1730 - CROP.col, 3179 - CROP.row],
  ["东侧丘陵非对称点", 275, 191],
  ["南侧谷地非对称点", 73, 211],
  ["中部偏北点", 61, 17],
];
const verifyPoints = samplePoints.map(([name, col, row]) => {
  const center = pixelToLonLat(originPixelX + col + 0.5, originPixelY + row + 0.5);
  return {
    name,
    col,
    row,
    sourceCol: CROP.col + col,
    sourceRow: CROP.row + row,
    lon: Number(center.lon.toFixed(7)),
    lat: Number(center.lat.toFixed(7)),
    elevationMeters: readPoint(elev, "i16", col, row, CROP.width),
    slopeHundredthsDegree: readPoint(slope, "u16", col, row, CROP.width),
  };
});

const metadata = {
  schemaVersion: 1,
  name: "fulda-local-offline-sample",
  description:
    "富尔达附近原分辨率高程与坡度离线小样例；地形为现代多源公开数据，不是 1980 年历史重建。",
  source: {
    dataset: "AWS Open Data Terrain Tiles / Mapzen Terrarium（现代多源合成高程）",
    attribution:
      "原旧项目 atlas1980 将 Terrarium 公开高程瓦片合成为 metres.npy/slope.npy；本样例保留来源与许可说明。",
    license:
      "遵循 Mapzen/AWS Terrain Tiles 各原始数据源许可与署名要求（含公有领域及开放许可来源）；本仓库样例仅用于离线演示与研发验证。",
    sourcePaths: [
      OLD_ATLAS + "/metres.npy",
      OLD_ATLAS + "/slope.npy",
      OLD_ATLAS + "/grid.json",
    ],
    sourceRetention:
      "完整 4096×5376 源栅格保留在本地外部资产目录 old/（已排除出 Git）；仓库只保留可独立离线运行的局部小样与提取脚本。",
    sourceSha256: {
      "metres.npy": sha256(readFileSync(ELEV_FILE)),
      "slope.npy": sha256(readFileSync(SLOPE_FILE)),
      "grid.json": sha256(readFileSync(GRID_FILE)),
    },
    registration:
      "Web Mercator (EPSG:3857) 256 像素瓦片；全图像素坐标 = floor(n*(lon+180)/360) 与 floor(n*(1-asinh(tan(lat))/π)/2)，其中 n=256*2^z。",
    cropMethod:
      "按原分辨率从 grid z=9,x=263,y=160 的全图裁取 col=1570,row=3050,width=320,height=256；未重采样、未改配准。",
    slopeMethod:
      "沿用源栅格 slope.npy 的 Horn 3×3 坡度（uint16，百分之一度，65535 为无数据）。",
  },
  grid: {
    z: grid.z,
    tileX: grid.x,
    tileY: grid.y,
    fullWidth: grid.w,
    fullHeight: grid.h,
    width: CROP.width,
    height: CROP.height,
    crop: { col: CROP.col, row: CROP.row },
    worldPixels: world,
    originPixelX,
    originPixelY,
  },
  bounds: {
    west: Number(west.toFixed(7)),
    east: Number(east.toFixed(7)),
    south: Number(south.toFixed(7)),
    north: Number(north.toFixed(7)),
  },
  elevation: {
    file: "fulda-elevation-i16.bin",
    encoding: "int16le",
    unit: "m",
    scale: 1,
    nodata: -32768,
    width: CROP.width,
    height: CROP.height,
    size: elev.length,
    sha256: sha256(elev),
  },
  slope: {
    file: "fulda-slope-u16.bin",
    encoding: "uint16le",
    unit: "degree",
    scale: 0.01,
    nodata: 65535,
    width: CROP.width,
    height: CROP.height,
    size: slope.length,
    sha256: sha256(slope),
  },
  colorRamp: {
    levels: grid.levels,
    rgb: grid.rgb,
    note: "仅用于分层设色显示；点查读取实际栅格值。",
  },
  verifyPoints,
  nodataPolicy: "越界或无数据明确返回错误，不以 0 代替。",
};

writeFileSync(
  join(OUT_DIR, "metadata.json"),
  `${JSON.stringify(metadata, null, 2)}\n`,
);
console.log(
  JSON.stringify({
    wrote: OUT_DIR,
    elevationSha256: metadata.elevation.sha256,
    slopeSha256: metadata.slope.sha256,
    verifyPoints: verifyPoints.length,
  }),
);
