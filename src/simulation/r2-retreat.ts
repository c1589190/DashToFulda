import type { GeoPoint, Side } from '../model/types.js';
import type { CampaignState } from '../model/campaign.js';
import { ReadinessError } from '../readiness/model.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';
import { availableHubs, fastestWithdrawal, withdrawalLanes, type CampaignLane } from './r2-campaign-route.js';
import { r2PointAt, r2RangeWindow } from './r2-contacts.js';

/** 只留恢复行程所需的数据；图、逐秒轨迹及战斗面不写进待撤项。 */
export interface RetreatPlan {
  kind: 'hub' | 'ordered' | 'rout' | 'ruling';
  origin: GeoPoint;
  laneIds: string[];
  seconds: number;
  hubId?: string;
  disengagingFrom?: string[];
}
export type RetreatZone = { center: GeoPoint; radiusKm: number }[];
export type RetreatContext = {
  config: R2CampaignRules;
  opponents: Map<string, string[]>;
  zones: Map<string, RetreatZone>;
};

/** 判定只用本场实投对位。分遣部队沿用本次锁面的来源圆，不看其他敌情。 */
export function retreatContext(config: R2CampaignRules, deployed: { id: string; location: GeoPoint }[],
  parties: ReadonlyMap<string, 'a' | 'b'>, ground?: import('./r2-ground-scheduler.js').GroundLock,
  disks?: readonly import('./r2-ground-fronts.js').GroundDisk[]): RetreatContext {
  const positions = new Map(deployed.map(unit => [unit.id, unit.location]));
  const radii = new Map(ground?.sources.map(s => [s.deploymentId, disks?.find(d => d.id === s.source)?.radius]));
  const opponents = new Map<string, string[]>(), zones = new Map<string, RetreatZone>();
  for (const [id, side] of parties) {
    const targets = ground ? ground.matchups.find(m => m.deploymentId === id)!.opponents :
      [...parties.keys()].filter(other => parties.get(other) !== side);
    opponents.set(id, targets);
    zones.set(id, targets.map(other => ({ center: positions.get(other)!,
      radiusKm: ground ? radii.get(id)! + radii.get(other)! : config.distanceModel ? 10 : 2 })));
  }
  return { config, opponents, zones };
}

/** 本席预演和路网选项都在原有强制行程之后生效。不要投影原骰、对手或补给图。 */
export function pendingRetreat(state: CampaignState, config: R2CampaignRules, side: Side, id: string) {
  const task = state.r2PendingWithdrawals?.find(row => row.deploymentId === id);
  if (!task?.plan) return;
  const legs = retreatLegs(config, side, task.plan, task.atSecond).filter(l => l.path.toSecond > state.hour * 3600);
  return { kind: task.plan.kind, remainingSeconds: task.plan.seconds - task.elapsed,
    until: task.atSecond + task.plan.seconds, paths: legs.map(l => l.path) };
}

/** 与调度器的瞬时复核一致。距离版不能拿整段平均纬度近似边界那一秒的纬度。 */
export function inRetreatContact(at: GeoPoint, center: GeoPoint, radiusKm: number, config: R2CampaignRules) {
  const point = { from: at, to: at, fromSecond: 0, toSecond: 1 };
  return !!r2RangeWindow(point, { ...point, from: center, to: center }, point, radiusKm,
    !config.distanceModel, config.groundFronts?.latitude);
}

/** 一条直段在单个接触圆内的时窗连续。跳到第一个圈外秒，若仍在另一圈内就继续。 */
function firstExit(lane: CampaignLane, zone: RetreatZone, config: R2CampaignRules) {
  const path = { from: lane.from, to: lane.to, fromSecond: 0, toSecond: lane.durationSeconds };
  const at = (second: number) => second === 0 ? lane.from : second === path.toSecond ? lane.to : r2PointAt(path, second);
  let second = 0;
  for (;;) {
    const position = at(second);
    const disk = zone.find(d => inRetreatContact(position, d.center, d.radiusKm, config));
    if (!disk) return second || undefined;
    if (inRetreatContact(lane.to, disk.center, disk.radiusKm, config)) return undefined;
    let inside = second, outside = path.toSecond;
    while (outside - inside > 1) {
      const middle = inside + Math.floor((outside - inside) / 2);
      if (inRetreatContact(at(middle), disk.center, disk.radiusKm, config)) inside = middle;
      else outside = middle;
    }
    second = outside;
  }
}

const same = (a: GeoPoint, b: GeoPoint) => a.lon === b.lon && a.lat === b.lat;
export function planRetreat(config: R2CampaignRules, side: Side, origin: GeoPoint,
  options: { destination?: GeoPoint; rout?: RetreatZone; ruling?: string[] } = {}): RetreatPlan | undefined {
  const lanes = withdrawalLanes(config, side, origin);
  const { destination, rout, ruling } = options;
  if (ruling && !rout) {
    const byId = new Map(lanes.map(lane => [lane.id, lane]));
    const seconds = ruling.reduce((sum,id) => {
      const lane = byId.get(id);
      if (!lane) throw new ReadinessError('NEEDS_RULING', 'R2_RETREAT_PLAN_INVALID');
      return sum + lane.durationSeconds;
    }, 0);
    return { kind: 'ruling', origin, laneIds: ruling, seconds };
  }
  const hubs = availableHubs(config, side);
  const best = fastestWithdrawal(lanes, origin, destination ? [destination] : hubs.map(h => h.point),
    rout ? lane => firstExit(lane, rout, config) : undefined);
  if (!best) return undefined;
  const base = { origin, laneIds: best.lanes, seconds: best.durationSeconds };
  if (rout || destination) return { ...base, kind: rout ? 'rout' : 'ordered' };
  const target = lanes.find(l => l.id === best.lanes.at(-1))!.to;
  return { ...base, kind: 'hub', hubId: hubs.find(h => same(h.point, target))!.id };
}

/** 以第一次离场时刻为时间原点重建整段；跨轮不重新选路，也不累计插值误差。 */
export function retreatLegs(config: R2CampaignRules, side: Side, plan: RetreatPlan, start: number) {
  const invalid = (): never => { throw new ReadinessError('NEEDS_RULING', 'R2_RETREAT_PLAN_INVALID'); };
  if (!config.retreat || !plan.origin || !Array.isArray(plan.laneIds) || !plan.laneIds.length ||
    new Set(plan.laneIds).size !== plan.laneIds.length || !Number.isSafeInteger(start) || start < 0 ||
    !Number.isSafeInteger(plan.seconds) || !Number.isSafeInteger(start + plan.seconds) ||
    !['hub','ordered','rout','ruling'].includes(plan.kind)) return invalid();
  const lanes = new Map(withdrawalLanes(config, side, plan.origin).map(lane => [lane.id, lane]));
  let from = plan.origin, fromSecond = start;
  return plan.laneIds.map((proofRef,index) => {
    const lane = lanes.get(proofRef);
    if (!lane || !same(lane.from, from)) return invalid();
    const last = index === plan.laneIds.length - 1;
    const duration = last ? start + plan.seconds - fromSecond : lane.durationSeconds;
    const stopsInTransit = duration < lane.durationSeconds;
    if (duration <= 0 || duration > lane.durationSeconds || (stopsInTransit && plan.kind !== 'rout')) return invalid();
    if (last && plan.kind === 'hub' && !availableHubs(config, side).some(h => h.id === plan.hubId && same(h.point, lane.to))) return invalid();
    const toSecond = fromSecond + duration;
    const to = stopsInTransit ? r2PointAt({ from, to: lane.to, fromSecond, toSecond: fromSecond + lane.durationSeconds }, toSecond) : lane.to;
    const path = { from, to, fromSecond, toSecond };
    from = to; fromSecond = toSecond;
    return { proofRef, path, stopsInTransit };
  });
}
