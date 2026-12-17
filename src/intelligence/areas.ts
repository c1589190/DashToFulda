import type { GeoPoint } from "../model/types.js";
import {
  IntelligenceError,
  type IntelArea,
  type IntelPositionEstimate,
  type IntelUnitSnapshot,
} from "./types.js";

export function validPoint(point: unknown): point is GeoPoint {
  const p = point as Partial<GeoPoint> | undefined;
  return (
    !!p &&
    typeof p.lon === "number" &&
    typeof p.lat === "number" &&
    Number.isFinite(p.lon) &&
    Number.isFinite(p.lat) &&
    p.lon >= -180 &&
    p.lon <= 180 &&
    p.lat >= -90 &&
    p.lat <= 90
  );
}

export function validateIntelArea(area: IntelArea | undefined): IntelArea | undefined {
  if (!area) return undefined;
  if (area.kind === "point" && validPoint(area.point)) {
    return { ...area, point: { ...area.point } };
  }
  if (
    area.kind === "circle" &&
    validPoint(area.center) &&
    typeof area.radiusKm === "number" &&
    Number.isFinite(area.radiusKm) &&
    area.radiusKm > 0
  ) {
    return { ...area, center: { ...area.center } };
  }
  if (
    area.kind === "polygon" &&
    Array.isArray(area.points) &&
    area.points.length >= 3 &&
    area.points.every(validPoint)
  ) {
    return { ...area, points: area.points.map((point) => ({ ...point })) };
  }
  if (
    area.kind === "route" &&
    Array.isArray(area.points) &&
    area.points.length >= 2 &&
    area.points.every(validPoint)
  ) {
    return { ...area, points: area.points.map((point) => ({ ...point })) };
  }
  throw new IntelligenceError("INVALID_INTEL_INPUT", "情报区域几何无效");
}

export function estimateCenter(
  estimate?: IntelPositionEstimate | IntelArea,
): GeoPoint | undefined {
  if (!estimate) return undefined;
  if ("lon" in estimate && "lat" in estimate) {
    return { lon: estimate.lon, lat: estimate.lat };
  }
  if (estimate.kind === "point") return { ...estimate.point };
  if (estimate.kind === "circle") return { ...estimate.center };
  if (estimate.kind === "polygon" || estimate.kind === "route") {
    const points = estimate.points;
    const lon = points.reduce((sum, point) => sum + point.lon, 0) / points.length;
    const lat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
    return { lon, lat };
  }
  return undefined;
}

export function updatePossibleActivityArea(
  snapshot: IntelUnitSnapshot,
  atHour: number,
  basis: {
    mobilityKmPerHour?: number;
    terrainFactor?: number;
    maxRadiusKm?: number;
  } = {},
): IntelUnitSnapshot {
  const next = structuredClone(snapshot);
  if (!Number.isFinite(atHour) || atHour <= snapshot.lastObservedHour) return next;
  const elapsed = atHour - snapshot.lastObservedHour;
  const mobility = basis.mobilityKmPerHour ?? snapshot.knownMobilityKmPerHour;
  const position = snapshot.estimatedPosition ?? estimateCenter(snapshot.possibleActivityArea);
  if (mobility !== undefined && Number.isFinite(mobility) && mobility > 0 && position) {
    const factor = basis.terrainFactor ?? 1;
    const baseRadius =
      snapshot.estimatedPosition?.errorRadiusKm ??
      (snapshot.possibleActivityArea?.kind === "circle"
        ? snapshot.possibleActivityArea.radiusKm
        : 0);
    const maxRadius = basis.maxRadiusKm ?? Number.POSITIVE_INFINITY;
    const radiusKm = Math.min(maxRadius, baseRadius + elapsed * mobility * factor);
    next.possibleActivityArea = {
      kind: "circle",
      center: { lon: position.lon, lat: position.lat },
      radiusKm,
      label: "可能活动区",
    };
    next.activityAreaUnknown = false;
    return next;
  }
  if (!next.possibleActivityArea && position) {
    next.possibleActivityArea = {
      kind: "circle",
      center: { ...position },
      radiusKm: snapshot.estimatedPosition?.errorRadiusKm ?? 0,
      label: "最后已知位置",
    };
  }
  next.activityAreaUnknown = true;
  return next;
}
