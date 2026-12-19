import { determineExit } from './victory.js';
import { enterReinforcements } from './reinforcement-entry.js';
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { LogSummary } from "../logging/types.js";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { OrderError, verifyFrozenOrders, type FrozenOrders } from "../orders/index.js";
import { digestOf } from "../storage/digest.js";
import { runAirPhase } from "./air-phase.js";
import { TrialError } from "./errors.js";
import { transitionFacilities } from "./facilities.js";
import { runGroundPhase } from "./ground-phase.js";
import { runStrikePhase } from "./strike-phase.js";
import { resolveTrialRecon } from "./trial-recon.js";
import { runR1Trial } from "./r1-trial.js";
import { logCombatIntel, recordAirEvent, recordGroundEvents, recordStrikeEvents } from "./trial-events.js";
import type {
  ReconPublication,
  ReconTrialConstraints,
} from "../reconnaissance/index.js";
import type {
  AirPhaseOutcome,
  FrozenAirShare,
  GroundPhaseOutcome,
  PhaseResult,
  RefereeInput,
  StrikePhaseOutcome,
  TimeWindow,
  TrialEvent,
  TrialPhase,
  TrialResult,
} from "./types.js";

export const ROUND_HOURS = 4;

export interface RunTrialOptions {
  trialId?: string;
  logger?: Logger;
  /** 已发布且经 GM 签署的本轮前置侦察节点。 */
  reconPublication?: ReconPublication;
  /** 没有新一轮侦察时继承的跨轮在途占用。 */
  reconConstraints?: ReconTrialConstraints;
  /** 存档目录：R1 私有工作稿与规则摘要绑定使用。 */
  saveDir?: string;
  draftStore?: import("./r1-draft-store.js").R1DraftStore;
}

function asTrialError(error: unknown, phase: TrialPhase | "summary"): TrialError {
  if (error instanceof TrialError) return error;
  if (error instanceof OrderError) {
    return new TrialError("INVALID_ORDERS", phase, "冻结原令校验失败");
  }
  return new TrialError("INVALID_REFEREE_INPUT", phase, "试算输入无效");
}

function countSummary(
  air: AirPhaseOutcome,
  ground: GroundPhaseOutcome,
  strike: StrikePhaseOutcome,
): Record<string, number> {
  return {
    shares: air.shares.length,
    movements: ground.movements.length,
    engagements: ground.engagements.length,
    strikes: strike.strikes.length,
    facilityDamages: strike.facilityDamages.length,
    consumedShares: ground.consumedShareIds.length + strike.consumedShareIds.length,
  };
}

export function runTrial(
  openingState: CampaignState,
  frozenOrders: FrozenOrders,
  referee: RefereeInput,
  options: RunTrialOptions = {},
): TrialResult {
  if (
    referee.rulesVersion !== undefined ||
    (referee.r1 as { rulesVersion?: string } | undefined)?.rulesVersion !== undefined
  ) {
    return runR1Trial(openingState, frozenOrders, referee, {
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.reconPublication ? { reconPublication: options.reconPublication } : {}),
      ...(options.reconConstraints ? { reconConstraints: options.reconConstraints } : {}),
      ...(options.saveDir ? { saveDir: options.saveDir } : {}),
      ...(options.draftStore ? { draftStore: options.draftStore } : {}),
    });
  }
  const trialId = options.trialId ?? `trial-${openingState.hour}-${randomUUID().slice(0, 8)}`;
  const logger = options.logger;
  const campaignId = openingState.campaignId;
  const openingHour = openingState.hour;
  const started = performance.now();
  let currentPhase: TrialPhase | "summary" = "summary";

  const logBase = {
    campaignId,
    gameHour: openingHour,
    trialId,
  };

  try {
    if (openingState.victory) throw new TrialError('CAMPAIGN_ENDED','summary','战役已经结束');
    try {
      verifyFrozenOrders(frozenOrders);
    } catch (error) {
      if (error instanceof OrderError) {
        throw new TrialError("INVALID_ORDERS", "summary", "冻结原令已被修改或已失效");
      }
      throw error;
    }
    if (
      frozenOrders.campaignId !== campaignId ||
      frozenOrders.turn !== openingHour ||
      referee.turn !== openingHour ||
      referee.targetTurn !== openingHour + ROUND_HOURS
    ) {
      throw new TrialError("STALE_OPENING", "summary", "命令或裁判输入与正式期初时钟不一致");
    }

    const window: TimeWindow = { startHour: openingHour, endHour: openingHour + ROUND_HOURS };
    const resolved = resolveTrialRecon(
      openingState,
      frozenOrders,
      openingHour,
      options.reconPublication,
      options.reconConstraints,
    );
    const working = resolved.working;
    const reconciler = resolved.constraints;
    const events: TrialEvent[] = [];

    const runPhase = <P extends TrialPhase>(
      phase: P,
      task: () => PhaseResult<P>["outcome"],
    ): PhaseResult<P> => {
      currentPhase = phase;
      logger?.info("trial.phase.start", {
        ...logBase,
        operation: "trial",
        result: "started",
        phase,
      });
      const phaseStarted = performance.now();
      try {
        const outcome = task();
        const durationMs = performance.now() - phaseStarted;
        const counts: LogSummary =
          phase === "3A"
            ? { shares: (outcome as AirPhaseOutcome).shares.length }
            : phase === "3B"
              ? {
                  movements: (outcome as GroundPhaseOutcome).movements.length,
                  engagements: (outcome as GroundPhaseOutcome).engagements.length,
                }
              : {
                  strikes: (outcome as StrikePhaseOutcome).strikes.length,
                  facilityDamages: (outcome as StrikePhaseOutcome).facilityDamages.length,
                };
        logger?.info("trial.phase.complete", {
          ...logBase,
          operation: "trial",
          result: "ok",
          phase,
          durationMs,
          counts,
        });
        return {
          phase,
          window: { ...window },
          durationMs,
          outcome,
        } as PhaseResult<P>;
      } catch (error) {
        const trialError = asTrialError(error, phase);
        logger?.warn("trial.phase.failed", {
          ...logBase,
          operation: "trial",
          result: "failed",
          phase,
          ...(trialError.conflictPhase ? { conflictPhase: trialError.conflictPhase } : {}),
          durationMs: performance.now() - phaseStarted,
          errorCode: trialError.code,
          counts: { officialStateChanged: false },
        });
        throw trialError;
      }
    };

    logger?.info("trial.started", {
      ...logBase,
      operation: "trial",
      result: "started",
    });

    const phase3A = runPhase("3A", () => {
      const outcome = runAirPhase(referee, working, window, {
        ...(reconciler
          ? {
              reconConsumedEffectiveSorties: reconciler.reconConsumedEffectiveSorties,
              reconShareIds: reconciler.reconShareIds,
            }
          : {}),
      });
      recordAirEvent(events, outcome, window);
      return outcome;
    });
    const shareIndex = new Map<string, FrozenAirShare>();
    for (const share of phase3A.outcome.shares) shareIndex.set(share.shareId, share);

    const phase3B = runPhase("3B", () => {
      const outcome = runGroundPhase(working, referee, window, shareIndex, {
        ...(reconciler?.decisionEffectiveHour !== undefined
          ? { decisionEffectiveHour: reconciler.decisionEffectiveHour }
          : {}),
        ...(reconciler ? { reconOccupancy: reconciler.reconOccupancy } : {}),
      });
      recordGroundEvents(events, outcome);
      logCombatIntel(logger, logBase, outcome);
      return outcome;
    });

    const phase3C = runPhase("3C", () => {
      const outcome = runStrikePhase(working, referee, window, shareIndex, {
        ...(reconciler?.decisionEffectiveHour !== undefined
          ? { decisionEffectiveHour: reconciler.decisionEffectiveHour }
          : {}),
      });
      recordStrikeEvents(events, outcome, window);
      return outcome;
    });

    currentPhase = "summary";
    working.airbases = transitionFacilities(
      working.airbases,
      phase3C.outcome.facilityDamages,
      ROUND_HOURS,
    );
    for (const decision of Object.values(frozenOrders.decisions)) {
      if (decision.kind === "transfer" && decision.transfer) {
        working.commandAssignments[decision.transfer.nodeId] = decision.transfer.toSeat;
      }
    }
    const verdict = determineExit(working,phase3B.outcome.movements);
    if(verdict) working.victory=verdict;
    working.hour = window.endHour;
    enterReinforcements(working, window.endHour);

    const result: TrialResult = {
      trialId,
      campaignId,
      openingHour,
      closingHour: window.endHour,
      window,
      openingDigest: digestOf(openingState),
      ordersDigest: frozenOrders.digest,
      refereeDigest: digestOf(referee),
      ...(options.reconPublication ? { reconDigest: options.reconPublication.signature.digest } : {}),
      phases: [phase3A, phase3B, phase3C],
      candidateState: working,
      events,
    };
    const counts = countSummary(phase3A.outcome, phase3B.outcome, phase3C.outcome);
    logger?.info("trial.complete", {
      ...logBase,
      operation: "trial",
      result: "ok",
      phase: "complete",
      durationMs: performance.now() - started,
      counts,
    });
    return result;
  } catch (error) {
    const trialError = asTrialError(error, currentPhase);
    logger?.warn("trial.failed", {
      ...logBase,
      operation: "trial",
      result: "failed",
      phase: trialError.phase,
      durationMs: performance.now() - started,
      errorCode: trialError.code,
      ...(trialError.conflictPhase ? { conflictPhase: trialError.conflictPhase } : {}),
      counts: { officialStateChanged: false },
      ...(trialError.shareId ? { debug: { shareId: trialError.shareId } } : {}),
    });
    throw trialError;
  }
}
