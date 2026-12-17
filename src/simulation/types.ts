import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";
import type {
  EngagementIntelInput,
  EngagementIntelligenceOutcome,
  ReportDraft,
} from "../intelligence/types.js";

export type Theater = "fulda" | "northag";
export type AirSuperiority = "red" | "blue" | "contested";
export type MissionType = "cap" | "close-support" | "independent-strike";
export type TrialPhase = "3A" | "3B" | "3C";
export type AnyTrialPhase = TrialPhase | "summary" | "recon";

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
  /** 决策生效前已在执行的既有任务可保留原时间。 */
  alreadyInProgress?: boolean;
  ongoing?: boolean;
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
  alreadyInProgress?: boolean;
  ongoing?: boolean;
  attackerLoss?: LossInput;
  defenderLoss?: LossInput;
  intelligence?: EngagementIntelInput;
}

export interface GroundInput {
  /** 只用于本轮末接敌候选，战区名不能替代走廊。 */
  closingCorridors?: Record<string, string>;
  movements: MovementInput[];
  engagements: EngagementInput[];
  /** 3B 结束时的自然/接敌观察，供后续行动或下一轮使用。 */
  observations?: ReportDraft[];
}

export interface StrikeInput {
  id: string;
  theater: Theater;
  side: Side;
  shareIds: string[];
  targetAirbaseId: string;
  startHour: number;
  endHour: number;
  alreadyInProgress?: boolean;
  ongoing?: boolean;
  damage: {
    status: "damaged" | "destroyed";
    repairHours: number;
  };
  /** 3C 战果报告，较晚可用，不用于已发布的先前阶段。 */
  reports?: ReportDraft[];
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
  openingAvailableSorties?: Record<Side, number>;
  reconConsumedSorties?: Record<Side, number>;
  reconShareIds?: string[];
}

export interface GroundPhaseOutcome {
  contactCandidates?: import('./ground-contacts.js').ContactCandidate[];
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
    intelligence?: EngagementIntelligenceOutcome;
  }>;
  consumedShareIds: string[];
  losses: Array<{
    unitId: string;
    personnel: number;
    equipment: Record<string, number>;
  }>;
  reportsApplied?: string[];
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
  reportsApplied?: string[];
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
  type: "air" | "movement" | "engagement" | "facility" | "intelligence";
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
  /** 绑定的侦察发布摘要；旧流程无前置侦察时缺省。 */
  reconDigest?: string;
  phases: [PhaseResult<"3A">, PhaseResult<"3B">, PhaseResult<"3C">];
  candidateState: CampaignState;
  events: TrialEvent[];
}
