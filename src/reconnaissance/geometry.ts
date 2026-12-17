import type { GeoPoint } from "../model/types.js";
import { validPoint } from "../intelligence/areas.js";
import { haversineKm } from "../intelligence/contact.js";
import { ReconError, type ReconArea, type ReconBounds, type ReconRules } from "./types.js";

const POINT_TOLERANCE_KM = 0.05;

export function validateReconArea(area: ReconArea | undefined, label = "区域"): ReconArea {
  if (!area || typeof area !== "object") {
    throw new ReconError("INVALID_AREA", `${label}缺失或格式无效`);
  }
  if (area.kind === "point") {
    if (!validPoint(area.point)) throw new ReconError("INVALID_AREA", `${label}点位无效`);
    return {
      kind: "point",
      point: { ...area.point },
      ...(area.label ? { label: area.label } : {}),
    };
  }
  if (area.kind === "circle") {
    if (!validPoint(area.center)) throw new ReconError("INVALID_AREA", `${label}圆心无效`);
    if (
      typeof area.radiusKm !== "number" ||
      !Number.isFinite(area.radiusKm) ||
      area.radiusKm <= 0 ||
      area.radiusKm > 2000
    ) {
      throw new ReconError("INVALID_AREA", `${label}半径无效`);
    }
    return {
      kind: "circle",
      center: { ...area.center },
      radiusKm: area.radiusKm,
      ...(area.label ? { label: area.label } : {}),
    };
  }
  if (area.kind === "polygon" || area.kind === "route") {
    const minPoints = area.kind === "polygon" ? 3 : 2;
    if (!Array.isArray(area.points) || area.points.length < minPoints) {
      throw new ReconError("INVALID_AREA", `${label}顶点数不足`);
    }
    if (!area.points.every(validPoint)) {
      throw new ReconError("INVALID_AREA", `${label}包含无效顶点`);
    }
    if (area.kind === "polygon" && Math.abs(polygonSignedArea(area.points)) < 1e-12) {
      throw new ReconError("INVALID_AREA", `${label}多边形面积为零`);
    }
    return {
      kind: area.kind,
      points: area.points.map((point) => ({ ...point })),
      ...(area.label ? { label: area.label } : {}),
    };
  }
  throw new ReconError("INVALID_AREA", `${label}类型无效`);
}

function polygonSignedArea(points: GeoPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.lon * b.lat - b.lon * a.lat;
  }
  return sum / 2;
}

function pointOnSegment(point: GeoPoint, a: GeoPoint, b: GeoPoint): boolean {
  const cross = (point.lat - a.lat) * (b.lon - a.lon) - (point.lon - a.lon) * (b.lat - a.lat);
  if (Math.abs(cross) > 1e-9) return false;
  const dot = (point.lon - a.lon) * (b.lon - a.lon) + (point.lat - a.lat) * (b.lat - a.lat);
  if (dot < -1e-9) return false;
  const lenSq = (b.lon - a.lon) ** 2 + (b.lat - a.lat) ** 2;
  return dot <= lenSq + 1e-9;
}

function pointInPolygon(point: GeoPoint, polygon: GeoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (pointOnSegment(point, a, b)) return true;
    const intersects =
      a.lat > point.lat !== b.lat > point.lat &&
      point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lon;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegmentKm(point: GeoPoint, a: GeoPoint, b: GeoPoint): number {
  let best = Number.POSITIVE_INFINITY;
  const steps = 12;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const sample = {
      lon: a.lon + (b.lon - a.lon) * t,
      lat: a.lat + (b.lat - a.lat) * t,
    };
    best = Math.min(best, haversineKm(point, sample));
  }
  return best;
}

export function pointInArea(point: GeoPoint, area: ReconArea): boolean {
  if (area.kind === "point") {
    return haversineKm(point, area.point) <= POINT_TOLERANCE_KM;
  }
  if (area.kind === "circle") {
    return haversineKm(point, area.center) <= area.radiusKm + 1e-6;
  }
  if (area.kind === "polygon") {
    return pointInPolygon(point, area.points);
  }
  if (area.kind === "route") {
    for (let i = 0; i < area.points.length - 1; i += 1) {
      if (distanceToSegmentKm(point, area.points[i]!, area.points[i + 1]!) <= POINT_TOLERANCE_KM) {
        return true;
      }
    }
    return area.points.some((candidate) => haversineKm(point, candidate) <= POINT_TOLERANCE_KM);
  }
  return false;
}

export function areaBoundingBox(area: ReconArea): ReconBounds {
  if (area.kind === "point") {
    return {
      minLon: area.point.lon,
      maxLon: area.point.lon,
      minLat: area.point.lat,
      maxLat: area.point.lat,
    };
  }
  if (area.kind === "circle") {
    const latDelta = area.radiusKm / 111.32;
    const lonDelta =
      area.radiusKm /
      (111.32 * Math.max(0.01, Math.cos((area.center.lat * Math.PI) / 180)));
    return {
      minLon: area.center.lon - lonDelta,
      maxLon: area.center.lon + lonDelta,
      minLat: area.center.lat - latDelta,
      maxLat: area.center.lat + latDelta,
    };
  }
  const lons = area.points.map((point) => point.lon);
  const lats = area.points.map((point) => point.lat);
  return {
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
}

export function sampleAreaPoints(area: ReconArea, resolution = 14): GeoPoint[] {
  const n = Math.max(2, Math.min(48, Math.floor(resolution)));
  if (area.kind === "point") return [{ ...area.point }];
  if (area.kind === "route") {
    const counts = Math.max(4, n * 2);
    const points: GeoPoint[] = [];
    for (let i = 0; i < area.points.length - 1; i += 1) {
      const a = area.points[i]!;
      const b = area.points[i + 1]!;
      const steps = Math.max(2, Math.ceil(counts / (area.points.length - 1)));
      for (let j = 0; j < steps; j += 1) {
        const t = j / steps;
        points.push({ lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t });
      }
    }
    points.push({ ...area.points[area.points.length - 1]! });
    return points;
  }
  const box = areaBoundingBox(area);
  const points: GeoPoint[] = [];
  if (area.kind === "circle") points.push({ ...area.center });
  for (let iy = 0; iy < n; iy += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const lon = box.minLon + ((ix + 0.5) / n) * (box.maxLon - box.minLon);
      const lat = box.minLat + ((iy + 0.5) / n) * (box.maxLat - box.minLat);
      const candidate = { lon, lat };
      if (pointInArea(candidate, area)) points.push(candidate);
    }
  }
  if (points.length === 0) {
    const fallback =
      area.kind === "circle" ? area.center : area.points[0]!;
    points.push({ ...fallback });
  }
  return points;
}

export function areaCoverageFraction(
  request: ReconArea,
  coverage: ReconArea[],
  resolution = 14,
): number {
  const samples = sampleAreaPoints(request, resolution);
  if (samples.length === 0) return 0;
  let covered = 0;
  for (const sample of samples) {
    if (coverage.some((area) => pointInArea(sample, area))) covered += 1;
  }
  return covered / samples.length;
}

export function nearestPointForArea(from: GeoPoint, area: ReconArea): GeoPoint {
  const samples = sampleAreaPoints(area, 10);
  let best = samples[0]!;
  let bestDistance = haversineKm(from, best);
  for (const point of samples) {
    const distance = haversineKm(from, point);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return { ...best };
}

export function distanceToAreaKm(from: GeoPoint, area: ReconArea): number {
  return haversineKm(from, nearestPointForArea(from, area));
}

export function validateAreaWithinBounds(
  area: ReconArea,
  bounds: ReconRules["bounds"],
): void {
  if (!bounds) return;
  if ("polygon" in bounds) {
    for (const sample of sampleAreaPoints(area, 8)) {
      if (!pointInPolygon(sample, bounds.polygon)) {
        throw new ReconError("OUT_OF_SCENARIO_BOUNDS", "侦察区域超出剧本边界");
      }
    }
    return;
  }
  const box = areaBoundingBox(area);
  if (
    box.minLon < bounds.minLon ||
    box.maxLon > bounds.maxLon ||
    box.minLat < bounds.minLat ||
    box.maxLat > bounds.maxLat
  ) {
    throw new ReconError("OUT_OF_SCENARIO_BOUNDS", "侦察区域超出剧本边界");
  }
}

export function areaLabel(area: ReconArea | undefined): string {
  if (!area) return "未指定区域";
  return area.label ?? area.kind;
}

export function areaSummary(area: ReconArea): Record<string, string | number> {
  const box = areaBoundingBox(area);
  return {
    kind: area.kind,
    minLon: Number(box.minLon.toFixed(4)),
    maxLon: Number(box.maxLon.toFixed(4)),
    minLat: Number(box.minLat.toFixed(4)),
    maxLat: Number(box.maxLat.toFixed(4)),
  };
}
