import { queryIntelligence } from "../intelligence/query.js";
import type { CampaignState } from "../model/campaign.js";
import { seatSide, type GeoPoint, type SeatId } from "../model/types.js";
import { distanceToAreaKm } from "../reconnaissance/geometry.js";
import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import type { R2EngagementAuthorization } from "./r2-movement-orders.js";

export interface R2RouteLane {
  id: string;
  from: string;
  to: string;
  durationSeconds: number;
  passable: boolean;
  /** 剧本指定的选路风险采样点；不是裁判真值或敌军位置。 */
  exposurePoint?: GeoPoint;
}

export interface R2RoutePolicy {
  /** 不同授权的风险权重由同一合成局的规则给出。 */
  knownThreatSeconds: Record<R2EngagementAuthorization, number>;
}

interface RouteLabel {
  node: string;
  lanes: string[];
  durationSeconds: number;
  score: number;
}

function compareLabel(a: RouteLabel, b: RouteLabel): number {
  const metric = a.score - b.score || a.durationSeconds - b.durationSeconds;
  if (metric) return metric;
  for (let i = 0; i < Math.min(a.lanes.length, b.lanes.length); i++) {
    const x = a.lanes[i]!, y = b.lanes[i]!;
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.lanes.length - b.lanes.length;
}

function invalid(message: string): never {
  throw new ReadinessError("NEEDS_RULING", message);
}

/** 只对当前席位的已送达投影评分。决策时点以后取得的报告不追溯改写路径。 */
export function chooseR2Route(input: {
  state: CampaignState;
  seat: SeatId;
  decisionSecond: number;
  from: string;
  to: string;
  lanes: readonly R2RouteLane[];
  policy: R2RoutePolicy;
  authorization: R2EngagementAuthorization;
  routeLaneIds?: readonly string[];
}) {
  assertReadinessSecond(input.decisionSecond);
  const byId = new Map<string, R2RouteLane>();
  const byNode = new Map<string, R2RouteLane[]>();
  const nodes = new Set<string>();
  for (const lane of input.lanes) {
    const point = lane.exposurePoint;
    if (!lane.id || !lane.from || !lane.to || byId.has(lane.id) || typeof lane.passable !== "boolean" ||
        !Number.isSafeInteger(lane.durationSeconds) || lane.durationSeconds <= 0 || (point &&
          (!Number.isFinite(point.lat) || !Number.isFinite(point.lon) || Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180))) {
      invalid("机动路段数据无效");
    }
    nodes.add(lane.from);
    nodes.add(lane.to);
    byId.set(lane.id, lane);
    if (lane.passable) {
      const edges = byNode.get(lane.from) ?? [];
      edges.push(lane);
      byNode.set(lane.from, edges);
    }
  }
  const opening: RouteLabel = { node: input.from, lanes: [], durationSeconds: 0, score: 0 };
  if (!nodes.has(input.from) || !nodes.has(input.to)) invalid("缺少机动起点或终点");
  if (input.routeLaneIds) {
    let label = opening;
    for (const id of input.routeLaneIds) {
      const lane = byId.get(id);
      if (!lane || !lane.passable || lane.from !== label.node) invalid("原指定路线不连通或不可通行，需复核原令");
      label = extend(label, lane, 0);
    }
    if (label.node !== input.to) invalid("原指定路线未通往原令终点");
    return { source: "specified" as const, routeLaneIds: label.lanes, durationSeconds: label.durationSeconds };
  }
  const weight = input.policy.knownThreatSeconds[input.authorization];
  if (!Number.isSafeInteger(weight) || weight < 0) invalid("缺少合规的已知威胁选路权重");
  const atHour = input.decisionSecond / 3600;
  const threats = weight === 0 ? [] : queryIntelligence(input.state, {
    side: seatSide(input.seat), seat: input.seat, atHour,
  }).reports.filter(report => report.status === "active" && !report.expired && report.identification !== "false" &&
    report.deliveredAtHour !== null && report.deliveredAtHour <= atHour && report.observedAtHour <= atHour);
  const risk = (lane: R2RouteLane): number => {
    const point = lane.exposurePoint;
    if (!point) return 0;
    return threats.some(report => {
      const estimate = report.estimatedPosition;
      return (report.possibleActivityArea && distanceToAreaKm(point, report.possibleActivityArea) === 0) ||
        (estimate && distanceToAreaKm(point, { kind: "point", point: estimate }) <= estimate.errorRadiusKm);
    }) ? weight : 0;
  };
  const route = fastestPath(input.from, new Set([input.to]), byNode, risk);
  if (!route) return invalid("没有通往原令终点的可行路线");
  return { source: "selected" as const, routeLaneIds: route.lanes, durationSeconds: route.durationSeconds };
}

/** 非负代价、多目标同一次搜索。等时按完整路段 ID 序列稳定裁决。 */
export function fastestPath(from: string, goals: ReadonlySet<string>, byNode: ReadonlyMap<string, R2RouteLane[]>,
  risk: (lane: R2RouteLane) => number = () => 0) {
  const opening: RouteLabel = { node: from, lanes: [], durationSeconds: 0, score: 0 };
  const best = new Map([[opening.node, opening]]);
  const pending = new Map([[opening.node, opening]]);
  while (pending.size) {
    const current = [...pending.values()].reduce((a, b) => compareLabel(a, b) <= 0 ? a : b);
    pending.delete(current.node);
    if (goals.has(current.node)) return current;
    for (const lane of byNode.get(current.node) ?? []) {
      if (!lane.passable) continue;
      const next = extend(current, lane, risk(lane));
      const prior = best.get(next.node);
      if (!prior || compareLabel(next, prior) < 0) {
        best.set(next.node, next);
        pending.set(next.node, next);
      }
    }
  }
  return undefined;
}

function extend(previous: RouteLabel, lane: R2RouteLane, risk: number): RouteLabel {
  const durationSeconds = previous.durationSeconds + lane.durationSeconds;
  const score = previous.score + lane.durationSeconds + risk;
  if (!Number.isSafeInteger(durationSeconds) || !Number.isSafeInteger(score)) invalid("机动累计耗时超出范围");
  return { node: lane.to, lanes: [...previous.lanes, lane.id], durationSeconds, score };
}
