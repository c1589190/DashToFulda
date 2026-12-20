import { attachIntelligence } from './intelligence.js';
import { assembleTheater } from './theater.js';
import { attachSouthernFront, addSouthernAllies, addSouthernFollowOn, reassignSouthernAirCommand, type SouthernRoster } from './south.js';
import { applyMobilization1980 } from './mob1980.js';
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CampaignState } from "../model/campaign.js";
import type { FormationDocument } from "../formations/tree.js";
import type { Logger } from "../logging/logger.js";
import type { SeatId } from "../model/types.js";
import {
  confirmCandidate,
  prepareCandidate,
  type Actor,
  type OrderCandidate,
  type OrderConfirmation,
  type OrderKind,
  type TransferInstruction,
} from "../orders/index.js";
import type { RefereeInput } from "../simulation/types.js";
import type {
  ReconConfirmation,
  ReconRefereeInput,
  ReconRequestCandidate,
  ReconRequestInput,
  ReconRules,
  ReconSupportApproval,
} from "../reconnaissance/types.js";
import {
  confirmReconCandidate,
  prepareReconCandidate,
} from "../reconnaissance/index.js";
import { attachMobilizationFile } from "../mobilization/plan.js";
import { attachReforgerPlan } from "../reforger/plan.js";

export interface ScenarioMeta {
  schemaVersion: number;
  version?: string;
  campaignId: string;
  name: string;
  synthetic: boolean;
  notice: string;
  hoursPerRound: number;
  seats: SeatId[];
  terrainSample: string;
  reconRules?: ReconRules;
  files: {
    mobilizationProfile?: string;
    southReserveMobilization?: string;
    south?: Record<'red'|'blue', string>;
    southAllies?: SouthernRoster[];
    southFollowOn?: Array<{file:string; side:'red'|'blue'; country:string}>;
    combatRadii?: string;
    airbases?: string;
    orbat?: string;
    intelligence?: string;
    mobilization?: string;
    reforger?: string;
    formations: string;
    openingState: string;
    rounds: string[];
  };
  mobilization?: string;
}

export interface ScenarioOrderSubmission {
  id: string;
  campaignId: string;
  seat: SeatId;
  kind: OrderKind;
  airOrders?: import("../orders/types.js").AirOrder[];
  publicIntent?: import("../orders/types.js").PublicIntent;
  units: string[];
  text?: string;
  expiresAtHour?: number;
  transfer?: TransferInstruction;
  version?: number;
  actions?: import("../orders/types.js").OrderAction[];
  decisionHour?: number;
  confirmationHour?: number;
  earliestEffectiveHour?: number;
  citedReports?: import("../orders/types.js").ReportCitation[];
  preparedBy: Actor;
  confirmedBy: Actor;
}

export interface ScenarioReconSubmission extends Omit<ReconRequestInput, "preparedBy" | "turn" | "campaignId"> {
  id: string;
  preparedBy: Actor;
  confirmedBy: Actor;
}

export interface ScenarioReconRound {
  orderSubmissions: ScenarioReconSubmission[];
  referee: ReconRefereeInput;
  supportApprovals?: ReconSupportApproval[];
  rules?: ReconRules;
}

export interface ScenarioRound {
  turn: number;
  orderSubmissions: ScenarioOrderSubmission[];
  referee: RefereeInput;
  recon?: ScenarioReconRound;
  rulesVersion?: string;
  rulesDigest?: string;
  rules?: RefereeInput["rules"];
  r1?: RefereeInput["r1"];
}

export interface LoadedScenario {
  meta: ScenarioMeta;
  formations: FormationDocument;
  openingState: CampaignState;
  rounds: ScenarioRound[];
  scenarioDir: string;
  terrainMetadataPath: string;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function loadScenario(assetsDir = resolve(process.cwd(), "assets")): LoadedScenario {
  const scenarioDir = resolve(assetsDir, "scenario");
  const meta = readJson<ScenarioMeta>(resolve(scenarioDir, "scenario.json"));
  const formations = readJson<FormationDocument>(resolve(scenarioDir, meta.files.formations));
  const rawState = readJson<Omit<CampaignState, "formations">>(resolve(scenarioDir, meta.files.openingState));
  if (rawState.campaignId !== meta.campaignId) {
    throw new Error("Scenario opening state campaignId mismatch");
  }
  if (meta.files.airbases) {
    rawState.airbases = readJson<CampaignState['airbases']>(resolve(scenarioDir, meta.files.airbases));
  }
  const base: CampaignState = {
    ...rawState, formations,
    ...(meta.version ? { scenarioVersion: meta.version } : {}),
  };
  const openingState = meta.files.orbat ? assembleTheater(base, resolve(scenarioDir, meta.files.orbat)) : base;
  if (meta.files.south) attachSouthernFront(openingState, scenarioDir, meta.files.south);
  if (meta.files.southAllies) addSouthernAllies(openingState, scenarioDir, meta.files.southAllies);
  if (meta.files.south || meta.files.southAllies || meta.files.southFollowOn) {
    reassignSouthernAirCommand(openingState);
  }
  if (meta.files.southFollowOn) addSouthernFollowOn(openingState, scenarioDir, meta.files.southFollowOn);
  const mobilizationFile = meta.files.mobilization ?? meta.mobilization;
  if (mobilizationFile) {
    const rawMobilization = readJson<Record<string, unknown>>(resolve(scenarioDir, mobilizationFile));
    if (meta.files.southReserveMobilization) {
      const added = readJson<{ plans: unknown[] }>(resolve(scenarioDir, meta.files.southReserveMobilization));
      rawMobilization.plans = [...(rawMobilization.plans as unknown[]), ...added.plans];
    }
    attachMobilizationFile(openingState, rawMobilization);
  }
  if (meta.files.mobilizationProfile) {
    applyMobilization1980(openingState, resolve(scenarioDir, meta.files.mobilizationProfile));
  }
  if (meta.files.reforger) {
    attachReforgerPlan(openingState, readJson(resolve(scenarioDir, meta.files.reforger)));
  }
  const rounds = meta.files.rounds.map((file) => readJson<ScenarioRound>(resolve(scenarioDir, file)));
  if (meta.reconRules) {
    for (const round of rounds) {
      if (round.recon) {
        round.recon.rules = round.recon.rules ?? structuredClone(meta.reconRules);
        round.recon.referee.rules = round.recon.referee.rules ?? structuredClone(meta.reconRules);
      }
    }
  }
  const scenario: LoadedScenario = {
    meta,
    formations: structuredClone(openingState.formations),
    openingState,
    rounds,
    scenarioDir,
    terrainMetadataPath: resolve(assetsDir, '..', meta.terrainSample),
    ...(meta.reconRules ? { reconRules: structuredClone(meta.reconRules) } : {}),
  };
  return meta.files.intelligence ? attachIntelligence(scenario, meta.files.intelligence) : scenario;
}

export function materializeScenarioOrders(
  round: ScenarioRound,
  logger?: Logger,
): { candidates: OrderCandidate[]; confirmations: OrderConfirmation[] } {
  const candidates: OrderCandidate[] = [];
  const confirmations: OrderConfirmation[] = [];
  for (const submission of round.orderSubmissions) {
    const candidate = prepareCandidate(
      {
        id: submission.id,
        campaignId: submission.campaignId,
        turn: round.turn,
        seat: submission.seat,
        kind: submission.kind,
        ...(submission.publicIntent ? { publicIntent: submission.publicIntent } : {}),
        units: [...submission.units],
        ...(submission.airOrders !== undefined ? { airOrders: structuredClone(submission.airOrders) } : {}),
        ...(submission.text !== undefined ? { text: submission.text } : {}),
        ...(submission.expiresAtHour !== undefined ? { expiresAtHour: submission.expiresAtHour } : {}),
        ...(submission.transfer ? { transfer: { ...submission.transfer } } : {}),
        ...(submission.version !== undefined ? { version: submission.version } : {}),
        ...(submission.actions ? { actions: structuredClone(submission.actions) } : {}),
        ...(submission.decisionHour !== undefined ? { decisionHour: submission.decisionHour } : {}),
        ...(submission.confirmationHour !== undefined ? { confirmationHour: submission.confirmationHour } : {}),
        ...(submission.earliestEffectiveHour !== undefined
          ? { earliestEffectiveHour: submission.earliestEffectiveHour }
          : {}),
        ...(submission.citedReports ? { citedReports: structuredClone(submission.citedReports) } : {}),
      },
      submission.preparedBy,
      logger,
    );
    candidates.push(candidate);
    const confirmed = confirmCandidate(
      candidate,
      {
        candidateId: candidate.id,
        confirmedBy: submission.confirmedBy,
        decision: "confirm",
      },
      logger,
    );
    confirmations.push(confirmed.confirmation);
  }
  return { candidates, confirmations };
}

export function materializeScenarioReconOrders(
  round: ScenarioRound,
  state: CampaignState,
  logger?: Logger,
  rulesOverride?: ReconRules,
): { candidates: ReconRequestCandidate[]; confirmations: ReconConfirmation[] } {
  if (!round.recon) return { candidates: [], confirmations: [] };
  const rules = rulesOverride ?? round.recon.rules ?? round.recon.referee.rules;
  const candidates: ReconRequestCandidate[] = [];
  const confirmations: ReconConfirmation[] = [];
  for (const submission of round.recon.orderSubmissions) {
    const candidate = prepareReconCandidate(
      state,
      {
        id: submission.id,
        campaignId: state.campaignId,
        turn: round.turn,
        seat: submission.seat,
        ...(submission.kind ? { kind: submission.kind } : {}),
        ...(submission.purpose ? { purpose: submission.purpose } : {}),
        ...(submission.area ? { area: submission.area } : {}),
        ...(submission.locationText ? { locationText: submission.locationText } : {}),
        ...(submission.method ? { method: submission.method } : {}),
        ...(submission.force ? { force: submission.force } : {}),
        ...(submission.priority !== undefined ? { priority: submission.priority } : {}),
        ...(submission.constraints ? { constraints: submission.constraints } : {}),
        ...(submission.feedbackScope ? { feedbackScope: submission.feedbackScope } : {}),
        ...(submission.version !== undefined ? { version: submission.version } : {}),
      },
      submission.preparedBy,
      rules,
      logger,
    );
    candidates.push(candidate);
    const confirmed = confirmReconCandidate(
      candidate,
      {
        candidateId: candidate.id,
        confirmedBy: submission.confirmedBy,
        decision: "confirm",
      },
      logger,
    );
    confirmations.push(confirmed.confirmation);
  }
  return { candidates, confirmations };
}
