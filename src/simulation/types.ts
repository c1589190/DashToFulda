import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";

export type Theater = "fulda" | "northag";
export type AirSuperiority = "red" | "blue" | "contested";
export type MissionType = "cap" | "close-support" | "independent-strike";
export type TrialPhase = "3A" | "3B" | "3C";
export type AnyTrialPhase = TrialPhase | "summary";

export interface TimeWindow {
  startHour: number;
  endHour: number;
}

export interface AirShare {
  shareId: string;
  side: Side;
  theater: Theater;
  mission: MissionType;
  sorties: number;
  baseId: string;
}

export interface AirInput {
  adjudication: {
    superiority: Record<Theater, AirSuperiority>;
    availableSorties: Record<Side, number>;
  };
  shares: AirShare[];
}

export interface MovementInput {
  unitId: string;
  to: GeoPoint;
  startHour: number;
  endHour: number;
}

export interface LossInput {
  personnel?: number;
  equipment?: Record<string, number>;
}

export interface BattleForce {
  personnel: number;
  equipment: Record<string, number>;
}
export interface EngagementInput {
  site?: GeoPoint & { name: string };
  id: string;
  theater: Theater;
  attackerUnit: string;
  defenderUnit: string;
  shareIds?: string[];
  startHour: number;
  endHour: number;
  attackerLoss?: LossInput;
  defenderLoss?: LossInput;
}

export interface GroundInput {
  movements: MovementInput[];
  engagements: EngagementInput[];
}

export interface StrikeInput {
  id: string;
  theater: Theater;
  side: Side;
  shareIds: string[];
  targetAirbaseId: string;
  startHour: number;
  endHour: number;
  damage: {
    status: "damaged" | "destroyed";
    repairHours: number;
  };
}

export interface RefereeInput {
  turn: number;
  targetTurn: number;
  synthetic: boolean;
  air: AirInput;
  ground: GroundInput;
  strikes: StrikeInput[];
  /** 裁判私有说明，禁止进入日志与只读投影。 */
  privateGuidance?: string;
}

export interface FrozenAirShare extends AirShare {
  coefficient: number;
  effectiveSorties: number;
  consumed: boolean;
  consumedPhase: TrialPhase | null;
}

export interface AirPhaseOutcome {
  window: TimeWindow;
  superiority: Record<Theater, AirSuperiority>;
  openingCoefficients: Record<string, number>;
  availableSorties: Record<Side, number>;
  allocatedEffectiveSorties: Record<Side, number>;
  balance: Record<Side, number>;
  shares: FrozenAirShare[];
}

export interface GroundPhaseOutcome {
  window: TimeWindow;
  movements: Array<{
    unitId: string;
    from: GeoPoint;
    to: GeoPoint;
    startHour: number;
    endHour: number;
  }>;
  engagements: Array<{
    site?: EngagementInput["site"];
    combatants?: Array<{ unitId: string; side: Side; before: BattleForce; loss: BattleForce }>;
    id: string;
    theater: Theater;
    attackerUnit: string;
    defenderUnit: string;
    shareIds: string[];
    startHour: number;
    endHour: number;
  }>;
  consumedShareIds: string[];
  losses: Array<{
    unitId: string;
    personnel: number;
    equipment: Record<string, number>;
  }>;
}

export interface FacilityDamage {
  airbaseId: string;
  status: "damaged" | "destroyed";
  repairHours: number;
  strikeId: string;
}

export interface StrikePhaseOutcome {
  window: TimeWindow;
  strikes: Array<{
    id: string;
    theater: Theater;
    side: Side;
    targetAirbaseId: string;
    shareIds: string[];
    startHour: number;
    endHour: number;
    effectiveSorties: number;
  }>;
  consumedShareIds: string[];
  facilityDamages: FacilityDamage[];
}

export interface PhaseOutcomeByPhase {
  "3A": AirPhaseOutcome;
  "3B": GroundPhaseOutcome;
  "3C": StrikePhaseOutcome;
}

export interface PhaseResult<P extends TrialPhase = TrialPhase> {
  phase: P;
  window: TimeWindow;
  durationMs: number;
  outcome: PhaseOutcomeByPhase[P];
}

export interface TrialEvent {
  type: "air" | "movement" | "engagement" | "facility";
  phase: TrialPhase;
  startHour: number;
  endHour: number;
  summary: Record<string, string | number | boolean>;
}

export interface TrialResult {
  trialId: string;
  campaignId: string;
  openingHour: number;
  closingHour: number;
  window: TimeWindow;
  openingDigest: string;
  ordersDigest: string;
  refereeDigest: string;
  phases: [PhaseResult<"3A">, PhaseResult<"3B">, PhaseResult<"3C">];
  candidateState: CampaignState;
  events: TrialEvent[];
}
