import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256Hex } from "../src/storage/digest.js";
import {
  TerrainError,
  TerrainRaster,
  lonLatToSamplePixel,
  samplePixelToLonLat,
} from "../src/terrain/index.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");

test("4.1 富尔达局部离线样例保留来源、许可、配准与裁切说明", () => {
  const metadata = JSON.parse(
    readFileSync(join(terrainDir, "metadata.json"), "utf8"),
  );
  assert.equal(metadata.grid.width, 320);
  assert.equal(metadata.grid.height, 256);
  assert.notEqual(metadata.grid.width, metadata.grid.height);
  assert.equal(metadata.grid.crop.col, 1570);
  assert.equal(metadata.grid.crop.row, 3050);
  assert.equal(metadata.grid.originPixelX, 263 * 256 + 1570);
  assert.match(metadata.source.dataset, /Terrain Tiles|Terrarium/);
  assert.equal(metadata.source.license.length > 10, true);
  assert.equal(metadata.source.registration.length > 10, true);
  assert.equal(metadata.source.cropMethod.length > 10, true);
  assert.match(metadata.source.cropMethod, /原分辨率|未重采样/);
  assert.equal(metadata.source.sourceRetention.includes("old/"), true);
  const elev = readFileSync(join(terrainDir, metadata.elevation.file));
  const slope = readFileSync(join(terrainDir, metadata.slope.file));
  assert.equal(elev.length, 320 * 256 * 2);
  assert.equal(slope.length, 320 * 256 * 2);
  assert.equal(sha256Hex(elev), metadata.elevation.sha256);
  assert.equal(sha256Hex(slope), metadata.slope.sha256);
  assert.equal(metadata.verifyPoints.length >= 6, true);
  const raster = TerrainRaster.loadFromDirectory(terrainDir);
  assert.equal(raster.width, 320);
  assert.equal(raster.height, 256);
});

test("4.1 非对称点位与边界点查与源栅格核验值一致", () => {
  const raster = TerrainRaster.loadFromDirectory(terrainDir);
  const points = raster.metadata.verifyPoints;
  const corners = new Set(points.map((point) => `${point.col},${point.row}`));
  assert.equal(corners.has("0,0"), true);
  assert.equal(corners.has("319,0"), true);
  assert.equal(corners.has("0,255"), true);
  assert.equal(corners.has("319,255"), true);
  for (const point of points) {
    const result = raster.queryPixel(point.col, point.row);
    assert.equal(result.elevationMeters, point.elevationMeters, point.name);
    assert.equal(
      result.slopeHundredthsDegree,
      point.slopeHundredthsDegree,
      point.name,
    );
    assert.equal(
      Math.abs(result.slopeDegrees - point.slopeHundredthsDegree * 0.01) < 1e-9,
      true,
    );
    assert.equal(Math.abs(result.lon - point.lon) < 1e-5, true);
    assert.equal(Math.abs(result.lat - point.lat) < 1e-5, true);
    // 经纬度反查同一像元，验证配准双向一致。
    const byLonLat = raster.queryLonLat(point.lon, point.lat);
    assert.equal(byLonLat.col, point.col);
    assert.equal(byLonLat.row, point.row);
    assert.equal(byLonLat.elevationMeters, point.elevationMeters);
    assert.equal(byLonLat.slopeHundredthsDegree, point.slopeHundredthsDegree);
  }
  // 非对称尺寸下越界与无数据处理明确，不以 0 代替。
  for (const [col, row] of [
    [-1, 0],
    [320, 0],
    [0, -1],
    [0, 256],
    [999, 999],
  ] as const) {
    assert.throws(
      () => raster.queryPixel(col, row),
      (error: unknown) =>
        error instanceof TerrainError && error.code === "OUT_OF_BOUNDS",
    );
    const response = raster.tryQueryPixel(col, row);
    assert.equal(response.ok, false);
    if (!response.ok) {
      assert.equal(response.errorCode, "OUT_OF_BOUNDS");
    }
  }
  assert.throws(
    () => raster.queryPixel(1.5, 2),
    (error: unknown) =>
      error instanceof TerrainError && error.code === "INVALID_COORDINATE",
  );
  const outsideLonLat = raster.tryQueryLonLat(0, 50);
  assert.equal(outsideLonLat.ok, false);
  if (!outsideLonLat.ok) {
    assert.equal(outsideLonLat.errorCode, "OUT_OF_BOUNDS");
  }
});

test("4.1 合成无数据像元返回 NO_DATA 且不被当作 0", () => {
  const raster = TerrainRaster.loadFromDirectory(terrainDir);
  const metadata = structuredClone(raster.metadata);
  const elev = Buffer.from(raster.rawElevation());
  const slope = Buffer.from(raster.rawSlope());
  const width = metadata.grid.width;
  const offset = (1 * width + 2) * 2;
  elev.writeInt16LE(metadata.elevation.nodata, offset);
  slope.writeUInt16LE(metadata.slope.nodata, offset);
  // 再构造一个仅坡度缺失的像元。
  const offset2 = (3 * width + 4) * 2;
  slope.writeUInt16LE(metadata.slope.nodata, offset2);
  const synthetic = new TerrainRaster(metadata, elev, slope);
  for (const [col, row] of [
    [2, 1],
    [4, 3],
  ] as const) {
    assert.throws(
      () => synthetic.queryPixel(col, row),
      (error: unknown) => error instanceof TerrainError && error.code === "NO_DATA",
    );
    const response = synthetic.tryQueryPixel(col, row);
    assert.equal(response.ok, false);
    if (!response.ok) {
      assert.equal(response.errorCode, "NO_DATA");
      assert.equal(Object.prototype.hasOwnProperty.call(response, "elevationMeters"), false);
    }
  }
  const neighbor = synthetic.queryPixel(3, 1);
  assert.equal(typeof neighbor.elevationMeters, "number");
  assert.notEqual(neighbor.elevationMeters, 0);
  const geo = samplePixelToLonLat(metadata, 2, 1);
  const pixel = lonLatToSamplePixel(metadata, geo.lon, geo.lat);
  assert.deepEqual(pixel, { col: 2, row: 1 });
});
