import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { validateAirCommitments } from "./resources.js";
import {
  ReconError,
  type FrozenReconItem,
  type ReconAirUse,
  type ReconResourceUse,
} from "./types.js";

export interface TaskPlan {
  item: FrozenReconItem;
  taskInput: import("./types.js").ReconTaskAdjudicationInput;
  status: import("./types.js").ReconStatus;
  reason?: string;
  actualCoverage: import("./types.js").ReconArea[];
  coveredFraction: number;
  executions: Array<{
    unitIds: string[];
    air: FrozenReconItem["force"]["air"];
    startHour: number;
    endHour: number;
    position?: import("../model/types.js").GeoPoint;
  }>;
  observationPositions?: Array<{ point: import("../model/types.js").GeoPoint; atHour: number; note?: string }>;
  resourceUse: ReconResourceUse;
  airUse: ReconAirUse[];
  carried?: import("./types.js").ReconCarriedTask;
  resolvedOngoing?: string;
}

export interface PlanContext {
  openingHour: number;
  closingHour: number;
  deadlineHour: number;
  decisionEffectiveHour: number;
  rules: import("./types.js").ReconRules;
}

export function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function validateExecutionAir(
  state: CampaignState,
  item: FrozenReconItem,
  air: FrozenReconItem["force"]["air"],
): FrozenReconItem["force"]["air"] {
  const allowed = new Map(
    item.force.air.map((commitment) => [
      commitment.shareId,
      commitment,
    ]),
  );
  const seen = new Set<string>();
  const normalized: FrozenReconItem["force"]["air"] = [];
  for (const raw of air) {
    if (!raw || !allowed.has(raw.shareId) || seen.has(raw.shareId)) {
      throw new ReconError("RESOURCE_NOT_AUTHORIZED", "侦察实际使用未获授权的航空份额");
    }
    const original = allowed.get(raw.shareId)!;
    if (raw.baseId !== original.baseId) {
      throw new ReconError("RESOURCE_NOT_AUTHORIZED", "侦察航空份额机场与授权不符");
    }
    if (!Number.isInteger(raw.sorties) || raw.sorties <= 0 || raw.sorties > original.sorties) {
      throw new ReconError("RESOURCE_NOT_AUTHORIZED", "侦察实际使用的架次超出授权");
    }
    seen.add(raw.shareId);
    normalized.push({ ...original, sorties: raw.sorties });
  }
  return validateAirCommitments(state, item.side, normalized);
}

export function unionMinutes(
  executions: TaskPlan["executions"],
  openingHour: number,
  closingHour: number,
): number {
  if (executions.length === 0) return 0;
  const segments = executions
    .map((execution) => [
      Math.max(openingHour, execution.startHour),
      Math.min(closingHour, execution.endHour),
    ] as const)
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  if (segments.length === 0) return 0;
  let total = 0;
  let [start, end] = segments[0]!;
  for (let i = 1; i < segments.length; i += 1) {
    const [nextStart, nextEnd] = segments[i]!;
    if (nextStart <= end) {
      end = Math.max(end, nextEnd);
    } else {
      total += end - start;
      start = nextStart;
      end = nextEnd;
    }
  }
  total += end - start;
  return Math.round(total * 60);
}

export { openingCoefficient as airCoefficient } from './resource-units.js';

export function emptyResourceUse(item: FrozenReconItem): ReconResourceUse {
  return {
    taskId: item.id,
    side: item.side,
    seat: item.seat,
    ...(item.method ? { method: item.method } : {}),
    unitIds: [],
    air: [],
    unitOccupancy: [],
    effectiveAirSortiesBySide: { red: 0, blue: 0 },
    minutes: 0,
    startHour: null,
    endHour: null,
  };
}
