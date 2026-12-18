import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { haversineKm } from '../intelligence/contact.js';
import {
  sampleAreaPoints,
  distanceToAreaKm,
  nearestPointForArea,
} from "./geometry.js";
import { resolveReconRules } from "./request-resolve.js";
import type {
  ReconRequestCandidate,
  ReconRules,
} from "./types.js";

export interface ReachableObservationPosition {
  unitId: string;
  from: GeoPoint;
  observationPost: GeoPoint;
  distanceKm: number;
  maxOneWayKm: number;
  canArrive: boolean;
  canReturn: boolean;
}

export interface ReconFeasibility {
  requestId: string;
  status: "feasible" | "partially-feasible" | "infeasible" | "clarification";
  reachable: boolean;
  canCoverFully: boolean;
  pendingSupport: boolean;
  reachablePositions: ReachableObservationPosition[];
  availableHours: number;
  speedKmPerHour: number;
  returnRequired: boolean;
  basis: string[];
}

function forcePosition(state: CampaignState, unitId: string): GeoPoint | undefined {
  const unit = state.units[unitId];
  if (unit) return { ...unit.location };
  const deployment = state.deployments?.entities.find(
    (entity) => entity.id === unitId || entity.formationNodeId === unitId,
  );
  return deployment ? { ...deployment.location } : undefined;
}

/** 事前可行性只依据本方授权单位与剧本规则，不读取隐藏敌军或私有对应关系。 */
export function checkReconFeasibility(
  state: CampaignState,
  request: Pick<ReconRequestCandidate, 'id' | 'kind' | 'area' | 'method' | 'force' | 'constraints'>,
  rulesInput?: ReconRules,
): ReconFeasibility {
  const rules = resolveReconRules(rulesInput);
  if (request.kind === "none" || !request.area || !request.constraints) {
    return {
      requestId: request.id,
      status: "clarification",
      reachable: false,
      canCoverFully: false,
      pendingSupport: false,
      reachablePositions: [],
      availableHours: 0,
      speedKmPerHour: rules.defaultSpeedKmPerHour ?? 40,
      returnRequired: false,
      basis: ["未提交主动侦察事项"],
    };
  }
  const pendingSupport = Boolean(request.force?.supportFromSeat && !request.force.supportApproved);
  const constraints = request.constraints;
  const availableHours = Math.max(0, constraints.endHour - constraints.startHour);
  const returnRequired = constraints.returnRequired;
  const speed = constraints.speedKmPerHour ?? rules.defaultSpeedKmPerHour ?? 40;
  const fixed = request.method === 'point-observation' || request.method === 'electronic-recon';
  const range = request.method && rules.observationKm?.[request.method];
  const observationKm = range !== undefined && Number.isFinite(range) && range >= 0 ? range : 0;
  const maxDistance = fixed ? 0 : speed * availableHours * (returnRequired ? 0.5 : 1);
  const positions: ReachableObservationPosition[] = [];
  const basis: string[] = [];
  for (const unitId of request.force?.unitIds ?? []) {
    const from = forcePosition(state, unitId);
    if (!from) continue;
    const observationPost = nearestPointForArea(from, request.area);
    const distanceKm = distanceToAreaKm(from, request.area);
    const canArrive = (fixed && range === undefined) || distanceKm <= maxDistance + observationKm + 1e-9;
    positions.push({
      unitId,
      from,
      observationPost: fixed ? from : observationPost,
      distanceKm,
      maxOneWayKm: maxDistance,
      canArrive,
      canReturn: request.method === "point-observation" || !constraints.returnRequired ? true : canArrive,
    });
  }
  for (const air of request.force?.air ?? []) {
    const base = state.airbases[air.baseId];
    if (!base?.location) continue;
    const observationPost = nearestPointForArea(base.location, request.area);
    const distanceKm = distanceToAreaKm(base.location, request.area);
    const airSpeed = rules.airSpeedKmPerHour ?? 600;
    const airMax = airSpeed * availableHours * (returnRequired ? 0.5 : 1);
    const canArrive = distanceKm <= airMax + observationKm;
    positions.push({
      unitId: `air:${air.shareId}`,
      from: { ...base.location },
      observationPost,
      distanceKm,
      maxOneWayKm: airMax,
      canArrive,
      canReturn: canArrive,
    });
  }
  if (positions.length === 0 && request.method !== "point-observation") {
    basis.push("缺少可核对的本方执行力量位置");
  }
  const reachable = positions.some((item) => item.canArrive && item.canReturn);
  if (request.method === "point-observation" && positions.length === 0) {
    basis.push("仅有单位静态位置可用，但缺少观察距离/通视图层");
  }
  if (pendingSupport) basis.push("待支援席位批准，未占用他方资源");
  const samples = sampleAreaPoints(request.area, rules.coverageSampleResolution);
  if ('points' in request.area) samples.push(...request.area.points);
  const canCoverFully = reachable && samples.every(p => positions.some(pos =>
    haversineKm(pos.from,p) <= pos.maxOneWayKm + observationKm + 1e-9));
  if (fixed && range === undefined) {
    basis.push("缺少观察距离、地形遮挡与传感器参数，需 GM 裁定覆盖");
  }
  let status: ReconFeasibility["status"];
  if (positions.length === 0) status = pendingSupport ? "clarification" : "infeasible";
  else if (!reachable) status = "infeasible";
  else if (!canCoverFully || (fixed && range === undefined)) status = "partially-feasible";
  else status = "feasible";
  return {
    requestId: request.id,
    status,
    reachable,
    canCoverFully: status === "feasible",
    pendingSupport,
    reachablePositions: positions,
    availableHours,
    speedKmPerHour: speed,
    returnRequired,
    basis,
  };
}

