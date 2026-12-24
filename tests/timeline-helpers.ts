import { initializeStore, loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { executeScenarioRound } from "../src/campaign/service.js";
import { digestOf } from "../src/storage/digest.js";
import { addReport } from "../src/intelligence/index.js";
import { activeSeats, type SeatId } from "../src/model/types.js";
import { Logger } from "../src/logging/index.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import type { CampaignState } from "../src/model/campaign.js";
import type { CombatSelection } from "../src/model/combat-rules.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { R1Rules } from "../src/simulation/r1-types.js";
import type { ScenarioRound, ScenarioOrderSubmission, ScenarioReconSubmission } from "../src/scenario/index.js";
import type { ReconRules } from "../src/reconnaissance/index.js";
import type { Principal } from "../src/runtime/types.js";
import { loadFixture, type ScenarioRound as FixtureRound } from "./fixture-scenario.js";
import { TOKENS, seatToken, clock } from "./runtime-helpers.js";
import { MemorySink, makeTempDir } from "./helpers.js";

export const TIMELINE_RECON_RULES: ReconRules = {
  deadlineMinutes: 15,
  decisionEffectiveMinutes: 15,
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
  airSpeedKmPerHour: 600,
  returnRequiredByDefault: true,
  coverageSampleResolution: 14,
};

export const TIMELINE_R1_RULES: R1Rules = {
  version: "R1",
  roundMinutes: 240,
  air: {
    baseRate: { red: 0.5, blue: 0.5 },
    weatherBadMultiplier: 0.8,
    idleSupportFactor: 0.7,
    closeSupportStepSorties: 10,
    closeSupportStepBonus: 0.1,
    closeSupportCap: 0.3,
    repairLightHours: 4,
    repairHeavyHours: 8,
    mainBaseFloor: 0.1,
  },
  initialSuperiority: { fulda: "contested", northag: "contested" },
  initialSupportCoefficients: {
    red: { fulda: 1, northag: 1 },
    blue: { fulda: 1, northag: 1 },
  },
  ground: {
    contactKm: 30,
    equipmentWeights: { default: 1, main: 3, fires: 2 },
  },
  morale: {
    levels: ["collapse", "very-low", "low", "medium", "high", "very-high"],
    thresholdCaps: [
      { strictAbove: 0.5, cap: "collapse" },
      { strictAbove: 0.3, cap: "low" },
      { strictAbove: 0.15, cap: "medium" },
    ],
    modifiers: {
      "very-high": 0.1,
      high: 0,
      medium: -0.05,
      low: -0.15,
      "very-low": -0.25,
      collapse: -0.25,
    },
  },
};

export interface TimelineFixtureOptions {
  rulePath?: "traditional" | "R1";
  combatRules?: CombatSelection;
  recon?: boolean;
  r1RequiresIntensityRuling?: boolean;
  r1H20Engagement?: boolean;
  intelReport?: boolean;
  largeFormation?: boolean;
}

function timelineOpeningState(options: TimelineFixtureOptions = {}): CampaignState {
  const scenario = loadFixture();
  const state = structuredClone(scenario.openingState);
  if(options.largeFormation) Object.assign(state.formations,{fixtureNotes:'synthetic'.repeat(9000)});
  state.hour = 16;
  for (const id of ["red-1st-armor", "blue-11acr"] as const) {
    const unit = state.units[id]!;
    unit.personnel = 30;
    unit.equipment = { tank: 10 };
    unit.losses = { personnel: 0, equipment: {} };
    const raw = unit as unknown as Record<string, unknown>;
    raw.baseCombatPower = 100;
    raw.initialCombatPower = 100;
    raw.combatPower = 100;
    raw.currentCombatPower = 100;
    raw.morale = "high";
    raw.equipmentWeights = { tank: 3 };
    const node = state.formations.nodes.find((item) => item.id === id)!;
    node.direct = {
      personnel: { status: "known", value: 30 },
      equipment: { tank: { status: "known", value: 10 } },
    };
  }
  for (const base of Object.values(state.airbases)) {
    base.status = "normal";
    base.repairHoursRemaining = 0;
    if (base.id === "blue-fulda-ab" || base.id === "red-werra-ab") {
      base.mainBases = [{ baseId: base.id, weight: 1 }];
    }
  }
  if (options.intelReport) {
    return addReport(state, {
      side: "blue",
      reportId: "O1",
      intelUnitId: "intel-o1",
      observedAtHour: 16.1,
      availableAtHour: 16.2,
      description: "合成情报：红方第1装甲营位置",
      estimatedPosition: { lon: 9.93, lat: 50.58, errorRadiusKm: 2 },
      recipients: [{ seat: "blue:fulda", availableAtHour: 16.2 }],
      validUntilHour: 24,
      targetUnitIds: ["red-1st-armor"],
    }).state;
  }
  return state;
}

function timelineOrderSubmissions(
  template: ScenarioRound,
  turn: number,
  options: TimelineFixtureOptions = {},
): ScenarioOrderSubmission[] {
  return template.orderSubmissions.map((submission) => {
    const copy = structuredClone(submission) as ScenarioOrderSubmission & Record<string, unknown>;
    copy.id = `h${turn}-${submission.seat.replace(":", "-")}`;
    delete copy.airOrders;
    copy.text = `PRIVATE_TIMELINE_ORDER_H${turn}_${submission.seat.replace(":", "-").toUpperCase()}`;
    if (submission.seat === "blue:fulda" || submission.seat === "red:fulda") {
      copy.decisionHour = turn + 0.25;
      copy.confirmationHour = turn + 0.3;
      copy.earliestEffectiveHour = turn + 0.5;
    }
    if (options.intelReport && turn === 16 && submission.seat === "blue:fulda") {
      copy.citedReports = [{ reportId: "O1", version: 1 }];
    }
    return copy;
  });
}

function traditionalReferee(turn: number, withLoss: boolean): RefereeInput {
  return {
    turn,
    targetTurn: turn + 4,
    synthetic: true,
    air: {
      adjudication: {
        superiority: { fulda: "blue", northag: "contested" },
        availableSorties: { red: 20, blue: 20 },
      },
      shares: [],
    },
    ground: {
      movements: [],
      engagements: withLoss
        ? [
            {
              id: "timeline-h16-eng",
              theater: "fulda",
              attackerUnit: "red-1st-armor",
              defenderUnit: "blue-11acr",
              shareIds: [],
              startHour: turn + 1,
              endHour: turn + 2,
              defenderLoss: { personnel: 3, equipment: { tank: 1 } },
            },
          ]
        : [],
    },
    strikes: [],
  };
}

function r1Referee(
  turn: number,
  options: TimelineFixtureOptions = {},
): RefereeInput {
  return {
    turn,
    targetTurn: turn + 4,
    synthetic: true,
    rulesVersion: "R1",
    rulesDigest: digestOf(TIMELINE_R1_RULES),
    rules: structuredClone(TIMELINE_R1_RULES),
    air: { shares: [] },
    ground: {
      movements: [],
      engagements: (options.r1RequiresIntensityRuling && turn === 16) || (options.r1H20Engagement && turn === 20)
        ? [
            {
              id: "timeline-r1-eng",
              theater: "fulda",
              attackerUnit: "red-1st-armor",
              defenderUnit: "blue-11acr",
              shareIds: [],
              startHour: turn + 1,
              endHour: turn + 2,
              baseLossRate: turn === 20 ? 0 : 0.1,
              ...(turn === 20 ? { intensity: { level: "low", reason: "合成首战战力测试" } } : {}),
              dice: [3, 4],
              terrain: "clear",
              outcome: "encounter",
              locationsHeld: true,
              attackerExposure: { personnel: 30, equipment: { tank: 10 } },
              defenderExposure: { personnel: 30, equipment: { tank: 10 } },
              intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
            },
          ]
        : [],
    },
    strikes: [],
    r1: {
      rulings: [],
      events: [],
      moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 },
    },
  } as RefereeInput;
}

function noneReconSubmissions(state: CampaignState): ScenarioReconSubmission[] {
  return activeSeats(state.formations).map((seat) => {
    const actor = { id: `dm-${seat}`, role: "dm" as const, seat };
    return {
      id: `h16-recon-none-${seat.replace(":", "-")}`,
      seat,
      kind: "none" as const,
      preparedBy: actor,
      confirmedBy: actor,
    };
  });
}

function withRecon(
  round: ScenarioRound,
  state: CampaignState,
): ScenarioRound {
  const submissions = noneReconSubmissions(state);
  return {
    ...round,
    recon: {
      orderSubmissions: submissions,
      referee: {
        turn: round.turn,
        targetTurn: round.turn + 4,
        synthetic: true,
        deadlineHour: round.turn + 0.25,
        decisionEffectiveHour: round.turn + 0.25,
        rules: structuredClone(TIMELINE_RECON_RULES),
        tasks: [],
      },
      rules: structuredClone(TIMELINE_RECON_RULES),
    },
  };
}

export function buildTimelineRounds(options: TimelineFixtureOptions = {}): {
  openingState: CampaignState;
  rounds: ScenarioRound[];
} {
  const scenario = loadFixture();
  const openingState = timelineOpeningState(options);
  const rulePath = options.rulePath ?? "traditional";
  const referee = (turn: number, withLoss: boolean) =>
    rulePath === "R1" ? r1Referee(turn, options) : traditionalReferee(turn, withLoss);
  const base0 = structuredClone(scenario.rounds[0]!) as ScenarioRound;
  const base1 = structuredClone(scenario.rounds[1]!) as ScenarioRound;
  const round0: ScenarioRound = {
    ...base0,
    turn: 16,
    orderSubmissions: timelineOrderSubmissions(base0, 16, options),
    referee: referee(16, true),
    ...(rulePath === "R1"
      ? {
          rulesVersion: "R1",
          rulesDigest: digestOf(TIMELINE_R1_RULES),
          rules: structuredClone(TIMELINE_R1_RULES),
          r1: { rulings: [], events: [], moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 } },
        }
      : {}),
  };
  const round1: ScenarioRound = {
    ...base1,
    turn: 20,
    orderSubmissions: timelineOrderSubmissions(base1, 20, options),
    referee: referee(20, false),
    ...(rulePath === "R1"
      ? {
          rulesVersion: "R1",
          rulesDigest: digestOf(TIMELINE_R1_RULES),
          rules: structuredClone(TIMELINE_R1_RULES),
          r1: { rulings: [], events: [], moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 } },
        }
      : {}),
  };
  return {
    openingState,
    rounds: options.recon ? [withRecon(round0, openingState), withRecon(round1, openingState)] : [round0, round1],
  };
}

export function createTimelineSave(
  prefix = "timeline-base",
  options: TimelineFixtureOptions = {},
  targetSaveDir?: string,
  logger = new Logger({sink:new MemorySink()}),
): {
  saveDir: string;
  openingState: CampaignState;
  rounds: ScenarioRound[];
  frozenOrdersDigests: string[];
  historyDigests: string[];
} {
  const { openingState, rounds } = buildTimelineRounds(options);
  const saveDir = targetSaveDir ?? makeTempDir(prefix);
  if (options.combatRules) openingState.combatRules = writeCombatManifest(saveDir, options.combatRules);
  initializeStore(saveDir, structuredClone(openingState),logger);
  const outcomes = rounds.map((round) =>
    executeScenarioRound({
      saveDir,
      round,
      logger,
      gmSigner: { id: "gm-1", role: "gm" },
      now: () => "2026-12-24T00:00:00.000Z",
    }),
  );
  return {
    saveDir,
    openingState,
    rounds,
    frozenOrdersDigests: outcomes.map((item) => item.frozenOrders.digest),
    historyDigests: loadPublishedChain(saveDir).rounds.map((item) => item.history.digest),
  };
}

export function openTimelineRuntime(
  fixture: ReturnType<typeof createTimelineSave>,
  suppliedLogger?: Logger,
) {
  const { saveDir } = fixture;
  const sink = new MemorySink();
  const logger = suppliedLogger ?? new Logger({ sink, level: "info" });
  const now = clock();
  let service = new DecisionRuntimeService({ saveDir, logger, now });
  service.bootstrapHost({
    id: "host-1",
    displayName: "真人主推",
    credential: TOKENS.host,
  });
  const host = service.authenticate(TOKENS.host);
  service.assignParticipant(host, {
    operationId: "timeline-assign-gm-1",
    participantId: "gm-1",
    displayName: "GM Agent 1",
    kind: "agent",
    role: "gm",
    credential: TOKENS.gm,
  });
  service.assignParticipant(host, {
    operationId: "timeline-assign-gm-2",
    participantId: "gm-2",
    displayName: "GM Agent 2",
    kind: "agent",
    role: "gm",
    credential: TOKENS.gm2,
  });
  service.assignParticipant(host, {
    operationId: "timeline-assign-ga-1",
    participantId: "ga-1",
    displayName: "GA 接待",
    kind: "agent",
    role: "ga",
    credential: TOKENS.ga,
  });
  const tokens: Record<string, string> = {
    host: TOKENS.host,
    gm: TOKENS.gm,
    gm2: TOKENS.gm2,
    ga: TOKENS.ga,
  };
  const principals: Record<string, Principal> = {
    host,
    gm: service.authenticate(TOKENS.gm),
    gm2: service.authenticate(TOKENS.gm2),
    ga: service.authenticate(TOKENS.ga),
  };
  for (const seat of activeSeats(fixture.openingState.formations)) {
    const token = seatToken(seat);
    service.assignParticipant(host, {
      operationId: `timeline-assign-dm-${seat.replace(":", "-")}`,
      participantId: `dm-${seat.replace(":", "-")}`,
      displayName: `DM ${seat}`,
      kind: "human",
      role: "dm",
      seat: seat as SeatId,
      credential: token,
    });
    tokens[seat] = token;
    principals[seat] = service.authenticate(token);
  }
  return {
    ...fixture,
    sink,
    logger,
    now,
    service,
    host,
    tokens,
    principals,
    restart: (extra: Record<string, unknown> = {}) => {
      service = new DecisionRuntimeService({ saveDir: fixture.saveDir, logger, now, ...extra });
      return service;
    },
    getService: () => service,
    state: () => loadPublishedCampaign(fixture.saveDir, { log: false }).state,
  };
}

export function setupTimelineRuntime(
  prefix = "timeline-runtime",
  options: TimelineFixtureOptions = {},
) {
  return openTimelineRuntime(createTimelineSave(prefix, options));
}

export function upgradeEnv(env: ReturnType<typeof setupTimelineRuntime>, operationId = "upgrade") {
  return env.getService().upgradeTimeline(env.host, { operationId });
}

export function forkFromOpening(
  env: ReturnType<typeof setupTimelineRuntime>,
  operationId = "fork-opening",
  name?: string,
) {
  const service = env.getService();
  const opening = service.listTimelineNodes(env.host, { kind: "opening" }).nodes[0]!;
  return service.forkTimelineBranch(env.host, {
    operationId,
    sourceNodeId: opening.nodeId,
    ...(name ? { name } : {}),
  }).branch;
}

export function correctBranch(
  env: ReturnType<typeof setupTimelineRuntime>,
  branchId: string,
  changes: import("../src/timeline/types.js").CorrectionChange[],
  reason: string,
  operationId = "correct-branch",
) {
  const service = env.getService();
  const input = {
    branchId,
    changes,
    reason,
    effectiveHour: 16,
  };
  const preview = service.previewTimelineCorrection(env.host, input);
  if (!preview.valid) return { preview, applied: undefined };
  const applied = service.applyTimelineCorrection(env.host, {
    operationId,
    ...input,
    previewDigest: preview.previewDigest,
  });
  return { preview, applied };
}

export function signReplaySteps(
  env: ReturnType<typeof setupTimelineRuntime>,
  replay: import("../src/timeline/types.js").ReplayResult,
  prefix = "resume-sign",
) {
  const service = env.getService();
  let current = replay;
  let sequence = 0;
  while (
    current.status === "paused" &&
    current.pendingItems[0]?.kind === "signature_required"
  ) {
    const pending = current.pendingItems[0]!;
    current = service.resumeTimelineReplay(env.host, {
      operationId: `${prefix}-${sequence++}`,
      replayId: current.replayId,
      expectedVersion: current.version,
      resolution: {
        action: "sign",
        ...(pending.trialId ? { trialId: pending.trialId } : {}),
        ...(pending.resultDigest ? { resultDigest: pending.resultDigest } : {}),
      },
    });
  }
  return current;
}

/** 在时间线格式存档上按普通回合流程推进一轮，用于续推/并发测试。 */
export function advanceFormalRound(
  env: ReturnType<typeof setupTimelineRuntime>,
  options: { turn?: number; rulePath?: "traditional" | "R1" } = {},
) {
  const loaded = loadPublishedCampaign(env.saveDir, { log: false });
  const turn = options.turn ?? loaded.state.hour;
  if (turn !== loaded.state.hour) {
    throw new Error(`续推时钟不一致：${turn} vs ${loaded.state.hour}`);
  }
  const scenario = loadFixture();
  const base = structuredClone(scenario.rounds[1]!) as ScenarioRound;
  const rulePath = options.rulePath ?? "traditional";
  const round: ScenarioRound = {
    ...base,
    turn,
    orderSubmissions: timelineOrderSubmissions(base, turn),
    referee:
      rulePath === "R1" ? r1Referee(turn) : traditionalReferee(turn, false),
    ...(rulePath === "R1"
      ? {
          rulesVersion: "R1",
          rulesDigest: digestOf(TIMELINE_R1_RULES),
          rules: structuredClone(TIMELINE_R1_RULES),
          r1: { rulings: [], events: [], moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 } },
        }
      : {}),
  };
  const outcome = executeScenarioRound({
    saveDir: env.saveDir,
    round,
    logger: env.logger,
    gmSigner: { id: "host-1", role: "gm" },
  });
  return { outcome, round };
}
