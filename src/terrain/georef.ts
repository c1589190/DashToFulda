export interface TerrainGridMeta {
  z: number;
  tileX: number;
  tileY: number;
  fullWidth: number;
  fullHeight: number;
  width: number;
  height: number;
  crop: { col: number; row: number };
  worldPixels: number;
  originPixelX: number;
  originPixelY: number;
}

export interface TerrainMetadata {
  schemaVersion: number;
  name: string;
  description: string;
  source: {
    dataset: string;
    attribution: string;
    license: string;
    sourcePaths: string[];
    sourceRetention: string;
    sourceSha256: Record<string, string>;
    registration: string;
    cropMethod: string;
    slopeMethod: string;
  };
  grid: TerrainGridMeta;
  bounds: { west: number; east: number; south: number; north: number };
  elevation: {
    file: string;
    encoding: string;
    unit: string;
    scale: number;
    nodata: number;
    width: number;
    height: number;
    size: number;
    sha256: string;
  };
  slope: {
    file: string;
    encoding: string;
    unit: string;
    scale: number;
    nodata: number;
    width: number;
    height: number;
    size: number;
    sha256: string;
  };
  colorRamp: {
    levels: number[];
    rgb: string[];
    note?: string;
  };
  verifyPoints: Array<{
    name: string;
    col: number;
    row: number;
    sourceCol: number;
    sourceRow: number;
    lon: number;
    lat: number;
    elevationMeters: number;
    slopeHundredthsDegree: number;
  }>;
  nodataPolicy: string;
}

export interface SamplePixel {
  col: number;
  row: number;
}

export function lonLatToFullPixel(
  z: number,
  lon: number,
  lat: number,
): { fullX: number; fullY: number } {
  const world = 256 * 2 ** z;
  const x = Math.floor((world * (lon + 180)) / 360);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(
    (world * (1 - Math.asinh(Math.tan(rad)) / Math.PI)) / 2,
  );
  return { fullX: x, fullY: y };
}

export function lonLatToSamplePixel(
  meta: Pick<TerrainMetadata, "grid">,
  lon: number,
  lat: number,
): SamplePixel {
  const { fullX, fullY } = lonLatToFullPixel(meta.grid.z, lon, lat);
  return {
    col: fullX - meta.grid.originPixelX,
    row: fullY - meta.grid.originPixelY,
  };
}

export function samplePixelToLonLat(
  meta: Pick<TerrainMetadata, "grid">,
  col: number,
  row: number,
): { lon: number; lat: number } {
  const world = meta.grid.worldPixels;
  const fullX = meta.grid.originPixelX + col + 0.5;
  const fullY = meta.grid.originPixelY + row + 0.5;
  return {
    lon: (fullX / world) * 360 - 180,
    lat:
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * fullY) / world))) * 180) /
      Math.PI,
  };
}

export function fullPixelToLonLat(
  meta: Pick<TerrainMetadata, "grid">,
  fullX: number,
  fullY: number,
): { lon: number; lat: number } {
  const world = meta.grid.worldPixels;
  return {
    lon: (fullX / world) * 360 - 180,
    lat:
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * fullY) / world))) * 180) /
      Math.PI,
  };
}
