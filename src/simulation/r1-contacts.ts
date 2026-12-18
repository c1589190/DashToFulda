import type { GeoPoint } from "../model/types.js";
import type { R1ContactEvent } from "./r1-types.js";
import type { MovementTrajectory, TrajectorySegment } from "./r1-movement.js";
import { toGameSeconds } from "./r1-time.js";

const KM_PER_DEG_LAT = (6371 * Math.PI) / 180;

function toLocalKm(point: GeoPoint, originLat: number): { x: number; y: number } {
  const latRad = (originLat * Math.PI) / 180;
  return {
    x: point.lon * KM_PER_DEG_LAT * Math.cos(latRad),
    y: point.lat * KM_PER_DEG_LAT,
  };
}

function fromLocalKm(point: { x: number; y: number }, originLat: number): GeoPoint {
  const latRad = (originLat * Math.PI) / 180;
  return {
    lon: point.x / (KM_PER_DEG_LAT * Math.cos(latRad)),
    lat: point.y / KM_PER_DEG_LAT,
  };
}

function pointAt(segment: TrajectorySegment, second: number): GeoPoint {
  if (segment.stationary || segment.endSecond <= segment.startSecond) return { ...segment.from };
  const f = (second - segment.startSecond) / (segment.endSecond - segment.startSecond);
  return {
    lon: segment.from.lon + (segment.to.lon - segment.from.lon) * f,
    lat: segment.from.lat + (segment.to.lat - segment.from.lat) * f,
  };
}

interface Interval {
  startSecond: number;
  endSecond: number;
  minDistanceKm: number;
  sameCorridor: boolean;
  withinDistance: boolean;
}

function distanceInterval(
  a: TrajectorySegment,
  b: TrajectorySegment,
  thresholdKm: number,
): Interval | null {
  const start = Math.max(a.startSecond, b.startSecond);
  const end = Math.min(a.endSecond, b.endSecond);
  if (end <= start) return null;
  const originLat = (a.from.lat + b.from.lat) / 2;
  const a0 = toLocalKm(pointAt(a, start), originLat);
  const a1 = toLocalKm(pointAt(a, end), originLat);
  const b0 = toLocalKm(pointAt(b, start), originLat);
  const b1 = toLocalKm(pointAt(b, end), originLat);
  const dur = end - start;
  const r0 = { x: a0.x - b0.x, y: a0.y - b0.y };
  const v = {
    x: (a1.x - a0.x - (b1.x - b0.x)) / dur,
    y: (a1.y - a0.y - (b1.y - b0.y)) / dur,
  };
  const qa = v.x * v.x + v.y * v.y;
  const qb = 2 * (r0.x * v.x + r0.y * v.y);
  const qc = r0.x * r0.x + r0.y * r0.y - thresholdKm * thresholdKm;
  const minDistAt = (dt: number): number => {
    const x = r0.x + v.x * dt;
    const y = r0.y + v.y * dt;
    return Math.sqrt(x * x + y * y);
  };
  let lo: number | null = null;
  let hi: number | null = null;
  if (qa <= 1e-12) {
    if (qc < -1e-9) {
      lo = 0;
      hi = dur;
    } else {
      return null;
    }
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc <= 0) return null;
    const root = Math.sqrt(disc);
    const r1 = (-qb - root) / (2 * qa);
    const r2 = (-qb + root) / (2 * qa);
    lo = Math.max(0, Math.min(r1, r2));
    hi = Math.min(dur, Math.max(r1, r2));
    if (lo >= hi - 1e-9) return null;
  }
  const minAt =
    qa > 1e-12
      ? Math.min(dur, Math.max(0, -qb / (2 * qa)))
      : 0;
  const minDistanceKm = Math.min(minDistAt(lo), minDistAt(hi), minDistAt(minAt));
  return {
    startSecond: start + (lo ?? 0),
    endSecond: start + (hi ?? dur),
    minDistanceKm,
    sameCorridor: false,
    withinDistance: true,
  };
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.startSecond - b.startSecond);
  const merged: Interval[] = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (last && item.startSecond <= last.endSecond + 1e-6) {
      last.endSecond = Math.max(last.endSecond, item.endSecond);
      last.minDistanceKm = Math.min(last.minDistanceKm, item.minDistanceKm);
      last.sameCorridor = last.sameCorridor || item.sameCorridor;
      last.withinDistance = last.withinDistance || item.withinDistance;
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

export function computeContactEvents(
  trajectories: MovementTrajectory[],
  window: { startHour: number; endHour: number },
  thresholdKm = 30,
): R1ContactEvent[] {
  const windowStart = toGameSeconds(window.startHour);
  const windowEnd = toGameSeconds(window.endHour);
  const events: R1ContactEvent[] = [];
  const reds = trajectories.filter((item) => item.side === "red");
  const blues = trajectories.filter((item) => item.side === "blue");
  for (const red of reds) {
    for (const blue of blues) {
      const intervals: Interval[] = [];
      const sameCorridor =
        !!red.corridor && !!blue.corridor && red.corridor === blue.corridor;
      if (sameCorridor) {
        let minDistance = Number.POSITIVE_INFINITY;
        for (const a of red.segments) {
          for (const b of blue.segments) {
            const start = Math.max(a.startSecond, b.startSecond);
            const end = Math.min(a.endSecond, b.endSecond);
            if (end <= start) continue;
            const originLat = (a.from.lat + b.from.lat) / 2;
            for (const t of [start, end]) {
              const pa = toLocalKm(pointAt(a, t), originLat);
              const pb = toLocalKm(pointAt(b, t), originLat);
              minDistance = Math.min(
                minDistance,
                Math.hypot(pa.x - pb.x, pa.y - pb.y),
              );
            }
          }
        }
        intervals.push({
          startSecond: windowStart,
          endSecond: windowEnd,
          minDistanceKm: Number.isFinite(minDistance) ? minDistance : 0,
          sameCorridor: true,
          withinDistance: false,
        });
      }
      for (const a of red.segments) {
        for (const b of blue.segments) {
          const found = distanceInterval(a, b, thresholdKm);
          if (found) intervals.push(found);
        }
      }
      const merged = mergeIntervals(intervals);
      merged.forEach((interval, index) => {
        events.push({
          eventId: `contact:${red.unitId}:${blue.unitId}:${index + 1}`,
          red: red.unitId,
          blue: blue.unitId,
          startHour: interval.startSecond / 3600,
          endHour: interval.endSecond / 3600,
          minDistanceKm: Math.round(interval.minDistanceKm * 1000) / 1000,
          sameCorridor: interval.sameCorridor,
          conditions: {
            withinDistance: interval.withinDistance,
            sameCorridor: interval.sameCorridor,
          },
          grantsIdentification: false,
          identificationLevel: null,
        });
      });
    }
  }
  return events.sort((a, b) => a.startHour - b.startHour || a.eventId.localeCompare(b.eventId));
}

export { pointAt, fromLocalKm };
