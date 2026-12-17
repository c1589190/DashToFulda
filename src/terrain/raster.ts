import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../storage/digest.js";
import {
  lonLatToSamplePixel,
  samplePixelToLonLat,
  type TerrainMetadata,
} from "./georef.js";

export type TerrainErrorCode = "OUT_OF_BOUNDS" | "NO_DATA" | "INVALID_COORDINATE";

export class TerrainError extends Error {
  readonly code: TerrainErrorCode;

  constructor(code: TerrainErrorCode, message: string) {
    super(message);
    this.name = "TerrainError";
    this.code = code;
  }
}

export interface TerrainPoint {
  col: number;
  row: number;
  lon: number;
  lat: number;
  elevationMeters: number;
  slopeHundredthsDegree: number;
  slopeDegrees: number;
}

export interface TerrainPointError {
  ok: false;
  errorCode: TerrainErrorCode;
  message: string;
}

export type TerrainPointResponse =
  | ({ ok: true } & TerrainPoint)
  | TerrainPointError;

export class TerrainRaster {
  readonly metadata: TerrainMetadata;
  private readonly elevation: Buffer;
  private readonly slope: Buffer;

  constructor(metadata: TerrainMetadata, elevation: Buffer, slope: Buffer) {
    const expectedSize = metadata.grid.width * metadata.grid.height * 2;
    if (elevation.length !== expectedSize || slope.length !== expectedSize) {
      throw new Error("Terrain raster byte size does not match metadata");
    }
    this.metadata = metadata;
    this.elevation = elevation;
    this.slope = slope;
  }

  static loadFromDirectory(dir: string): TerrainRaster {
    const metadata = JSON.parse(
      readFileSync(join(dir, "metadata.json"), "utf8"),
    ) as TerrainMetadata;
    const elevation = readFileSync(join(dir, metadata.elevation.file));
    const slope = readFileSync(join(dir, metadata.slope.file));
    if (sha256Hex(elevation) !== metadata.elevation.sha256) {
      throw new Error("Elevation raster checksum mismatch");
    }
    if (sha256Hex(slope) !== metadata.slope.sha256) {
      throw new Error("Slope raster checksum mismatch");
    }
    return new TerrainRaster(metadata, elevation, slope);
  }

  get width(): number {
    return this.metadata.grid.width;
  }

  get height(): number {
    return this.metadata.grid.height;
  }

  queryPixel(col: number, row: number): TerrainPoint {
    if (
      !Number.isInteger(col) ||
      !Number.isInteger(row) ||
      col < 0 ||
      row < 0 ||
      col >= this.width ||
      row >= this.height
    ) {
      if (
        !Number.isInteger(col) ||
        !Number.isInteger(row) ||
        !Number.isFinite(col) ||
        !Number.isFinite(row)
      ) {
        throw new TerrainError("INVALID_COORDINATE", "栅格坐标必须为整数");
      }
      throw new TerrainError(
        "OUT_OF_BOUNDS",
        `栅格点 (${col}, ${row}) 超出样例范围 ${this.width}×${this.height}`,
      );
    }
    const offset = (row * this.width + col) * 2;
    const elevation = this.elevation.readInt16LE(offset);
    const slopeRaw = this.slope.readUInt16LE(offset);
    if (
      elevation === this.metadata.elevation.nodata ||
      slopeRaw === this.metadata.slope.nodata
    ) {
      throw new TerrainError("NO_DATA", `栅格点 (${col}, ${row}) 为无数据`);
    }
    const center = samplePixelToLonLat(this.metadata, col, row);
    return {
      col,
      row,
      lon: center.lon,
      lat: center.lat,
      elevationMeters: elevation * this.metadata.elevation.scale,
      slopeHundredthsDegree: slopeRaw,
      slopeDegrees: slopeRaw * this.metadata.slope.scale,
    };
  }

  queryLonLat(lon: number, lat: number): TerrainPoint {
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -85.05112878 ||
      lat > 85.05112878
    ) {
      throw new TerrainError("INVALID_COORDINATE", "经纬度坐标无效");
    }
    const pixel = lonLatToSamplePixel(this.metadata, lon, lat);
    return this.queryPixel(pixel.col, pixel.row);
  }

  tryQueryPixel(col: number, row: number): TerrainPointResponse {
    try {
      return { ok: true, ...this.queryPixel(col, row) };
    } catch (error) {
      if (error instanceof TerrainError) {
        return { ok: false, errorCode: error.code, message: error.message };
      }
      return {
        ok: false,
        errorCode: "INVALID_COORDINATE",
        message: "地形点查失败",
      };
    }
  }

  tryQueryLonLat(lon: number, lat: number): TerrainPointResponse {
    try {
      return { ok: true, ...this.queryLonLat(lon, lat) };
    } catch (error) {
      if (error instanceof TerrainError) {
        return { ok: false, errorCode: error.code, message: error.message };
      }
      return {
        ok: false,
        errorCode: "INVALID_COORDINATE",
        message: "地形点查失败",
      };
    }
  }

  rawElevation(): Buffer {
    return this.elevation;
  }

  rawSlope(): Buffer {
    return this.slope;
  }
}

export interface PublicTerrainMetadata {
  name: string;
  description: string;
  attribution: string;
  license: string;
  registration: string;
  cropMethod: string;
  grid: TerrainMetadata["grid"];
  bounds: TerrainMetadata["bounds"];
  elevation: Pick<
    TerrainMetadata["elevation"],
    "encoding" | "unit" | "scale" | "nodata" | "width" | "height"
  >;
  slope: Pick<
    TerrainMetadata["slope"],
    "encoding" | "unit" | "scale" | "nodata" | "width" | "height"
  >;
  colorRamp: TerrainMetadata["colorRamp"];
  verifyPoints: TerrainMetadata["verifyPoints"];
  nodataPolicy: string;
}

export function publicTerrainMetadata(metadata: TerrainMetadata): PublicTerrainMetadata {
  return {
    name: metadata.name,
    description: metadata.description,
    attribution: metadata.source.attribution,
    license: metadata.source.license,
    registration: metadata.source.registration,
    cropMethod: metadata.source.cropMethod,
    grid: metadata.grid,
    bounds: metadata.bounds,
    elevation: {
      encoding: metadata.elevation.encoding,
      unit: metadata.elevation.unit,
      scale: metadata.elevation.scale,
      nodata: metadata.elevation.nodata,
      width: metadata.elevation.width,
      height: metadata.elevation.height,
    },
    slope: {
      encoding: metadata.slope.encoding,
      unit: metadata.slope.unit,
      scale: metadata.slope.scale,
      nodata: metadata.slope.nodata,
      width: metadata.slope.width,
      height: metadata.slope.height,
    },
    colorRamp: metadata.colorRamp,
    verifyPoints: metadata.verifyPoints,
    nodataPolicy: metadata.nodataPolicy,
  };
}
