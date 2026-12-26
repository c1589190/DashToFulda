import { determineExit, determineControl } from './victory.js';
import { enterReinforcements } from './reinforcement-entry.js';
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import { OrderError, verifyFrozenOrders, type FrozenOrders } from "../orders/index.js";
import { digestOf } from "../storage/digest.js";
import { runAirPhase } from "./air-phase.js";
import { TrialError } from "./errors.js";
import { transitionFacilities } from "./facilities.js";
import { runGroundPhase } from "./ground-phase.js";
import { runStrikePhase } from "./strike-phase.js";
import { resolveTrialRecon } from "./trial-recon.js";
import { approvedShares } from "../orders/air-orders.js";
import { campaignAdjudications } from "./r2-campaign-adjudication.js";
import { campaignReplayDecisions, type R2CampaignReplaySource } from "./r2-campaign-replay.js";
import { groundR2, type R2TrialSummary } from "./r2-ground-phase.js";
import { computeResultDigest, markVerifiedR2Trial } from "./signing.js";
import { runR1Trial } from "./r1-trial.js";
import { safeCombatLogBinding, selectCombatRules } from "./combat-selection.js";
import { asTrialError, createPhaseRunner } from "./phase-runner.js";
import { logCombatIntel, recordAirEvent, recordGroundEvents, recordStrikeEvents } from "./trial-events.js";
import type {
  ReconPublication,
  ReconTrialConstraints,
} from "../reconnaissance/index.js";
import type {
  AirPhaseOutcome,
  FrozenAirShare,
  GroundPhaseOutcome,
  RefereeInput,
  StrikePhaseOutcome,
  TimeWindow,
  TrialEvent,
  TrialPhase,
  TrialResult,
} from "./types.js";

export const ROUND_HOURS = 4;

export interface RunTrialOptions {
  dice?: import('./interactive-dice.js').DiceGate;
  trialId?: string;
  logger?: Logger;
  /** 已发布且经 GM 签署的本轮前置侦察节点。 */
  reconPublication?: ReconPublication;
  /** 没有新一轮侦察时继承的跨轮在途占用。 */
  reconConstraints?: ReconTrialConstraints;
  /** 存档目录：R1 私有工作稿与规则摘要绑定使用。 */
  saveDir?: string;
  /** 只读预演可解析规则资源，不建立原骰或裁判草稿。 */
  resourceRoot?: string;
  draftStore?: import("./r1-draft-store.js").R1DraftStore;
  /** 独立审签重算或只读预演不得补造骰稿。 */
  r2ReviewOnly?: boolean;
  r2ReplaySource?: R2CampaignReplaySource;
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
  const trialId = options.trialId ?? `trial-${openingState.hour}-${randomUUID().slice(0, 8)}`;
  let selected;
  try {
    selected = selectCombatRules(openingState, referee, options.resourceRoot ?? options.saveDir);
  } catch (error) {
    const failure = asTrialError(error, "summary");
    options.logger?.warn("trial.failed", {
      operation: "trial", result: "failed", phase: "summary", trialId,
      campaignId: openingState.campaignId, gameHour: openingState.hour,
      errorCode: failure.code, counts: {
        officialStateChanged: false,
        ...safeCombatLogBinding(openingState),
      },
    });
    throw failure;
  }
  if (selected.version === "R1") {
    return runR1Trial(openingState, frozenOrders, referee, {
      ...options, trialId, ...(selected.audit ? { combatAdjudication: selected.audit } : {}),
    });
  }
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
    let working = resolved.working;
    if (selected.r2 && !options.reconPublication) throw new TrialError("RECON_VERSION_MISMATCH", "summary", "R2 试算必须绑定已发布前置侦察节点");
    const reconciler = resolved.constraints;
    const events: TrialEvent[] = [];

    const runPhase = createPhaseRunner(window, logger, {
      ...logBase,
      ...(selected.audit ? { counts: { rulesVersion: selected.audit.version, rulesDigest: selected.audit.manifestDigest } } : {}),
    }, phase => { currentPhase = phase; });

    logger?.info("trial.started", {
      ...logBase,
      operation: "trial",
      result: "started",
    });

    const phase3A = runPhase("3A", () => {
      const airReferee = selected.r2 ? { ...referee, air: { ...referee.air, shares: approvedShares(frozenOrders) } } : referee;
      const outcome = runAirPhase(airReferee, working, window, {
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

    let r2: R2TrialSummary | undefined;
    const phase3B = runPhase("3B", () => {
      if (selected.r2) {
        if (referee.r2Replay && !options.r2ReplaySource) throw new TrialError("INVALID_REFEREE_INPUT", "3B", "重推选择必须绑定已核对的来源节点");
        const replay = options.r2ReplaySource && campaignReplayDecisions(options.r2ReplaySource, referee.r2Replay, frozenOrders);
        const settled = groundR2((options.saveDir ?? options.resourceRoot)!, working, frozenOrders, window, selected.r2, shareIndex,
          reconciler, options.r2ReviewOnly === true || !options.saveDir, options.r2ReplaySource?.draftWorkspace, replay, campaignAdjudications(referee.r2Adjudications),options.dice);
        working = settled.state;
        r2 = settled.summary;
        recordGroundEvents(events, settled.outcome);
        return settled.outcome;
      }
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
    const verdict = selected.r2?.cityControl ? determineControl(working, selected.r2.cityControl, window.endHour, !!selected.r2.groundFronts)
      : determineExit(working,phase3B.outcome.movements);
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
      ...(selected.audit ? { combatAdjudication: selected.audit } : {}),
      ...(r2 ? { r2, rulesVersion: "R2", rulesDigest: referee.rulesDigest } : {}),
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

/** 首次签署和正式写入各自从期初、原令和已发布侦察重算，不生成新骰稿。 */
export function verifyR2Trial(saveDir: string, opening: CampaignState, frozen: FrozenOrders, referee: RefereeInput,
  candidate: TrialResult, publication?: ReconPublication, r2ReplaySource?: R2CampaignReplaySource) {
  if (candidate.rulesVersion !== "R2") return;
  const expected = runTrial(opening, frozen, referee, { saveDir, r2ReviewOnly: true, reconPublication: publication, trialId: candidate.trialId, r2ReplaySource });
  if (computeResultDigest(expected) !== computeResultDigest(candidate)) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "R2 审签复算与候选执行记录不符");
  }
  markVerifiedR2Trial(candidate);
}
