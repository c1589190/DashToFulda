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

export interface ScenarioMeta {
  schemaVersion: number;
  campaignId: string;
  name: string;
  synthetic: boolean;
  notice: string;
  hoursPerRound: number;
  seats: SeatId[];
  terrainSample: string;
  files: {
    formations: string;
    openingState: string;
    rounds: string[];
  };
}

export interface ScenarioOrderSubmission {
  id: string;
  campaignId: string;
  seat: SeatId;
  kind: OrderKind;
  publicIntent?: import("../orders/types.js").PublicIntent;
  units: string[];
  text?: string;
  expiresAtHour?: number;
  transfer?: TransferInstruction;
  preparedBy: Actor;
  confirmedBy: Actor;
}

export interface ScenarioRound {
  turn: number;
  orderSubmissions: ScenarioOrderSubmission[];
  referee: RefereeInput;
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
  const openingState: CampaignState = {
    ...structuredClone(rawState),
    formations: structuredClone(formations),
  };
  const rounds = meta.files.rounds.map((file) => readJson<ScenarioRound>(resolve(scenarioDir, file)));
  return {
    meta,
    formations,
    openingState,
    rounds,
    scenarioDir,
    terrainMetadataPath: resolve(process.cwd(), meta.terrainSample),
  };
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
        ...(submission.text !== undefined ? { text: submission.text } : {}),
        ...(submission.expiresAtHour !== undefined ? { expiresAtHour: submission.expiresAtHour } : {}),
        ...(submission.transfer ? { transfer: { ...submission.transfer } } : {}),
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
