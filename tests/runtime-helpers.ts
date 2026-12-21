import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { initializeStore } from "../src/storage/campaign-store.js";
import { loadScenario, type ScenarioRound } from "./fixture-scenario.js";
import { seedIntelligence, type IntelSeed } from "../src/intelligence/index.js";
import { Logger } from "../src/logging/index.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import type { Principal } from "../src/runtime/types.js";
import { activeSeats, type SeatId } from "../src/model/types.js";
import { MemorySink, makeTempDir } from "./helpers.js";

export const TOKENS = {
  host: "host-token-0123456789",
  gm: "gm-token-0123456789",
  gm2: "gm2-token-0123456789",
  ga: "ga-token-0123456789",
};

export function seatToken(seat: SeatId): string {
  return `dm-${seat.replace(":", "-")}-token`;
}

export function clock() {
  let tick = 0;
  const base = Date.parse("2026-12-18T00:00:00.000Z");
  return () => new Date(base + tick++ * 1000).toISOString();
}

export function setupRuntime(
  prefix: string,
  options: { seats?: boolean; withIntel?: boolean; south?: boolean; eightSeats?: boolean } = {},
) {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const saveDir = makeTempDir(prefix);
  let openingState = structuredClone(scenario.openingState);
  if (options.south || options.eightSeats) {
    for (const side of ['blue','red'] as const) {
      const id=`${side}-south-hq`, seat=`${side}:south` as const;
      const source=openingState.units[`${side}-north-hq`]!;
      openingState.formations.nodes.push({id,parent_id:`${side}-command`,side,direct:{personnel:{status:'known',value:source.personnel}}});
      openingState.units[id]={...structuredClone(source),id,formationNodeId:id};
      openingState.commandAssignments[id]=seat;
      scenario.meta.seats.push(seat);
      const actor={id:`dm-${seat}`,seat,role:'dm' as const};
      scenario.rounds[0]!.orderSubmissions.push({id:`hold-${seat}`,campaignId:openingState.campaignId,seat,units:[],kind:'hold',preparedBy:actor,confirmedBy:actor});
    }
  }
  if (options.withIntel) {
    const seed = JSON.parse(
      readFileSync(join(scenario.scenarioDir, "intelligence", "opening.json"), "utf8"),
    ) as IntelSeed;
    openingState = seedIntelligence(openingState, seed);
  }
  initializeStore(saveDir, openingState);
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const now = clock();
  let service = new DecisionRuntimeService({ saveDir, logger, now });
  const boot = service.bootstrapHost({
    id: "host-1",
    displayName: "真人主推",
    credential: TOKENS.host,
  });
  let host = service.authenticate(TOKENS.host);
  service.assignParticipant(host, {
    operationId: "assign-gm-1",
    participantId: "gm-1",
    displayName: "GM Agent 1",
    kind: "agent",
    role: "gm",
    credential: TOKENS.gm,
  });
  service.assignParticipant(host, {
    operationId: "assign-gm-2",
    participantId: "gm-2",
    displayName: "GM Agent 2",
    kind: "agent",
    role: "gm",
    credential: TOKENS.gm2,
  });
  service.assignParticipant(host, {
    operationId: "assign-ga-1",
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
  if (options.seats !== false) {
    for (const seat of activeSeats(openingState.formations)) {
      const token = seatToken(seat);
      service.assignParticipant(host, {
        operationId: `assign-dm-${seat}`,
        participantId: `dm-${seat.replace(":", "-")}`,
        displayName: `DM ${seat}`,
        kind: "human",
        role: "dm",
        seat,
        credential: token,
      });
      tokens[seat] = token;
      principals[seat] = service.authenticate(token);
    }
  }
  return {
    scenario,
    saveDir,
    sink,
    logger,
    now,
    service,
    boot,
    tokens,
    principals,
    host,
    restart: () => {
      service = new DecisionRuntimeService({ saveDir, logger, now });
      return service;
    },
    getService: () => service,
  };
}

export const RECON_RULES: import("../src/reconnaissance/types.js").ReconRules = {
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

export function allNoneReconReferee(turn: number) {
  return {
    turn,
    targetTurn: turn + 4,
    synthetic: true,
    deadlineHour: turn + 0.25,
    decisionEffectiveHour: turn + 0.25,
    rules: RECON_RULES as never,
    tasks: [] as never[],
  };
}

/** 将合成六席回合推进到正式命令收单阶段，供命令意图/预演测试复用。 */
export function openOrdersStage(env: ReturnType<typeof setupRuntime>) {
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "helper-orders-open", reconRules: RECON_RULES });
  for (const seat of env.scenario.meta.seats) {
    const dm = service.authenticate(env.tokens[seat]!);
    const recorded = service.actionRecord(dm, {
      operationId: `helper-orders-recon-${seat}`,
      stage: "recon",
      seat,
      candidate: { kind: "none" },
    });
    service.actionConfirm(dm, {
      operationId: `helper-orders-recon-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
    });
  }
  service.freezeRecon(host, { operationId: "helper-orders-freeze-recon" });
  service.publishRecon(host, {
    operationId: "helper-orders-publish-recon",
    referee: allNoneReconReferee(0),
  });
  return { service, host };
}

export function scenarioRoundReferee(round: ScenarioRound) {
  return structuredClone(round.referee);
}

export function prepareFrozenRound0(env: ReturnType<typeof setupRuntime>, options: { withAction?: boolean } = {}) {
  let service = env.getService();
  const host = service.authenticate(env.tokens.host!);
  const ga = service.authenticate(env.tokens.ga!);
  service.grantDelegation(host, {
    operationId: "helper-ga-all",
    delegateParticipantId: "ga-1",
    seats: [...env.scenario.meta.seats],
  });
  service.openRound(host, {
    operationId: "helper-open",
    reconRules: RECON_RULES,
    reconDeadlineHour: 0.25,
  });
  for (const seat of env.scenario.meta.seats) {
    const recorded = service.actionRecord(ga, {
      operationId: `helper-recon-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `none-${seat}`, kind: "none" },
    });
    service.actionConfirm(service.authenticate(env.tokens[seat]!), {
      operationId: `helper-recon-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
      candidateVersion: 1,
      contentDigest: recorded.contentDigest,
    });
  }
  service.freezeRecon(host, { operationId: "helper-freeze-recon" });
  const published = service.publishRecon(host, {
    operationId: "helper-publish-recon",
    referee: allNoneReconReferee(0),
  });
  const round0 = env.scenario.rounds[0]!;
  for (const submission of round0.orderSubmissions) {
    const extraActions =
      options.withAction && submission.seat === "blue:fulda"
        ? [
            {
              actionId: "A01",
              type: "move",
              targetUnitIds: ["blue-11acr"],
              startHour: 0.5,
              endHour: 2.5,
            },
          ]
        : undefined;
    const recorded = service.actionRecord(ga, {
      operationId: `helper-order-${submission.seat}`,
      stage: "orders",
      seat: submission.seat,
      candidate: {
        id: submission.id,
        kind: submission.kind,
        units: submission.units,
        ...(submission.publicIntent ? { publicIntent: submission.publicIntent } : {}),
        ...(submission.text !== undefined ? { text: submission.text } : {}),
        ...(extraActions ? { actions: extraActions } : {}),
      },
    });
    service.actionConfirm(service.authenticate(env.tokens[submission.seat]!), {
      operationId: `helper-order-confirm-${submission.seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
      candidateVersion: 1,
      contentDigest: recorded.contentDigest,
    });
  }
  const frozenOrders = service.freezeOrders(host, { operationId: "helper-freeze-orders" });
  return {
    host,
    ga,
    service: () => env.getService(),
    published,
    frozenOrders,
    referee: structuredClone(round0.referee),
  };
}
