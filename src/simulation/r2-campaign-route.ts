import { z } from "zod";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import { ReadinessError } from "../readiness/model.js";
import type { R2CampaignRules } from "./r2-campaign-rules.js";
import type { R2EngagementAuthorization } from "./r2-movement-orders.js";
import { chooseR2Route, fastestPath, type R2RouteLane } from "./r2-route.js";

export type CampaignLane = R2CampaignRules["lanes"][number];
export const r2Destination = z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });
const node = (point: GeoPoint) => `${point.lon},${point.lat}`;

export function campaignLanes(config: R2CampaignRules, side: Side, withdraw = false) {
  return config.lanes.filter(lane => lane.passable && lane.access?.side === side &&
    (!lane.withdrawalFor || withdraw && lane.withdrawalFor === side));
}

/** 只接受严格位于原路段内部的实到点；端点需另核抵达通路。 */
export function transitRatio(l: CampaignLane, point: GeoPoint) {
  const dx=l.to.lon-l.from.lon, dy=l.to.lat-l.from.lat;
  const ratio=((point.lon-l.from.lon)*dx+(point.lat-l.from.lat)*dy)/(dx*dx+dy*dy);
  if (ratio>0 && ratio<1 && Math.hypot(l.from.lon+dx*ratio-point.lon,l.from.lat+dy*ratio-point.lat)<=1e-9) return ratio;
}

/** 分区局可在已验证路段中途跨轮。只截取精确共线的可走方向，保留原路段 ID 和通行限制。 */
export function resumeLanes(lanes: CampaignLane[], point: GeoPoint) {
  if (lanes.some(l=>node(l.from)===node(point))) return lanes;
  return lanes.map(l=>{
    const ratio=transitRatio(l,point);
    if (ratio===undefined) return l;
    return {...l,from:point,durationSeconds:Math.max(1,Math.round(l.durationSeconds*(1-ratio)))};
  });
}

/** 先按锁定的整段撤退成本计时，再从实到点截取剩余部分。 */
export function withdrawalLanes(config: R2CampaignRules, side: Side, from: GeoPoint) {
  const allowed = campaignLanes(config, side, true);
  return resumeLanes(allowed.map(lane => ({ ...lane, durationSeconds: config.retreat!.seconds[lane.id]! })), from);
}

export function validWithdrawalDestination(config: R2CampaignRules, side: Side, target: GeoPoint) {
  return !!config.retreat && campaignLanes(config, side, true).some(lane => node(lane.to) === node(target));
}

export function availableHubs(config: R2CampaignRules, side: Side) {
  return config.retreat!.hubs.filter(hub => hub.side === side && hub.available !== false);
}

/** exit 给出首次脱离秒数时，路段就地截断并通向同一个虚拟终点。 */
export function fastestWithdrawal(lanes: CampaignLane[], from: GeoPoint, destinations: GeoPoint[],
  exit?: (lane: CampaignLane) => number | undefined) {
  const edges = new Map<string, R2RouteLane[]>();
  const goals = new Set(exit ? ['exit'] : destinations.map(node));
  // 强制撤离必须产生实际位移，当前位置不能作为一条零长度退路。
  goals.delete(node(from));
  for (const lane of lanes) {
    const seconds = exit?.(lane);
    const key = node(lane.from);
    const outgoing = edges.get(key) ?? [];
    outgoing.push({ id: lane.id, passable: lane.passable, from: key, to: seconds !== undefined ? 'exit' : node(lane.to),
      durationSeconds: seconds ?? lane.durationSeconds });
    edges.set(key, outgoing);
  }
  return fastestPath(node(from), goals, edges);
}

export function bindCampaignRoute(input: { state: CampaignState; config: R2CampaignRules; side: Side; seat: SeatId;
  from: GeoPoint; second: number; authorization: R2EngagementAuthorization; withdraw: boolean;
  destination?: GeoPoint; routeLaneIds?: readonly string[] }) {
  const weighted = input.withdraw && input.config.retreat;
  const permitted = weighted ? withdrawalLanes(input.config, input.side, input.from) : campaignLanes(input.config, input.side, input.withdraw);
  const lanes = !weighted && (input.config.cityControl || input.config.retreat) ? resumeLanes(permitted,input.from) : permitted;
  const byId = new Map(lanes.map(lane => [lane.id, lane]));
  const ids = input.routeLaneIds;
  if (ids && (ids.length > 50 || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id)))) {
    throw new ReadinessError("NEEDS_RULING", "R2_ACTION_ROUTE_UNVERIFIED");
  }
  if (weighted && !ids) {
    const goals = input.destination ? [input.destination] : availableHubs(input.config, input.side).map(h => h.point);
    const route = fastestWithdrawal(lanes, input.from, goals);
    if (!route) throw new ReadinessError('NEEDS_RULING', 'R2_ACTION_ROUTE_UNVERIFIED');
    return { lanes: route.lanes.map(id => byId.get(id)!), source: 'selected' as const, plannedSeconds: route.durationSeconds };
  }
  const to = input.destination ?? (ids?.length ? byId.get(ids.at(-1)!)?.to : undefined);
  if (!to || !ids && node(input.from) === node(to)) throw new ReadinessError("NEEDS_RULING", "R2_ACTION_DESTINATION_REQUIRED");
  const route = chooseR2Route({ state: input.state, seat: input.seat, decisionSecond: input.second,
    from: node(input.from), to: node(to), authorization: input.authorization, routeLaneIds: ids,
    policy: { knownThreatSeconds: input.config.knownThreatSeconds },
    lanes: lanes.map(lane => ({ ...lane, from: node(lane.from), to: node(lane.to) })) });
  if (!route.routeLaneIds.length || route.routeLaneIds.length > 50) throw new ReadinessError("NEEDS_RULING", "R2_ACTION_ROUTE_UNVERIFIED");
  return { lanes: route.routeLaneIds.map(id => byId.get(id)!), source: route.source, plannedSeconds: route.durationSeconds };
}

/** Seat/UI projection exposes only reachable, passable route endpoints on the caller's own side. */
export function reachableCampaignDestinations(lanes: readonly CampaignLane[], from: GeoPoint) {
  const edges = new Map<string, CampaignLane[]>();
  for (const lane of lanes) {
    const key = node(lane.from);
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key)!.push(lane);
  }
  const seen = new Set([node(from)]), queue = [from], destinations: GeoPoint[] = [];
  for (const point of queue) for (const lane of edges.get(node(point)) ?? []) {
    if (seen.has(node(lane.to))) continue;
    seen.add(node(lane.to));
    destinations.push(lane.to);
    queue.push(lane.to);
  }
  return destinations;
}
