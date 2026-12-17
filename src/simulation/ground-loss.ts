import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { applyLoss as applyFormationLoss } from "../deployment/ledger.js";
import { DeploymentError } from "../deployment/types.js";
import { TrialError } from "./errors.js";
import type { LossInput } from "./types.js";

export function validGeoPoint(point: GeoPoint | undefined): point is GeoPoint {
  return (
    !!point &&
    typeof point.lon === "number" &&
    typeof point.lat === "number" &&
    Number.isFinite(point.lon) &&
    Number.isFinite(point.lat) &&
    point.lon >= -180 &&
    point.lon <= 180 &&
    point.lat >= -90 &&
    point.lat <= 90
  );
}


export function applyLoss(
  unitId: string,
  loss: LossInput | undefined,
  candidate: CampaignState,
  lossId: string,
  hour: number,
): { personnel: number; equipment: Record<string, number> } {
  const delta = { personnel: 0, equipment: {} as Record<string, number> };
  if (!loss) return delta;
  const unit = candidate.units[unitId];
  if (!unit) {
    throw new TrialError("UNKNOWN_UNIT", "3B", `战损引用未知单位：${unitId}`);
  }
  const personnel = loss.personnel ?? 0;
  if (!Number.isInteger(personnel) || personnel < 0) {
    throw new TrialError("INVALID_LOSS", "3B", `单位 ${unitId} 人员损失无效`);
  }
  const equipment: Record<string, number> = {};
  for (const [model, rawCount] of Object.entries(loss.equipment ?? {})) {
    if (!Number.isInteger(rawCount) || rawCount < 0) {
      throw new TrialError("INVALID_LOSS", "3B", `单位 ${unitId} 装备损失无效`);
    }
    equipment[model] = rawCount;
  }
  try {
    const applied = applyFormationLoss(candidate, {
      id: lossId,
      unitId,
      personnel,
      equipment,
      hour,
      source: "3B",
    });
    Object.assign(candidate, applied.state);
    const record = applied.record;
    delta.personnel = record.personnel;
    delta.equipment = { ...record.equipment };
    return delta;
  } catch (error) {
    if (error instanceof DeploymentError) {
      throw new TrialError("INVALID_LOSS", "3B", `单位 ${unitId} 损失无效：${error.message}`);
    }
    throw error;
  }
}

