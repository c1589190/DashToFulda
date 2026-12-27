import { objective } from './hosting.js';
import type { SeatId, Side } from "../model/types.js";
import { reinforcementOverview } from '../simulation/reinforcement-entry.js';
import { seatRegion, seatSide } from "../model/types.js";
import { effectiveSeat } from "../formations/assignment.js";
import { readReadinessRules } from "../readiness/rules.js";
import { projectReadinessForSeat } from "../readiness/projection.js";
import { queryIntelligence } from "../intelligence/query.js";
import { loadPublishedChain } from "../storage/campaign-store.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import { projectR2Receipts } from "../review/r2-projection.js";
import { projectR1ForSeat, unitMobilizationView } from "../review/r1-projection.js";
import { projectReforgerForSeat, publicReforgerSites, unitReforgerView } from "../reforger/projection.js";
import type { CampaignState } from "../model/campaign.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import { loadStateAtTime, loadStateForRoundTime } from "./intel-state.js";
import { stageForRound } from "./deliberation.js";
import { getDecisionMemory } from "./memory.js";
import { projectR2Routes } from "./r2-route-projection.js";
import { listSeatLetters } from "./communications-seat.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";

const RESPONSIBILITIES: Record<SeatId, { title: string; scope: string; duties: string[] }> = {
  "red:fulda": {
    title: "红方富尔达战区指挥官",
    scope: "富尔达战区",
    duties: ["指挥配属本战区的红方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "red:northag": {
    title: "红方北德战区指挥官",
    scope: "北德战区",
    duties: ["指挥配属本战区的红方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "red:south": {
    title: "红方南德战区指挥官",
    scope: "南德战区",
    duties: ["指挥配属本战区的红方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "red:hq": {
    title: "红方总部总指挥",
    scope: "红方全局",
    duties: ["统筹红方各战区作战", "指挥直属部队并协调下级战区", "在需要时实施临时调拨"],
  },
  "blue:fulda": {
    title: "蓝方富尔达战区指挥官",
    scope: "富尔达战区",
    duties: ["指挥配属本战区的蓝方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "blue:northag": {
    title: "蓝方北德战区指挥官",
    scope: "北德战区",
    duties: ["指挥配属本战区的蓝方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "blue:south": {
    title: "蓝方南德战区指挥官",
    scope: "南德战区",
    duties: ["指挥配属本战区的蓝方部队", "提交本战区侦察与正式命令", "与同阵营总部及友邻协调"],
  },
  "blue:hq": {
    title: "蓝方总部总指挥",
    scope: "蓝方全局",
    duties: ["统筹蓝方各战区作战", "指挥直属部队并协调下级战区", "在需要时实施临时调拨"],
  },
};

export interface BriefingInput {
  seat?: SeatId;
  openingHour?: number;
  atHour?: number;
  stage?: IntakeStage;
}

function defaultAtHour(
  ctx: RunContext,
  round: RoundWorkFile | null,
  officialHour: number,
): number {
  if (!round) return officialHour;
  if (round.reconPublication) {
    const published = loadPublishedRecon(ctx.deps.saveDir, round.openingHour);
    if (published) {
      const effective = published.publication.result.decisionEffectiveHour;
      if (effective >= round.openingHour && effective <= round.targetHour) return effective;
    }
    const deadline = round.reconConfig.deadlineHour;
    if (deadline !== undefined && deadline >= round.openingHour && deadline <= round.targetHour) {
      return deadline;
    }
    return round.openingHour;
  }
  return round.openingHour;
}

function unitView(state: CampaignState, unit: CampaignState["units"][string]) {
  const raw = unit as unknown as Record<string, unknown>;
  const mobilization = unitMobilizationView(state, unit.formationNodeId);
  const reforger = unitReforgerView(state, unit.formationNodeId, state.hour);
  return {
    id: unit.id,
    name: unit.name,
    side: unit.side,
    formationNodeId: unit.formationNodeId,
    location: { ...unit.location },
    personnel: unit.personnel,
    equipment: { ...unit.equipment },
    losses: {
      personnel: unit.losses?.personnel ?? 0,
      equipment: { ...(unit.losses?.equipment ?? {}) },
    },
    ...(unit.symbol ? { symbol: structuredClone(unit.symbol) } : {}),
    ...(unit.combatRadiusKm !== undefined ? { combatRadiusKm: unit.combatRadiusKm } : {}),
    ...(state.combatRules?.version !== "R2" && typeof raw.morale === "string" ? { morale: raw.morale } : {}),
    ...(state.combatRules?.version !== "R2" && typeof raw.currentCombatPower === "number" ? { currentCombatPower: raw.currentCombatPower } : {}),
    ...(mobilization ? { mobilization } : {}),
    ...(reforger ? { reforger } : {}),
  };
}

export function commandableUnitsForSeat(state: CampaignState, seat: SeatId) {
  const side = seatSide(seat);
  const units = [];
  const assignedNodes = new Set<string>();
  for (const unit of Object.values(state.units)) {
    if (unit.side !== side) continue;
    let assigned: string | null = null;
    try {
      assigned = effectiveSeat(state.formations, state.commandAssignments, unit.formationNodeId);
    } catch {
      assigned = state.commandAssignments[unit.formationNodeId] ?? null;
    }
    if (assigned !== seat) continue;
    assignedNodes.add(unit.formationNodeId);
    units.push(unitView(state, unit));
  }
  return units.sort((a, b) => a.id.localeCompare(b.id));
}

function previousRoundReceipt(ctx: RunContext, round: RoundWorkFile | null, seat: SeatId) {
  let chain: ReturnType<typeof loadPublishedChain>;
  try {
    chain = loadPublishedChain(ctx.deps.saveDir);
  } catch {
    return null;
  }
  const beforeHour = round?.openingHour;
  const published = [...chain.rounds]
    .reverse()
    .find(
      (item) =>
        beforeHour === undefined || item.history.closingHour <= beforeHour,
    );
  if (!published) return null;
  const history = published.history;
  const projection = projectR1ForSeat(history.stateAfter, seat, history.closingHour, {
    ...(history.r1?.reports ? { reports: history.r1.reports } : {}),
    ...(history.r1?.receipts ? { receipts: history.r1.receipts } : {}),
    ...(history.r1?.news ? { news: history.r1.news } : {}),
    ...(history.stateAfter.r1?.objectives ? { objectives: history.stateAfter.r1.objectives } : {}),
  });
  const oldRound = ctx.deps.store.readRound(history.openingHour);
  const deliveries = (oldRound?.reportDeliveries ?? []).filter((item) => item.seat === seat);
  return {
    openingHour: history.openingHour,
    closingHour: history.closingHour,
    digest: history.digest,
    receipts: projection.receipts,
    ...(history.r2 ? { r2Actions: projectR2Receipts(history.r2, seat) } : {}),
    reports: projection.reports,
    news: projection.news,
    objectives: projection.objectives,
    deliveries: deliveries.map((item) => structuredClone(item)),
  };
}

export function buildSeatBriefing(
  ctx: RunContext,
  round: RoundWorkFile | null,
  officialHour: number,
  seat: SeatId,
  input: BriefingInput,
  todos: Array<Record<string, unknown>> = [],
) {
  const side = seatSide(seat);
  const stage = round ? stageForRound(round, input.stage) : (input.stage ?? "recon");
  const atHour = input.atHour ?? defaultAtHour(ctx, round, officialHour);
  if (!Number.isFinite(atHour) || atHour < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "简报时点无效");
  }
  const state = round
    ? loadStateForRoundTime(ctx.deps, round, atHour)
    : loadStateAtTime(ctx.deps, atHour, null);
  const intelligence = queryIntelligence(state, { side, seat, atHour });
  const commandableUnits = state.victory ? [] : commandableUnitsForSeat(state, seat);
  const readiness = (() => {
    if (state.combatRules?.version !== "R2") return {};
    try {
      const rules = readReadinessRules(ctx.deps.saveDir, state.combatRules);
      return { readiness: projectReadinessForSeat(state, seat, atHour, rules) };
    } catch {
      return { readinessStatus: "needs-ruling" as const };
    }
  })();
  const movementOptions = state.combatRules?.version === "R2" && stage === "orders"
    ? projectR2Routes(ctx.deps.saveDir, state, side, commandableUnits.map(unit => unit.formationNodeId)) : undefined;
  const airbases = Object.values(state.airbases)
    .filter((airbase) => airbase.side === side)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((airbase) => ({
      id: airbase.id,
      name: airbase.name,
      side: airbase.side,
      location: airbase.location && { ...airbase.location },
      status: airbase.status,
      repairHoursRemaining: airbase.repairHoursRemaining,
      ...(airbase.mainBases ? { mainBases: structuredClone(airbase.mainBases) } : {}),
    }));
  const appointment =
    ctx.auth.appointmentFor("dm", seat) ??
    ctx.campaign.appointments.find(
      (item) =>
        item.role === "dm" &&
        item.seat === seat &&
        item.status === "active" &&
        ctx.campaign.participants[item.participantId]?.status === "active",
    );
  const participant = appointment ? ctx.campaign.participants[appointment.participantId] : undefined;
  const responsibility = RESPONSIBILITIES[seat];
  const letters = round ? listSeatLetters(ctx, round, { status: "pending", seat }, seat) : null;
  const memory: Pick<ReturnType<typeof getDecisionMemory>, "facts" | "decisions" | "commitments" | "openItems" | "version"> = ctx.auth.dmSeats.has(seat)
    ? getDecisionMemory(ctx, { seat })
    : { facts: [], decisions: [], commitments: [], openItems: [], version: 0 };
  const reconReceiptAvailable = Boolean(round?.reconPublication);
  const reforger = projectReforgerForSeat(state, seat, atHour);
  const reforgerSites = publicReforgerSites(state);
  const intelligencePositions = intelligence.units
    .map((unit) => ({
      intelUnitId: unit.id,
      ...(unit.designation ? { designation: unit.designation } : {}),
      ...(unit.estimatedPosition ? { estimatedPosition: { ...unit.estimatedPosition } } : {}),
      ...(unit.possibleActivityArea ? { possibleActivityArea: structuredClone(unit.possibleActivityArea) } : {}),
      lastObservedHour: unit.lastObservedHour,
      confidence: unit.confidence,
      status: unit.status,
    }));
  return {
    campaignId: ctx.campaign.campaignId,
    officialHour,
    openingHour: round?.openingHour ?? officialHour,
    targetHour: round?.targetHour ?? officialHour + 4,
    phase: round?.phase ?? null,
    stage,
    atHour,
    seat,
    side,
    region: seatRegion(seat),
    appointment: {
      ...(appointment
        ? {
            appointmentId: appointment.appointmentId,
            participantId: appointment.participantId,
            displayName: participant?.displayName ?? appointment.participantId,
            kind: participant?.kind ?? "human",
          }
        : {}),
      role: "dm",
    },
    responsibilities: {
      title: responsibility.title,
      scope: responsibility.scope,
      duties: [...responsibility.duties],
      canCommand: commandableUnits.map((unit) => unit.id),
      communicationScope: "同阵营总部与友邻战区；敌对阵营默认隔离",
    },
    ...objective(state),
    commandableUnits,
    ...(movementOptions ? { movementOptions } : {}),
    ...readiness,
    ...(seat === `${side}:hq` ? {
      reinforcements: reinforcementOverview(state).filter(entry => entry.side === side),
    } : {}),
    ...(reforger ? { reforger } : {}),
    airbases,
    visiblePositions: {
      commandableUnitIds: commandableUnits.map((unit) => unit.id),
      ownUnitLocations: commandableUnits.map((unit) => ({
        unitId: unit.id,
        name: unit.name,
        location: { ...unit.location },
      })),
      ownAirbaseLocations: airbases.flatMap((airbase) => airbase.location ? [{
        airbaseId: airbase.id,
        name: airbase.name,
        location: { ...airbase.location },
        status: airbase.status,
      }] : []),
      knownIntelPositions: intelligencePositions,
      reforgerSites,
    },
    intelligence,
    reconnaissance: {
      published: Boolean(round?.reconPublication),
      publicationDigest: round?.reconPublication?.digest,
      receiptAvailable: reconReceiptAvailable,
    },
    previousRound: previousRoundReceipt(ctx, round, seat),
    todos: todos.filter((item) => !item.seat || item.seat === seat),
    communications: {
      sameSideOnly: true,
      enemyIsolated: true,
      pending: letters?.pending ?? 0,
      pendingLetterIds: (letters?.received ?? [])
        .filter((item) => item.status === "pending")
        .map((item) => item.letterId),
    },
    deliberation: round
      ? {
          status:
            round.deliberations?.find(
              (item) =>
                item.stage === stage &&
                item.seat === seat &&
                item.appointmentId === appointment?.appointmentId,
            )?.status ?? "not_started",
          paused: round.deliberationControl?.[stage]?.paused ?? false,
        }
      : { status: "not_started", paused: false },
    memory: {
      version: memory.version,
      facts: memory.facts,
      decisions: memory.decisions,
      commitments: memory.commitments,
      openItems: memory.openItems,
    },
    counts: {
      commandableUnits: commandableUnits.length,
      airbases: airbases.length,
      intelReports: intelligence.reports.length,
      intelUnits: intelligence.units.length,
      pendingLetters: letters?.pending ?? 0,
    },
  };
}
