import type { CommandAssignments } from "../formations/assignment.js";
import type { FormationDocument } from "../formations/tree.js";
import type { GeoPoint, Side } from "./types.js";

export interface UnitLosses {
  personnel: number;
  equipment: Record<string, number>;
}

export interface UnitSymbol {
  arm: "armor" | "mechanized" | "cavalry" | "infantry" | "headquarters";
  echelon: "battalion" | "regiment" | "brigade" | "division" | "corps" | "army" | "armyGroup";
  label: string;
}

export interface OperationalUnit {
  combatRadiusKm?: number;
  symbol?: UnitSymbol;
  id: string;
  name: string;
  side: Side;
  formationNodeId: string;
  location: GeoPoint;
  personnel: number;
  equipment: Record<string, number>;
  losses: UnitLosses;
}

export type AirbaseStatus = "normal" | "damaged" | "destroyed";

export interface AirbaseState {
  id: string;
  name: string;
  side: Side;
  location: GeoPoint;
  status: AirbaseStatus;
  repairHoursRemaining: number;
}

export interface CampaignState {
  victory?: { hour: number; unitIds: string[]; winner: Side | "draw" };
  campaignId: string;
  /** 正式游戏时钟，以 H+0 起算的小时数表示。 */
  hour: number;
  formations: FormationDocument;
  commandAssignments: CommandAssignments;
  units: Record<string, OperationalUnit>;
  airbases: Record<string, AirbaseState>;
}

export function cloneCampaignState(state: CampaignState): CampaignState {
  return structuredClone(state);
}

export function normalizeCandidateState(state: CampaignState, closingHour: number): CampaignState {
  const copy = cloneCampaignState(state);
  copy.hour = closingHour;
  for (const unit of Object.values(copy.units)) {
    for (const model of Object.keys(unit.equipment)) {
      if (!Number.isFinite(unit.equipment[model]) || (unit.equipment[model] ?? 0) < 0) {
        unit.equipment[model] = 0;
      }
    }
  }
  return copy;
}
