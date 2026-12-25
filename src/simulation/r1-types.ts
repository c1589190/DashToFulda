import type { GeoPoint, SeatId, Side } from "../model/types.js";
import type { OrderAction, ReportCitation } from "../orders/types.js";
import type { AirSuperiority, MissionType, Theater, TimeWindow, TrialPhase } from "./types.js";
import type { IntelligenceReport } from "../intelligence/types.js";

export type AirSuperiorityTier =
  | "absolute"
  | "advantage"
  | "contested"
  | "disadvantage"
  | "lost";

export type MoraleLevel =
  | "collapse"
  | "very-low"
  | "low"
  | "medium"
  | "high"
  | "very-high";

export type R1Phase = TrialPhase | "recon" | "summary" | "natural";

export interface R1Rules {
  version?: string;
  roundMinutes?: number;
  reconDeadlineMinutes?: number;
  decisionEffectiveMinutes?: number;
  rounding?: "half-even";
  weather?: "good" | "bad";
  initialSuperiority?: Partial<Record<Theater, AirSuperiorityTier>>;
  initialSupportCoefficients?: Partial<Record<Side, Partial<Record<Theater, number>>>>;
  air?: {
    baseRate?: Partial<Record<Side, number>>;
    weatherBadMultiplier?: number;
    idleSupportFactor?: number;
    closeSupportStepSorties?: number;
    closeSupportStepBonus?: number;
    closeSupportCap?: number;
    lowAltitudeLossMultiplier?: number;
    repairLightHours?: number;
    repairHeavyHours?: number;
    mainBaseFloor?: number;
    superiorityTiers?: Record<string, { min?: number; coefficient?: number }>;
    [key: string]: unknown;
  };
  ground?: {
    contactKm?: number;
    slopeHalfThresholdPercent?: number;
    segmentRounding?: string;
    speedRangeKmPerHour?: Record<Side, Record<string, [number, number]>>;
    riverWorkMinutes?: Record<string, number>;
    forcedCrossingMinutes?: Record<string, number>;
    modifiers?: Record<string, number>;
    deploymentHours?: Record<Side, Record<string, [number, number]>>;
    terrainDefense?: Record<string, number>;
    lossRates?: Record<string, unknown>;
    equipmentWeights?: Record<string, number>;
    [key: string]: unknown;
  };
  supply?: {
    soviet?: { ammoPerDay?: number; fuelPerDay?: number; radiusKm?: [number, number] | number };
    us?: { ammoPerDay?: number; fuelPerDay?: number; radiusKm?: number };
    superiorityRadiusFactor?: number;
    superioritySpeedFactor?: number;
    cutoffHours?: Partial<Record<Side, [number, number]>>;
    cutoffPenalties?: Partial<Record<Side, [number, number]>>;
    [key: string]: unknown;
  };
  morale?: {
    levels?: MoraleLevel[];
    thresholdCaps?: Array<{ strictAbove: number; cap: MoraleLevel }>;
    modifiers?: Partial<Record<MoraleLevel, number>>;
    [key: string]: unknown;
  };
  objectives?: { mode?: "scenario" | "none"; [key: string]: unknown };
  scenarioExceptions?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface R1RulingInput {
  rulingId: string;
  actionId?: string;
  eventId?: string;
  naturalTrigger?: string;
  phase?: R1Phase;
  ruleClause?: string;
  clause?: string;
  adoptedValue?: unknown;
  value?: unknown;
  unit?: string;
  basis?: string;
  version?: number;
  overrides?: Record<string, unknown>;
  sets?: Record<string, unknown>;
  field?: string;
  target?: string;
  eventIds?: string[];
  note?: string;
  revisedReason?: string;
}

export interface R1RulingRecord {
  rulingId: string;
  actionId?: string;
  eventId?: string;
  naturalTrigger?: string;
  phase: R1Phase;
  ruleClause: string;
  adoptedValue?: unknown;
  unit?: string;
  basis: string;
  version: number;
  note?: string;
  revisedReason?: string;
}

export interface R1DecisionRecord {
  seat: SeatId;
  side: Side;
  candidateId: string;
  version: number;
  orderDigest: string;
  confirmedBy: { id: string; role: "dm"; seat: SeatId };
  decisionHour: number;
  confirmationHour: number;
  earliestEffectiveHour: number;
  citedReports: Array<ReportCitation & { resolvedReportVersionId?: string }>;
  actions: OrderAction[];
  kind: string;
  units: string[];
  transfer?: { nodeId: string; toSeat: SeatId; effectiveHour?: number };
  publicIntent?: string;
  text?: string;
}

export interface R1DiceRecord {
  key: string;
  campaignId: string;
  openingHour: number;
  openingDigest: string;
  eventId: string;
  purpose: string;
  dice: [number, number];
  sum: number;
  modifier: number;
  source: "input" | "worksheet" | "deterministic";
  replaySource?: { nodeId: string; historyDigest: string; ordersDigest: string; diceKey: string };
  sequence?: number;
}

export type DicePairInput = [number, number] | { d1: number; d2: number } | { dice: [number, number] } | number[];

export interface R1EffectRecord {
  effectId: string;
  eventId: string;
  actionId?: string;
  phase: R1Phase;
  type: string;
  status: "reserved" | "executed" | "released" | "applied" | "cancelled";
  side?: Side;
  sourceAccount?: string;
  targetId?: string;
  unitId?: string;
  poolId?: string;
  detachmentFrom?: string;
  resourceType?: string;
  amount?: number;
  quantity?: number;
  unit?: string;
  windowStartHour?: number;
  windowEndHour?: number;
  refKey?: string;
  reportIds?: string[];
  payload?: Record<string, unknown>;
  rulingRefs?: string[];
}

export interface R1EffectInput {
  effectId: string;
  type: string;
  status?: R1EffectRecord["status"];
  side?: Side;
  sourceAccount?: string;
  targetId?: string;
  unitId?: string;
  poolId?: string;
  detachmentFrom?: string;
  resourceType?: string;
  amount?: number;
  quantity?: number;
  unit?: string;
  windowStartHour?: number;
  windowEndHour?: number;
  refKey?: string;
  reportIds?: string[];
  payload?: Record<string, unknown>;
  rulingRefs?: string[];
  location?: GeoPoint;
  expectedLocation?: GeoPoint;
  assumedAvailable?: number;
  personnel?: number;
  equipment?: Record<string, number>;
  rulingId?: string;
  dice?: DicePairInput;
  purpose?: string;
}

export interface R1EventInput {
  eventId?: string;
  id?: string;
  parentEventId?: string;
  actionId?: string;
  phase?: R1Phase;
  type?: string;
  startHour?: number;
  endHour?: number;
  effectiveHour?: number;
  location?: GeoPoint | string;
  sides?: Side[];
  participants?: Array<{ side?: Side; unitIds?: string[]; shareIds?: string[] }>;
  dependencies?: string[];
  resourceRefs?: string[];
  rulingRefs?: string[];
  effects?: R1EffectInput[];
  reportIds?: string[];
  payload?: Record<string, unknown>;
  dice?: DicePairInput;
  dicePurpose?: string;
  ongoing?: boolean;
  alreadyInProgress?: boolean;
  taskId?: string;
  resumeTaskId?: string;
  authorizationVersion?: number;
  status?: string;
  [key: string]: unknown;
}

export interface R1EventRecord {
  eventId: string;
  parentEventId?: string;
  actionId?: string;
  phase: R1Phase;
  type: string;
  startHour: number;
  endHour: number;
  effectiveHour: number;
  location?: GeoPoint | string;
  sides?: Side[];
  participants?: Array<{ side?: Side; unitIds?: string[]; shareIds?: string[] }>;
  dependencies: string[];
  resourceRefs: string[];
  rulingRefs: string[];
  effects: R1EffectRecord[];
  reportIds: string[];
  status?: string;
  taskId?: string;
  resumeTaskId?: string;
  authorizationVersion?: number;
  ongoing?: boolean;
  alreadyInProgress?: boolean;
  dice?: R1DiceRecord;
  payload?: Record<string, unknown>;
}

export interface R1OrderReceipt {
  actionId: string;
  candidateId: string;
  seat?: SeatId;
  side?: Side;
  sourceActionType?: string;
  status: "executed" | "partial" | "not-executed" | "in-progress";
  actualUnits?: string[];
  actualSorties?: Record<string, number>;
  eventIds: string[];
  reason?: string;
  followUpTaskId?: string;
  effectIds?: string[];
}

export interface R1AirCardInput {
  cardId?: string;
  id?: string;
  side?: Side;
  baseId: string;
  theater?: Theater;
  maxSorties?: number;
  sortieBase?: number;
  N?: number;
  strengthPercent?: number;
  strength?: number;
  baseRate?: number;
  R?: number;
  weatherMultiplier?: number;
  weather?: "good" | "bad";
  W?: number;
  name?: string;
  [key: string]: unknown;
}

export interface R1AirCardState {
  cardId: string;
  side?: Side;
  baseId: string;
  maxSorties: number;
  strengthPercent: number;
  baseRate: number;
  weatherMultiplier: number;
  [key: string]: unknown;
}

export interface R1AirAllocationRecord {
  allocationId: string;
  executedSorties?: number;
  releasedSorties?: number;
  shareId: string;
  cardId?: string;
  side: Side;
  theater: Theater;
  mission: MissionType;
  baseSorties: number;
  effectiveSorties: number;
  coefficient: number;
  window?: TimeWindow;
  status: "reserved" | "executed" | "released" | "cancelled";
  consumedPhase?: TrialPhase | null;
  source?: string;
  bucketId?: string;
}

export interface R1AirSituation {
  version: 1;
  updatedAtHour: number;
  theaters: import('./types.js').TheaterMap<
    {
      redTier: AirSuperiorityTier;
      blueTier: AirSuperiorityTier;
      coefficients: Record<Side, number>;
      supportCoefficient: Record<Side, number>;
      idleRounds: number;
      noCap?: boolean;
    }
  >;
  legacySuperiority?: import('./types.js').TheaterMap<AirSuperiority>;
}

export interface R1AirCardComputed {
  cardId: string;
  side: Side;
  baseId: string;
  maxSorties: number;
  strengthPercent: number;
  baseRate: number;
  weatherMultiplier: number;
  openingCoefficient: number;
  capacity: number;
  reconConsumed: number;
  remainingCapacity: number;
  capReserved: number;
  taskBaseAllocated: number;
  unallocatedBase: number;
  unallocatedEffective: number;
  capacityLoss?: number;
  capByTheater?: Partial<Record<Theater, number>>;
}

export interface R1AirCardSituation {
  cards: R1AirCardState[];
  situation?: R1AirSituation;
}

export interface R1CapCommitmentInput {
  cardId: string;
  side?: Side;
  theater: Theater;
  sorties: number;
  commitmentId?: string;
  shareId?: string;
  startHour?: number;
  endHour?: number;
}

export interface R1AirDefenseInput {
  interceptionId: string;
  side: Side;
  targetEventId?: string;
  targetActionId?: string;
  targetAirbaseId?: string;
  altitude?: "low" | "medium-high";
  startHour?: number;
  endHour?: number;
  effectiveHour?: number;
  losses?: {
    aircraft?: number;
    parkedAircraft?: number;
    facility?: { airbaseId: string; status: "damaged" | "destroyed" | "none"; repairHours?: number; severity?: "light" | "heavy" };
  };
  basis?: string;
  rulingId?: string;
  cardId?: string;
  cancelledTask?: boolean;
}

export interface R1MovementStepInput {
  from?: GeoPoint;
  to?: GeoPoint;
  km?: number;
  terrain?: string;
  slopePercent?: number;
  roadClass?: string;
  river?: {
    id?: string;
    bridgeId?: string;
    class?: "major" | "wideMajor" | "medium" | "narrowMedium" | "small";
    roadBridge?: boolean;
    forcedCrossing?: boolean;
    forceType?: "mechanized" | "motorized" | "infantry";
    unitExempt?: boolean;
    crossingMinutes?: number;
  };
  baseSpeedKmPerHour?: number;
  speedKmPerHour?: number;
  modifiers?: Record<string, number | boolean | string>;
  gmEstimateMinutes?: number;
  basis?: string;
  waitMinutes?: number;
}

export interface R1DeploymentInput {
  durationHours?: number;
  hours?: number;
  echelon?: string;
  tier?: "regiment" | "divisionFirst" | "divisionSecond" | "corps";
  terrain?: string;
  congestion?: boolean;
  readyByHour?: number;
  investedFraction?: number;
  basis?: string;
}

export interface R1MovementExtension {
  actionId?: string;
  taskId?: string;
  route?: GeoPoint[];
  points?: GeoPoint[];
  corridor?: string;
  steps?: R1MovementStepInput[];
  baseSpeedKmPerHour?: number;
  terrain?: string;
  slopePercent?: number;
  modifiers?: Record<string, number | boolean | string>;
  startDelayMinutes?: number;
  waitMinutes?: number;
  deploy?: R1DeploymentInput;
  deployment?: R1DeploymentInput;
  river?: R1MovementStepInput["river"];
  bridge?: R1MovementStepInput["river"];
  gmEstimateMinutes?: number;
  basis?: string;
  assumedStartLocation?: GeoPoint;
  assumedAvailable?: number;
  [key: string]: unknown;
}

export interface R1ExposureInput {
  personnel?: number;
  equipment?: Record<string, number>;
  units?: string[];
  assumedAvailable?: number;
  assumedPool?: string;
}

export interface R1LossParameters {
  baseRate?: number;
  baseLossRate?: number;
  modifiers?: number[] | Record<string, number>;
  modifierList?: number[];
  dice?: DicePairInput;
  diceModifier?: number;
  terrain?: string;
  exposure?: R1ExposureInput;
  exposedPersonnel?: number;
  exposedEquipment?: Record<string, number>;
  assumedAvailable?: number;
  basis?: string;
  segmentId?: string;
  startHour?: number;
  endHour?: number;
}

export interface R1EngagementSegmentInput {
  intensity?: import('./r1-intensity.js').IntensityInput;
  segmentId?: string;
  startHour: number;
  endHour: number;
  attackerExposure?: R1ExposureInput;
  defenderExposure?: R1ExposureInput;
  attackerLossRate?: number;
  defenderLossRate?: number;
  baseLossRate?: number;
  attackerModifiers?: number[] | Record<string, number>;
  defenderModifiers?: number[] | Record<string, number>;
  dice?: DicePairInput;
  basis?: string;
}

export interface R1EngagementExtension {
  intensity?: import('./r1-intensity.js').IntensityInput;
  actionId?: string;
  taskId?: string;
  terrain?: string;
  terrainType?: string;
  siteName?: string;
  location?: GeoPoint;
  attackerForce?: R1ExposureInput;
  defenderForce?: R1ExposureInput;
  attackerExposure?: R1ExposureInput;
  defenderExposure?: R1ExposureInput;
  attackerLossRate?: number;
  defenderLossRate?: number;
  baseLossRate?: number;
  attackerModifiers?: number[] | Record<string, number>;
  defenderModifiers?: number[] | Record<string, number>;
  attackerPower?: number;
  defenderPower?: number;
  attackerMultipliers?: Record<string, number>;
  defenderMultipliers?: Record<string, number>;
  attackerPowerMultipliers?: Record<string, number>;
  defenderPowerMultipliers?: Record<string, number>;
  supportShareIds?: string[];
  outcome?: string;
  result?: string;
  control?: "attacker" | "defender" | "contested" | "held" | "withdrawn" | string;
  locationsHeld?: boolean;
  dice?: DicePairInput;
  segments?: R1EngagementSegmentInput[];
  reports?: Array<Record<string, unknown>>;
  noLoss?: boolean;
  basis?: string;
  assumedAvailable?: number;
  attackerDice?: DicePairInput;
  defenderDice?: DicePairInput;
  [key: string]: unknown;
}

export interface R1StrikeExtension {
  actionId?: string;
  taskId?: string;
  flownSorties?: number;
  actualSorties?: number;
  effectiveHour?: number;
  interceptionRefs?: string[];
  interceptionIds?: string[];
  status?: "completed" | "cancelled" | "canceled" | "aborted" | "in-transit" | "in-progress" | "in_flight";
  outcome?: "hit" | "missed" | "cancelled" | "aborted" | "no-damage" | "damage" | "observation";
  altitude?: "low" | "medium-high";
  targetKind?: "airbase" | "other" | "unit" | "pool" | "depot";
  targetId?: string;
  targetDepotId?: string;
  depotDamageRateBps?: number;
  rulingVersion?: number | string;
  target?: { kind: string; id?: string; airbaseId?: string; depotId?: string; description?: string; location?: GeoPoint };
  damage?: {
    status: "damaged" | "destroyed" | "none";
    repairHours?: number;
    severity?: "light" | "heavy";
    damageRateBps?: number;
    rateBps?: number;
  };
  severity?: "light" | "heavy";
  airLosses?: number;
  parkedLosses?: number;
  losses?: Array<Record<string, unknown>>;
  effects?: R1EffectInput[];
  cancelledBeforeStart?: boolean;
  basis?: string;
  [key: string]: unknown;
}

export interface R1WorksheetInput {
  mobilization?: {
    activations?: unknown[];
    rulings?: unknown[];
    adjudications?: unknown[];
    interference?: unknown[];
    [key: string]: unknown;
  };
  mobilizationActivations?: unknown[];
  mobilizationRulings?: unknown[];
  mobilizationAdjudications?: unknown[];
  rulings?: R1RulingInput[];
  events?: R1EventInput[];
  decisions?: Array<Record<string, unknown>>;
  moraleChanges?: Record<string, number> | Array<{ unitId: string; delta: number; basis?: string }>;
  supply?: Record<string, unknown>;
  reinforcements?: Array<Record<string, unknown>>;
  objectives?: Array<Record<string, unknown>>;
  objectiveOutcomes?: Array<Record<string, unknown>>;
  reports?: Array<Record<string, unknown>>;
  news?: string[];
  notes?: string;
  privateGuidance?: string;
  [key: string]: unknown;
}

export interface R1UnitState {
  baselinePersonnel?: number;
  baselineEquipment?: Record<string, number>;
  baselineLossesPersonnel?: number;
  baselineLossesEquipment?: Record<string, number>;
  weightedLossRate?: number;
  initialCombatPower?: number;
  baseCombatPower?: number;
  currentCombatPower?: number;
  equipmentWeights?: Record<string, number>;
  morale?: MoraleLevel;
  supplyCutoffHours?: number;
  nextSupplyCheckHour?: number;
  temporaryModifiers?: Record<string, number>;
  supply?: {
    [key: string]: unknown;
    ammoDaysRemaining?: number;
    fuelDaysRemaining?: number;
    cutOffHours?: number;
    lastCheckedHour?: number;
    nodeId?: string;
    roadKmToNode?: number;
    radiusAllowedKm?: number;
    basis?: string;
  };
  [key: string]: unknown;
}

export interface R1BridgeState {
  bridgeId: string;
  completedMinutes: number;
  requiredMinutes: number;
  lastWorkedHour?: number;
  builtBy?: string[];
  completedAtHour?: number;
  activeWorkUntilHour?: number;
  activeWorkBy?: string;
}

export interface R1OngoingTask {
  taskId: string;
  kind: string;
  side?: Side;
  seat?: SeatId;
  actionId?: string;
  authorizationVersion?: number;
  orderDigest?: string;
  sourceUnitIds?: string[];
  detachedFrom?: Record<string, string>;
  unitId?: string;
  unitIds?: string[];
  settledThroughHour: number;
  actualPosition?: GeoPoint;
  remainingSeconds?: number;
  remainingMinutes?: number;
  resources?: Record<string, number>;
  bridgeId?: string;
  route?: GeoPoint[];
  routeIndex?: number;
  endpoint?: GeoPoint;
  expiresAtHour?: number;
  payload?: Record<string, unknown>;
}

export interface R1ObjectiveState {
  objectiveId: string;
  description?: string;
  status?: string;
  ownerSide?: Side | null;
  hour?: number;
  criteria?: Record<string, unknown>;
  basis?: string;
}

export interface R1CampaignState {
  schemaVersion: 1;
  rulesVersion?: string;
  rulesDigest?: string;
  airSituation?: R1AirSituation;
  airCards?: R1AirCardSituation;
  units?: Record<string, R1UnitState>;
  bridges?: Record<string, R1BridgeState>;
  ongoingTasks?: R1OngoingTask[];
  objectives?: R1ObjectiveState[];
  supply?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface R1ContactEvent {
  eventId: string;
  red: string;
  blue: string;
  startHour: number;
  endHour: number;
  minDistanceKm: number;
  sameCorridor: boolean;
  conditions: { withinDistance: boolean; sameCorridor: boolean };
  grantsIdentification: false;
  identificationLevel: null;
}

export interface R1BattleReport {
  reportId: string;
  theater: Theater;
  side: Side;
  title: string;
  summary: string;
  facts: Array<Record<string, string | number | boolean>>;
  issuedAtHour: number;
  classifications: string[];
}

export interface R1SettlementSummary {
  hour: number;
  mobilization?: import("../mobilization/types.js").MobilizationRoundResult;
  reforger?: import("../reforger/types.js").ReforgerRoundResult;
  victories?: unknown;
  objectives: Array<Record<string, unknown>>;
  moraleChanges: Array<Record<string, unknown>>;
  supply: Array<Record<string, unknown>>;
  reinforcements?: Array<Record<string, unknown>>;
  facilityEvents: Array<Record<string, unknown>>;
  reports: R1BattleReport[];
  news: string[];
  auditLog: Array<Record<string, string | number | boolean>>;
  seatProjections?: Record<string, unknown>;
}

export interface R1TrialSummary {
  rulesVersion: string;
  mobilization?: import("../mobilization/types.js").MobilizationRoundResult;
  reforger?: import("../reforger/types.js").ReforgerRoundResult;
  rulesDigest: string;
  rulesContentDigest: string;
  decisions: R1DecisionRecord[];
  rulings: R1RulingRecord[];
  events: R1EventRecord[];
  effects: R1EffectRecord[];
  receipts: R1OrderReceipt[];
  dice: R1DiceRecord[];
  airSituation?: R1AirSituation;
  settlement?: R1SettlementSummary;
  auditLog: Array<Record<string, string | number | boolean>>;
  news: string[];
  reports: R1BattleReport[];
  seatProjections?: Record<string, unknown>;
  replay?: {
    order: string[];
    conflicts: string[];
    dependencies: Record<string, string[]>;
    stats: Record<string, number>;
  };
  airLedger?: unknown;
  ground?: unknown;
  strike?: unknown;
  exchanges?: unknown;
}
