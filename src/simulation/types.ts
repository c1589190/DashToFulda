import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";
import type {
  EngagementIntelInput,
  EngagementIntelligenceOutcome,
  ReportDraft,
} from "../intelligence/types.js";

export type Theater = "fulda" | "northag" | "south";
export type TheaterMap<T> = Record<Exclude<Theater, 'south'>, T> & { south?: T };
export type AirSuperiority = "red" | "blue" | "contested";
export type MissionType = "cap" | "close-support" | "independent-strike";
export type TrialPhase = "3A" | "3B" | "3C";
export type AnyTrialPhase = TrialPhase | "summary" | "recon" | "natural";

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
  cardId?: string;
  allocationId?: string;
  effectiveSorties?: number;
  effective?: boolean;
  status?: "reserved" | "executed" | "released" | "cancelled";
  windowStartHour?: number;
  windowEndHour?: number;
  source?: string;
  reservationId?: string;
  commitmentId?: string;
}

export interface AirInput {
  adjudication?: {
    superiority: TheaterMap<AirSuperiority>;
    availableSorties: Record<Side, number>;
  };
  shares: AirShare[];
  cards?: import("./r1-types.js").R1AirCardInput[];
  capCommitments?: import("./r1-types.js").R1CapCommitmentInput[];
  interceptions?: import("./r1-types.js").R1AirDefenseInput[];
  initialSituation?: import("./r1-types.js").R1AirSituation;
  superiorityDice?: TheaterMap<import("./r1-types.js").DicePairInput> | import("./r1-types.js").DicePairInput;
  weather?: "good" | "bad";
  noFormalAirAction?: boolean;
}

export interface MovementInput extends Partial<import("./r1-types.js").R1MovementExtension> {
  unitId: string;
  to: GeoPoint;
  startHour: number;
  endHour: number;
  /** 决策生效前已在执行的既有任务可保留原时间。 */
  alreadyInProgress?: boolean;
  ongoing?: boolean;
  actionId?: string;
  taskId?: string;
}

export interface LossInput {
  personnel?: number;
  equipment?: Record<string, number>;
}

export interface BattleForce {
  personnel: number;
  equipment: Record<string, number>;
}
export interface EngagementInput extends Partial<import("./r1-types.js").R1EngagementExtension> {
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

export interface StrikeInput extends Partial<import("./r1-types.js").R1StrikeExtension> {
  id: string;
  theater: Theater;
  side: Side;
  shareIds: string[];
  targetAirbaseId?: string;
  startHour: number;
  endHour: number;
  alreadyInProgress?: boolean;
  ongoing?: boolean;
  damage?: {
    status: "damaged" | "destroyed" | "none";
    repairHours?: number;
    severity?: "light" | "heavy";
    damageRateBps?: number;
    rateBps?: number;
  };
  /** 3C 战果报告，较晚可用，不用于已发布的先前阶段。 */
  reports?: ReportDraft[];
}

export interface RefereeInput {
  adjudicationSource?: import("../model/combat-rules.js").AdjudicationSource;
  turn: number;
  targetTurn: number;
  synthetic: boolean;
  air: AirInput;
  ground: GroundInput;
  strikes: StrikeInput[];
  /** 裁判私有说明，禁止进入日志与只读投影。 */
  privateGuidance?: string;
  rulesVersion?: string;
  rulesDigest?: string;
  rules?: import("./r1-types.js").R1Rules;
  r1?: import("./r1-types.js").R1WorksheetInput;
  mobilizationRulings?: unknown[];
  mobilizationActivations?: unknown[];
  rulings?: import("./r1-types.js").R1RulingInput[];
  events?: import("./r1-types.js").R1EventInput[];
  dice?: Record<string, import("./r1-types.js").DicePairInput>;
  /** 分支主持选择；原轮证据由时间线服务读取，不能由客户端代填。 */
  r2Replay?: import("./r2-campaign-replay.js").R2ReplaySelection;
  r2Adjudications?: import("./r2-campaign-adjudication.js").R2AdjudicationInput;
  /** 仅分支重推使用：首次需骰事件的主持来源判定。 */
  replayDice?: { newEvents: Array<{ eventId: string; purpose: string; basis: string;
    separation?: { basisRef: string; atSecond: number } }> };
}

export interface FrozenAirShare extends AirShare {
  coefficient: number;
  effectiveSorties: number;
  consumed: boolean;
  consumedPhase: TrialPhase | null;
  executedSorties?: number;
  releasedSorties?: number;
}

export interface AirPhaseOutcome {
  interceptions?: import("./r1-types.js").R1AirDefenseInput[];
  window: TimeWindow;
  superiority: TheaterMap<AirSuperiority>;
  openingCoefficients: Record<string, number>;
  availableSorties: Record<Side, number>;
  allocatedEffectiveSorties: Record<Side, number>;
  balance: Record<Side, number>;
  shares: FrozenAirShare[];
  openingAvailableSorties?: Record<Side, number>;
  reconConsumedSorties?: Record<Side, number>;
  reconShareIds?: string[];
  superiorityTiers?: Record<Side, TheaterMap<import("./r1-types.js").AirSuperiorityTier>>;
  supportCoefficients?: Record<Side, TheaterMap<number>>;
  airSituation?: import("./r1-types.js").R1AirSituation;
  cards?: import("./r1-types.js").R1AirCardComputed[];
  allocations?: import("./r1-types.js").R1AirAllocationRecord[];
  superiorityDice?: Partial<Record<Theater, import("./r1-types.js").R1DiceRecord>>;
  noFormalAirAction?: boolean;
  capacityLoss?: Record<Side, number>;
}

export interface GroundPhaseOutcome {
  contactCandidates?: import('./ground-contacts.js').ContactCandidate[];
  contactEvents?: import('./r1-types.js').R1ContactEvent[];
  window: TimeWindow;
  movements: Array<{
    unitId: string;
    from: GeoPoint;
    to: GeoPoint;
    startHour: number;
    endHour: number;
    arrivalHour?: number;
    status?: string;
    taskId?: string;
    bridgeId?: string;
    remainingMinutes?: number;
    remainingSeconds?: number;
    actualPosition?: GeoPoint;
    actualRoute?: GeoPoint[];
    progress?: Record<string, unknown>;
    construction?: Record<string, unknown>;
    deployment?: Record<string, unknown>;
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
    attackerPower?: number;
    defenderPower?: number;
    baseRatio?: number;
    ratio?: number;
    dice?: import("./r1-types.js").R1DiceRecord;
    support?: Array<{
      shareId: string;
      side: Side;
      effectiveSorties: number;
      bonus: number;
    }>;
    supportBonus?: Record<Side, number>;
    lossSegments?: Array<Record<string, unknown>>;
    outcome?: string;
    result?: string;
    control?: string;
    locationsHeld?: boolean;
    terrain?: string;
    power?: Record<string, unknown>;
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
  severity?: "light" | "heavy";
  eventId?: string;
  source?: string;
  basis?: string;
}

export interface StrikePhaseOutcome {
  window: TimeWindow;
  strikes: Array<{
    id: string;
    theater: Theater;
    side: Side;
    targetAirbaseId?: string;
    targetDepotId?: string;
    shareIds: string[];
    startHour: number;
    endHour: number;
    effectiveSorties: number;
    status?: string;
    outcome?: string;
    flownSorties?: number;
    releasedSorties?: number;
    targetKind?: string;
    target?: Record<string, unknown>;
    damage?: Record<string, unknown>;
    interceptionRefs?: string[];
    basis?: string;
    actionId?: string;
  }>;
  consumedShareIds: string[];
  releasedShareIds?: string[];
  facilityDamages: FacilityDamage[];
  reportsApplied?: string[];
  interceptions?: Array<Record<string, unknown>>;
  airLosses?: Array<Record<string, unknown>>;
  parkedLosses?: Array<Record<string, unknown>>;
  unitLosses?: Array<{
    strikeId: string;
    effectId: string;
    unitId: string;
    personnel?: number;
    equipment?: Record<string, number>;
  }>;
  depotDamages?: Array<{
    strikeId: string;
    eventId: string;
    depotId: string;
    damageRateBps: number;
    status: string;
    destroyed?: number;
  }>;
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
  combatAdjudication?: import("../model/combat-rules.js").CombatAdjudication;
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
  rulesVersion?: string;
  rulesDigest?: string;
  r1?: import("./r1-types.js").R1TrialSummary;
  r2?: import("./r2-ground-phase.js").R2TrialSummary;
}
