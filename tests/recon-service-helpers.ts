import { resolve } from "node:path";
import { loadScenario, type ScenarioReconSubmission, type ScenarioRound } from "./fixture-scenario.js";
import type { SeatId } from "../src/model/types.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import type { ReconAreaRequest, ReconConstraintsInput, ReconForceInput, ReconMethod, ReconRefereeInput, ReconRules, ReconTaskAdjudicationInput } from "../src/reconnaissance/index.js";

const RULES: ReconRules = {
  deadlineMinutes: 60,
  decisionEffectiveMinutes: 60,
  allowedMethods: [
    "point-observation",
    "ground-recon",
    "air-recon",
    "electronic-recon",
    "battle-damage",
    "encounter",
  ],
  bounds: { minLon: 5, maxLon: 15, minLat: 47, maxLat: 55 },
  defaultSpeedKmPerHour: 40,
  returnRequiredByDefault: true,
  coverageSampleResolution: 14,
};

export function dm(seat: SeatId) {
  return { id: `dm-${seat}`, role: "dm" as const, seat };
}

export function scenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

export function activeSubmission(
  seat: SeatId,
  id: string,
  fields: {
    area: ReconAreaRequest;
    method: ReconMethod;
    force: ReconForceInput;
    constraints: ReconConstraintsInput;
    priority?: number;
    feedbackScope?: SeatId[];
  },
): ScenarioReconSubmission {
  return {
    id,
    seat,
    kind: "recon",
    purpose: "合成侦察任务",
    ...fields,
    priority: fields.priority ?? 1,
    preparedBy: dm(seat),
    confirmedBy: dm(seat),
  };
}

export function allSubmissions(
  active: ScenarioReconSubmission[],
): ScenarioReconSubmission[] {
  const coveredSeats = new Set(active.map((item) => item.seat));
  const none = SEAT_IDS.filter((seat) => !coveredSeats.has(seat)).map((seat) => ({
    id: `none-${seat}`,
    seat,
    kind: "none" as const,
    preparedBy: dm(seat),
    confirmedBy: dm(seat),
  }));
  return [...active, ...none];
}

export function reconReferee(
  turn: number,
  tasks: ReconTaskAdjudicationInput[],
  overrides: Partial<ReconRefereeInput> = {},
): ReconRefereeInput {
  return {
    turn,
    targetTurn: turn + 4,
    synthetic: true,
    deadlineHour: turn + 1,
    decisionEffectiveHour: turn + 1,
    rules: RULES,
    tasks,
    ...overrides,
  };
}

export function buildRound(
  template: ScenarioRound,
  state: ReturnType<typeof scenario>["openingState"],
  submissions: ScenarioReconSubmission[],
  recon: ReconRefereeInput,
  formal: {
    shares?: ScenarioRound["referee"]["air"]["shares"];
    movements?: ScenarioRound["referee"]["ground"]["movements"];
    engagements?: ScenarioRound["referee"]["ground"]["engagements"];
    strikes?: ScenarioRound["referee"]["strikes"];
    availableSorties?: { red: number; blue: number };
  } = {},
): ScenarioRound {
  const round = structuredClone(template);
  round.turn = state.hour;
  round.recon = {
    orderSubmissions: allSubmissions(submissions),
    referee: recon,
    rules: RULES,
  };
  round.referee.turn = state.hour;
  round.referee.targetTurn = state.hour + 4;
  round.referee.air = {
    adjudication: {
      superiority: { fulda: "blue", northag: "red" },
      availableSorties: formal.availableSorties ?? { red: 30, blue: 40 },
    },
    shares: formal.shares ?? [],
  };
  round.referee.ground = {
    movements: formal.movements ?? [],
    engagements: formal.engagements ?? [],
  };
  round.referee.strikes = formal.strikes ?? [];
  return round;
}

export function baseTaskFields() {
  return {
    area: {
      kind: "point" as const,
      point: { lon: 9.93, lat: 50.58 },
    },
    method: "ground-recon" as const,
    force: { unitIds: ["red-1st-armor"] },
    constraints: { startHour: 0, endHour: 1 },
  };
}
