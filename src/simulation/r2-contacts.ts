import type { GeoPoint, Side } from "../model/types.js";
import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";

export interface R2TrajectorySegment {
  fromSecond: number;
  toSecond: number;
  from: GeoPoint;
  to: GeoPoint;
  corridor?: string;
}

export interface R2Trajectory {
  deploymentId: string;
  actionId: string;
  side: Side;
  segments: readonly R2TrajectorySegment[];
}

export interface R2ContactWindow {
  fromSecond: number;
  toSecond: number;
}

export interface R2ContactEpisode extends R2ContactWindow {
  key: string;
  red: Pick<R2Trajectory, "deploymentId" | "actionId">;
  blue: Pick<R2Trajectory, "deploymentId" | "actionId">;
  sameCorridor: boolean;
  screen: R2ContactWindow[];
  encounter: R2ContactWindow[];
}

const km = 6371 * Math.PI / 180;
const epsilon = 1e-9;

export function r2PointAt(segment: R2TrajectorySegment, second: number): GeoPoint {
  const f = (second - segment.fromSecond) / (segment.toSecond - segment.fromSecond);
  const lonDelta = (segment.to.lon - segment.from.lon + 540) % 360 - 180;
  return { lon: (segment.from.lon + lonDelta * f + 540) % 360 - 180, lat: segment.from.lat + (segment.to.lat - segment.from.lat) * f };
}

function overlap(a: R2ContactWindow, b: R2ContactWindow): R2ContactWindow | undefined {
  const fromSecond = Math.max(a.fromSecond, b.fromSecond);
  const toSecond = Math.min(a.toSecond, b.toSecond);
  return toSecond > fromSecond ? { fromSecond, toSecond } : undefined;
}

export function r2RangeWindow(a: R2TrajectorySegment, b: R2TrajectorySegment, window: R2ContactWindow,
  distance: number, inclusive: boolean, latitude?:number): R2ContactWindow | undefined {
  const a0 = r2PointAt(a, window.fromSecond), a1 = r2PointAt(a, window.toSecond);
  const b0 = r2PointAt(b, window.fromSecond), b1 = r2PointAt(b, window.toSecond);
  const scale = km * Math.cos(latitude===undefined ? (a0.lat + b0.lat + a1.lat + b1.lat) * Math.PI / 720 : latitude*Math.PI/180);
  const dx = ((a0.lon - b0.lon + 540) % 360 - 180) * scale;
  const dy = (a0.lat - b0.lat) * km;
  const delta = (start: number, end: number) => (end - start + 540) % 360 - 180;
  const vx = (delta(a0.lon, a1.lon) - delta(b0.lon, b1.lon)) * scale;
  const vy = (a1.lat - a0.lat - b1.lat + b0.lat) * km;
  const sum = vx * vx + vy * vy;
  const limit = distance + (inclusive ? epsilon : -epsilon);
  const c = dx * dx + dy * dy - limit * limit;
  if (sum < 1e-20) return c <= 0 ? window : undefined;
  const dot = dx * vx + dy * vy;
  const discr = dot * dot - sum * c;
  if (discr < 0) return undefined;
  const root = Math.sqrt(discr);
  const lo = Math.max(0, (-dot - root) / sum);
  const hi = Math.min(1, (-dot + root) / sum);
  if (lo > hi || hi < 0 || lo >= 1) return undefined;
  const length = window.toSecond - window.fromSecond;
  // 游戏秒内的切入点向上取整；上下限恰好落在同一秒时仍可记一次接触。
  const fromSecond = Math.max(window.fromSecond, Math.ceil(window.fromSecond + lo * length - epsilon));
  const toSecond = Math.min(window.toSecond, Math.floor(window.fromSecond + hi * length + epsilon) + 1);
  return fromSecond < toSecond ? { fromSecond, toSecond } : undefined;
}

function merge(windows: R2ContactWindow[]): R2ContactWindow[] {
  const result: R2ContactWindow[] = [];
  for (const item of windows.sort((a, b) => a.fromSecond - b.fromSecond || a.toSecond - b.toSecond)) {
    const last = result.at(-1);
    if (last && item.fromSecond <= last.toSecond) last.toSecond = Math.max(last.toSecond, item.toSecond);
    else result.push({ ...item });
  }
  return result;
}

export function validateR2Trajectories(trajectories: readonly R2Trajectory[]): void {
  const ids = new Set<string>();
  for (const row of trajectories) {
    if (!row.actionId || !row.deploymentId || ids.has(row.deploymentId) || (row.side !== "red" && row.side !== "blue")) {
      throw new ReadinessError("NEEDS_RULING", "机动轨迹来源缺失或同一部署被重复占用");
    }
    ids.add(row.deploymentId);
    let last: R2TrajectorySegment | undefined;
    for (const segment of row.segments) {
      assertReadinessSecond(segment.fromSecond);
      assertReadinessSecond(segment.toSecond);
      if (segment.fromSecond >= segment.toSecond || (last && (segment.fromSecond < last.toSecond ||
          (segment.fromSecond === last.toSecond && (last.to.lon !== segment.from.lon || last.to.lat !== segment.from.lat)))) ||
          [segment.from, segment.to].some(point => !Number.isFinite(point.lon) || !Number.isFinite(point.lat) ||
             Math.abs(point.lon) > 180 || Math.abs(point.lat) > 90)) {
        throw new ReadinessError("NEEDS_RULING", "机动轨迹时段重叠、连续位置不一致或坐标无效");
      }
      last = segment;
    }
  }
}

/** 客观事实流；不得直接投影为观察或席位情报。 */
export function computeR2ContactEpisodes(trajectories: readonly R2Trajectory[], window: R2ContactWindow, distanceModel?: 'range-v1'): R2ContactEpisode[] {
  assertReadinessSecond(window.fromSecond);
  assertReadinessSecond(window.toSecond);
  if (window.fromSecond >= window.toSecond) throw new ReadinessError("NEEDS_RULING", "接触扫描窗口无效");
  validateR2Trajectories(trajectories);
  const episodes: R2ContactEpisode[] = [];
  for (const red of trajectories.filter(row => row.side === "red")) for (const blue of trajectories.filter(row => row.side === "blue")) {
    const candidates: R2ContactWindow[] = [], corridors: R2ContactWindow[] = [];
    const screen: R2ContactWindow[] = [], encounter: R2ContactWindow[] = [];
    for (const a of red.segments) for (const b of blue.segments) {
      const interval = overlap(a, b);
      const scan = interval && overlap(interval, window);
      if (!scan) continue;
      if (a.corridor && a.corridor === b.corridor) { candidates.push(scan); corridors.push(scan); }
      const visible = r2RangeWindow(a, b, scan, 30, false);
      if (visible) candidates.push(visible);
      const canScreen = r2RangeWindow(a, b, scan, 8, true);
      if (canScreen) screen.push(canScreen);
      const isClose = distanceModel ? r2RangeWindow(a,b,scan,10,false) : r2RangeWindow(a, b, scan, 2, true);
      if (isClose) encounter.push(isClose);
    }
    const parties = { red: { deploymentId: red.deploymentId, actionId: red.actionId }, blue: { deploymentId: blue.deploymentId, actionId: blue.actionId } };
    for (const episode of merge(candidates)) {
      const within = (windows: R2ContactWindow[]) => merge(windows.flatMap(row => overlap(row, episode) ?? []));
      episodes.push({ ...episode, ...parties, key: JSON.stringify([red.deploymentId, red.actionId, blue.deploymentId, blue.actionId, episode.fromSecond]),
        sameCorridor: corridors.some(row => overlap(row, episode)), screen: within(screen), encounter: within(encounter) });
    }
  }
  return episodes.sort((a, b) => a.fromSecond - b.fromSecond || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
