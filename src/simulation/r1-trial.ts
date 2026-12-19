import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { LogSummary } from "../logging/types.js";
import type { CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/index.js";
import { OrderError, verifyFrozenOrders } from "../orders/index.js";
import { digestOf } from "../storage/digest.js";
import { runAirPhase, runR1AirPhase } from "./air-phase.js";
import { TrialError } from "./errors.js";
import { transitionFacilities, transitionFacilitiesR1 } from "./facilities.js";
import { runGroundPhase, runR1GroundPhase } from "./ground-phase.js";
import { runStrikePhase } from "./strike-phase.js";
import {
  applyDueR1StrikeLossesUpTo,
  createR1StrikeRuntime,
  runR1StrikePhase,
} from "./r1-strike.js";
import { resolveTrialRecon } from "./trial-recon.js";
import { toGameSeconds, validateTimeInterval } from "./r1-time.js";
import { R1DraftStore, resolveR1Dice } from "./r1-draft-store.js";
import { normalizeExplicitEvents, runR1Replay, type ScheduledR1Event } from "./r1-events.js";
import {
  collectDraftReportEntries,
  normalizeR1Decisions,
  validateActionConditionReports,
} from "./r1-decisions.js";
import { resolveR1Rules } from "./r1-rules.js";
import { ensureR1UnitProfiles } from "./r1-units.js";
import { prepareMobilizationRound } from "../mobilization/prepare.js";
import { prepareReforgerRound } from "../reforger/runtime.js";
import type { MobilizationRoundResult } from "../mobilization/types.js";
import { marchSpeedFactorBySide } from "./r1-supply.js";
import {
  applyReinforcementSchedule,
  assertUnitAvailableAtHour,
  settleR1Round,
} from "./r1-settlement.js";
import { validateRulings } from "./r1-rulings.js";
import type {
  R1DiceRecord,
  R1OrderReceipt,
  R1TrialSummary,
  R1OngoingTask,
} from "./r1-types.js";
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

export interface RunR1TrialOptions {
  trialId?: string;
  logger?: Logger;
  reconPublication?: import("../reconnaissance/index.js").ReconPublication;
  reconConstraints?: import("../reconnaissance/index.js").ReconTrialConstraints;
  saveDir?: string;
  draftStore?: R1DraftStore;
}

function asTrialError(error: unknown, phase: TrialPhase | "summary"): TrialError {
  if (error instanceof TrialError) return error;
  if (error instanceof OrderError) {
    return new TrialError("INVALID_ORDERS", phase, "冻结原令校验失败");
  }
  return new TrialError("INVALID_REFEREE_INPUT", phase, "试算输入无效");
}

function resolveEventDice(
  referee: RefereeInput,
  events: ScheduledR1Event[],
  store: R1DraftStore | undefined,
  base: {
    campaignId: string;
    openingHour: number;
    openingDigest: string;
    rulesDigest: string;
    rulesContentDigest: string;
  },
): { events: ScheduledR1Event[]; dice: R1DiceRecord[] } {
  const dice: R1DiceRecord[] = [];
  const output: ScheduledR1Event[] = [];
  for (const event of events) {
    const raw = event.record;
    const payload = raw.payload ?? {};
    const inputDice =
      (raw as unknown as { dice?: import("./r1-types.js").DicePairInput }).dice ??
      (payload.dice as import("./r1-types.js").DicePairInput | undefined) ??
      referee.dice?.[raw.eventId];
    if (inputDice === undefined) {
      output.push(event);
      continue;
    }
    const purpose =
      (raw as unknown as { dicePurpose?: string }).dicePurpose ??
      (typeof payload.dicePurpose === "string" ? payload.dicePurpose : undefined) ??
      raw.type;
    const record = resolveR1Dice(store, {
      ...base,
      eventId: raw.eventId,
      purpose,
      dice: inputDice,
    });
    dice.push(record);
    output.push({
      ...event,
      record: { ...event.record, dice: record },
    });
  }
  return { events: output, dice };
}

interface OngoingCredential {
  taskId: string;
  unitIds: string[];
  side?: "red" | "blue";
  settledThroughHour: number;
  authorizationVersion?: number;
  kind: string;
}

function collectOngoingCredentials(
  openingState: CampaignState,
  constraints: import("../reconnaissance/index.js").ReconTrialConstraints | undefined,
): OngoingCredential[] {
  const output: OngoingCredential[] = [];
  for (const task of openingState.r1?.ongoingTasks ?? []) {
    output.push({
      taskId: task.taskId,
      unitIds: [...(task.unitIds ?? (task.unitId ? [task.unitId] : []))],
      ...(task.side ? { side: task.side } : {}),
      settledThroughHour: task.settledThroughHour,
      ...(task.authorizationVersion !== undefined
        ? { authorizationVersion: task.authorizationVersion }
        : {}),
      kind: task.kind,
    });
  }
  const reconTasks = [
    ...(openingState.recon?.ongoingTasks ?? []),
    ...(constraints?.ongoingTasks ?? []),
  ];
  const seenRecon = new Set<string>();
  for (const task of reconTasks) {
    if (seenRecon.has(task.taskId)) continue;
    seenRecon.add(task.taskId);
    output.push({
      taskId: task.taskId,
      unitIds: [...task.item.force.unitIds],
      side: task.side,
      settledThroughHour: task.settledThroughHour ?? task.resumeAtHour,
      authorizationVersion: task.authorizationVersion ?? 1,
      kind: "recon",
    });
  }
  return output;
}

function matchCredential(
  credentials: OngoingCredential[],
  input: {
    taskId?: string;
    resumeTaskId?: string;
    unitIds?: string[];
    side?: "red" | "blue";
  },
): OngoingCredential | undefined {
  const requestedId = input.taskId ?? input.resumeTaskId;
  if (requestedId) {
    return credentials.find((item) => item.taskId === requestedId);
  }
  if (input.unitIds && input.unitIds.length > 0) {
    return credentials.find(
      (item) =>
        (!input.side || !item.side || item.side === input.side) &&
        input.unitIds!.some((unitId) => item.unitIds.includes(unitId)),
    );
  }
  return undefined;
}

function actionEarliestForUnits(
  normalized: ReturnType<typeof normalizeR1Decisions>,
  unitIds: string[],
  fallback: number,
): number {
  let matched: number | undefined;
  for (const decision of normalized.decisions) {
    for (const action of decision.actions) {
      const targets = action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : []);
      const relevant =
        unitIds.length > 0
          ? unitIds.some((unitId) => targets.includes(unitId) || decision.units.includes(unitId))
          : false;
      if (!relevant) continue;
      const earliest = normalized.actionEarliest.get(action.actionId) ?? decision.earliestEffectiveHour;
      matched = matched === undefined ? earliest : Math.max(matched, earliest);
    }
  }
  return matched ?? fallback;
}

function validateScheduledEventTiming(
  scheduled: ScheduledR1Event[],
  normalized: ReturnType<typeof normalizeR1Decisions>,
  credentials: OngoingCredential[],
  openingHour: number,
  state: CampaignState,
  actionLookup: Map<string, { decision: import("./r1-types.js").R1DecisionRecord; action: import("../orders/types.js").OrderAction }>,
  extraReports: ReturnType<typeof collectDraftReportEntries>,
): ScheduledR1Event[] {
  return scheduled.map((item) => {
    const record = item.record;
    const actionId = record.actionId;
    if (!actionId) return item;
    const actionInfo = actionLookup.get(actionId);
    if (actionInfo) {
      validateActionConditionReports(
        state,
        actionInfo.decision,
        actionInfo.action,
        record.startHour,
        extraReports,
        record.phase,
      );
    }
    const earliest = normalized.actionEarliest.get(actionId);
    if (earliest === undefined) return item;
    if (toGameSeconds(record.startHour) >= toGameSeconds(earliest)) return item;
    const wantsOngoing = record.ongoing === true || record.alreadyInProgress === true ||
      record.taskId !== undefined || record.resumeTaskId !== undefined;
    if (!wantsOngoing) {
      throw new TrialError(
        "BEFORE_DECISION_EFFECTIVE",
        record.phase,
        `事件 ${record.eventId} 早于决策生效时刻`,
        { details: { eventIds: [record.eventId], earliestEffectiveHour: earliest } },
      );
    }
    const credential = matchCredential(credentials, {
      ...(record.taskId ? { taskId: record.taskId } : {}),
      ...(record.resumeTaskId ? { resumeTaskId: record.resumeTaskId } : {}),
      unitIds: record.participants?.flatMap((p) => p.unitIds ?? []) ?? [],
    });
    if (!credential) {
      throw new TrialError(
        "BEFORE_DECISION_EFFECTIVE",
        record.phase,
        `事件 ${record.eventId} 缺少期初持续任务凭据`,
        {
          details: {
            eventIds: [record.eventId],
            reason: "missing-ongoing-evidence",
            earliestEffectiveHour: earliest,
          },
        },
      );
    }
    const clamped = Math.max(record.startHour, credential.settledThroughHour, openingHour);
    if (clamped >= record.endHour) return item;
    const effective = Math.max(record.effectiveHour, clamped);
    return {
      ...item,
      record: {
        ...record,
        startHour: clamped,
        effectiveHour: effective,
        taskId: credential.taskId,
        authorizationVersion: credential.authorizationVersion ?? record.authorizationVersion,
      },
    };
  });
}

function validateDomainTiming(
  refereeInput: RefereeInput,
  normalized: ReturnType<typeof normalizeR1Decisions>,
  credentials: OngoingCredential[],
  window: TimeWindow,
  openingHour: number,
  fallbackEarliest: number,
  state: CampaignState,
  actionLookup: Map<string, { decision: import("./r1-types.js").R1DecisionRecord; action: import("../orders/types.js").OrderAction }>,
  extraReports: ReturnType<typeof collectDraftReportEntries>,
): void {
  const check = (
    phase: "3B" | "3C",
    item: {
      actionId?: string;
      taskId?: string;
      ongoing?: boolean;
      alreadyInProgress?: boolean;
      startHour: number;
      endHour: number;
      unitIds: string[];
      side?: "red" | "blue";
    },
  ): void => {
    validateTimeInterval(item.startHour, item.endHour, window, phase);
    for (const unitId of item.unitIds) {
      assertUnitAvailableAtHour(state, unitId, item.startHour, phase);
    }
    if (item.actionId) {
      const actionInfo = actionLookup.get(item.actionId);
      if (actionInfo) {
        validateActionConditionReports(
          state,
          actionInfo.decision,
          actionInfo.action,
          item.startHour,
          extraReports,
          phase,
        );
      }
    }
    const earliest =
      (item.actionId ? normalized.actionEarliest.get(item.actionId) : undefined) ??
      actionEarliestForUnits(normalized, item.unitIds, fallbackEarliest);
    if (toGameSeconds(item.startHour) >= toGameSeconds(earliest)) return;
    const wantsOngoing = item.ongoing === true || item.alreadyInProgress === true || item.taskId !== undefined;
    if (!wantsOngoing) {
      throw new TrialError("BEFORE_DECISION_EFFECTIVE", phase, "新命令不得早于决策生效时刻", {
        details: { earliestEffectiveHour: earliest },
      });
    }
    const credential = matchCredential(credentials, {
      ...(item.taskId ? { taskId: item.taskId } : {}),
      unitIds: item.unitIds,
      ...(item.side ? { side: item.side } : {}),
    });
    if (!credential) {
      throw new TrialError(
        "BEFORE_DECISION_EFFECTIVE",
        phase,
        "持续任务缺少期初匹配凭据",
        { details: { reason: "missing-ongoing-evidence", earliestEffectiveHour: earliest } },
      );
    }
    const clamped = Math.max(item.startHour, credential.settledThroughHour, openingHour);
    if (clamped >= item.endHour) {
      throw new TrialError("INVALID_TIME_WINDOW", phase, "续办任务剩余时段无效");
    }
    item.startHour = clamped;
  };

  for (const movement of refereeInput.ground.movements ?? []) {
    check("3B", {
      ...(movement.actionId ? { actionId: movement.actionId } : {}),
      ...(movement.taskId ? { taskId: movement.taskId } : {}),
      ongoing: movement.ongoing,
      alreadyInProgress: movement.alreadyInProgress,
      startHour: movement.startHour,
      endHour: movement.endHour,
      unitIds: [movement.unitId],
    });
  }
  for (const engagement of refereeInput.ground.engagements ?? []) {
    check("3B", {
      ...(engagement.actionId ? { actionId: engagement.actionId } : {}),
      ...(engagement.taskId ? { taskId: engagement.taskId } : {}),
      ongoing: engagement.ongoing,
      alreadyInProgress: engagement.alreadyInProgress,
      startHour: engagement.startHour,
      endHour: engagement.endHour,
      unitIds: [engagement.attackerUnit, engagement.defenderUnit],
      side: refereeInput.ground.engagements?.find((e) => e === engagement)?.side,
    } as never);
  }
  for (const strike of refereeInput.strikes ?? []) {
    check("3C", {
      ...(strike.actionId ? { actionId: strike.actionId } : {}),
      ...(strike.taskId ? { taskId: strike.taskId } : {}),
      ongoing: strike.ongoing,
      alreadyInProgress: strike.alreadyInProgress,
      startHour: strike.startHour,
      endHour: strike.endHour,
      unitIds: [],
      side: strike.side,
    });
  }
}

export function runR1Trial(
  openingState: CampaignState,
  frozenOrders: FrozenOrders,
  referee: RefereeInput,
  options: RunR1TrialOptions = {},
): TrialResult {
  const trialId = options.trialId ?? `trial-${openingState.hour}-${Math.random().toString(16).slice(2, 10)}`;
  const logger = options.logger;
  const campaignId = openingState.campaignId;
  const openingHour = openingState.hour;
  const started = performance.now();
  const logBase = { campaignId, gameHour: openingHour, trialId };
  let currentPhase: TrialPhase | "summary" = "summary";

  try {
    if (openingState.victory) {
      throw new TrialError("CAMPAIGN_ENDED", "summary", "战役已经结束");
    }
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
      referee.targetTurn !== openingHour + 4
    ) {
      throw new TrialError("STALE_OPENING", "summary", "命令或裁判输入与正式期初时钟不一致");
    }
    const window: TimeWindow = { startHour: openingHour, endHour: openingHour + 4 };
    const rules = resolveR1Rules(referee);
    const store = options.draftStore ?? (options.saveDir ? new R1DraftStore(options.saveDir) : undefined);
    if (store) {
      store.ensureRulesBinding(campaignId, openingHour, rules.digest, rules.contentDigest);
    }
    const resolved = resolveTrialRecon(
      openingState,
      frozenOrders,
      openingHour,
      options.reconPublication,
      options.reconConstraints,
    );
    const working = resolved.working;
    const constraints = resolved.constraints;
    ensureR1UnitProfiles(working, rules.rules, referee);
    applyReinforcementSchedule(working, referee);
    const mobilizationRuntime = prepareMobilizationRound(
      working,
      referee as unknown as Record<string, unknown>,
      window,
      { ...(logger ? { logger } : {}), trialId, phase: "summary" },
    );

    logger?.info("trial.started", {
      ...logBase,
      operation: "trial",
      result: "started",
    });

    const worksheet = referee.r1 ?? {};
    const rulings = validateRulings(worksheet.rulings ?? referee.rulings ?? []);
    const decisionContext = {
      openingHour,
      window,
      ...(options.reconPublication?.result.deadlineHour !== undefined
        ? { reconDeadlineHour: options.reconPublication.result.deadlineHour }
        : {}),
      ...(constraints?.decisionEffectiveHour !== undefined
        ? { reconDecisionEffectiveHour: constraints.decisionEffectiveHour }
        : {}),
    };
    const normalizedDecisions = normalizeR1Decisions(frozenOrders, working, decisionContext);
    const receipts: Map<string, R1OrderReceipt> = normalizedDecisions.receipts;

    const rawEvents = worksheet.events ?? referee.events ?? [];
    const reforgerExtraEvents = [
      ...(Array.isArray(worksheet.depotDamage)
        ? worksheet.depotDamage.map((item) => ({ ...(item as Record<string, unknown>), type: "depotDamage" }))
        : []),
      ...(Array.isArray(worksheet.alliedDraw)
        ? worksheet.alliedDraw.map((item) => ({ ...(item as Record<string, unknown>), type: "alliedDraw" }))
        : []),
      ...(Array.isArray(worksheet.reforgerEvents) ? worksheet.reforgerEvents : []),
    ];
    let scheduled = normalizeExplicitEvents(
      [...rawEvents, ...reforgerExtraEvents] as typeof rawEvents,
      openingHour,
      window,
    );
    const openingDigest = digestOf(openingState);
    const resolvedDice = resolveEventDice(referee, scheduled, store, {
      campaignId,
      openingHour,
      openingDigest,
      rulesDigest: rules.digest,
      rulesContentDigest: rules.contentDigest,
    });
    scheduled = resolvedDice.events;
    const diceRecords = resolvedDice.dice;

    const credentials = collectOngoingCredentials(openingState, constraints);
    const actionLookup = new Map<
      string,
      { decision: import("./r1-types.js").R1DecisionRecord; action: import("../orders/types.js").OrderAction }
    >();
    for (const decision of normalizedDecisions.decisions) {
      for (const action of decision.actions) {
        actionLookup.set(action.actionId, { decision, action });
      }
    }
    const extraReports = collectDraftReportEntries(referee, working.formations);
    scheduled = validateScheduledEventTiming(
      scheduled,
      normalizedDecisions,
      credentials,
      openingHour,
      working,
      actionLookup,
      extraReports,
    );
    const domainReferee = structuredClone(referee);
    validateDomainTiming(
      domainReferee,
      normalizedDecisions,
      credentials,
      window,
      openingHour,
      constraints?.decisionEffectiveHour ?? openingHour,
      working,
      actionLookup,
      extraReports,
    );
    const reforgerRuntime = prepareReforgerRound(working, domainReferee, window, {
      ...(logger ? { logger } : {}),
      trialId,
      phase: "summary",
      frozenOrders,
      actionLookup,
      rulings,
      scheduled,
    });
    const replay = runR1Replay(working, openingHour, window, scheduled, {
      receipts,
      rulings,
      ...(mobilizationRuntime || reforgerRuntime
        ? {
            beforeEvent: (context) => {
              reforgerRuntime?.applyForReplayEvent(
                context.state,
                context.event.effectiveHour,
                "summary",
              );
              mobilizationRuntime?.applyForReplayEvent(
                context.state,
                context.event.effectiveHour,
                "summary",
              );
            },
          }
        : {}),
    });
    const stateAfterReplay = replay.state;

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
        return { phase, window: { ...window }, durationMs, outcome } as PhaseResult<P>;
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

    const airInput = domainReferee.air;
    const useR1Air =
      airInput.cards !== undefined ||
      airInput.capCommitments !== undefined ||
      airInput.noFormalAirAction !== undefined ||
      airInput.initialSituation !== undefined ||
      airInput.adjudication === undefined ||
      stateAfterReplay.r1?.airCards !== undefined;
    const phase3A = runPhase("3A", () => {
      let outcome: AirPhaseOutcome;
      if (useR1Air) {
        const airDiceInput =
          airInput.superiorityDice ??
          (referee.dice
            ? {
                ...(referee.dice["air:fulda"] ? { fulda: referee.dice["air:fulda"] } : {}),
                ...(referee.dice["air:northag"] ? { northag: referee.dice["air:northag"] } : {}),
                ...(referee.dice["air:south"] ? { south: referee.dice["air:south"] } : {}),
              }
            : undefined);
        outcome = runR1AirPhase(domainReferee, stateAfterReplay, window, {
          ...(constraints?.decisionEffectiveHour !== undefined
            ? { decisionEffectiveHour: constraints.decisionEffectiveHour } : {}),
          ...(constraints
            ? {
                reconConsumedEffectiveSorties: constraints.reconConsumedEffectiveSorties,
                reconShareIds: constraints.reconShareIds,
              }
            : {}),
          ...(options.reconPublication
            ? {
                reconAirUse: options.reconPublication.result.resourceSummary.airUse.map((use) => ({
                  ...(use.taskId ? { taskId: use.taskId } : {}),
                  side: use.side,
                  ...(use.shareId ? { shareId: use.shareId } : {}),
                  baseId: use.baseId,
                  effectiveSorties: use.effectiveSorties,
                })),
              }
            : {}),
          ...(airDiceInput ? { dice: airDiceInput } : {}),
          openingDigest,
          resolveDice: (theater, inputDice) => {
            const fallback = referee.dice?.[`air:${theater}`] ?? referee.dice?.["air-superiority"];
            return resolveR1Dice(store, {
              campaignId,
              openingHour,
              openingDigest,
              rulesDigest: rules.digest,
              rulesContentDigest: rules.contentDigest,
              eventId: `3A:${theater}:air-superiority`,
              purpose: "air-superiority",
              ...(inputDice !== undefined
                ? { dice: inputDice }
                : fallback !== undefined
                  ? { dice: fallback }
                  : {}),
            });
          },
        });
        if (outcome.superiorityDice) {
          for (const record of Object.values(outcome.superiorityDice)) {
            if (record && !diceRecords.some((item) => item.key === record.key)) {
              diceRecords.push(record);
            }
          }
        }
      } else {
        outcome = runAirPhase(domainReferee, stateAfterReplay, window, {
          ...(constraints
            ? {
                reconConsumedEffectiveSorties: constraints.reconConsumedEffectiveSorties,
                reconShareIds: constraints.reconShareIds,
              }
            : {}),
        });
      }
      events.push({
        type: "air",
        phase: "3A",
        startHour: window.startHour,
        endHour: window.endHour,
        summary: {
          superiorityFulda: outcome.superiority.fulda,
          superiorityNorthag: outcome.superiority.northag,
          redBalance: outcome.balance.red,
          blueBalance: outcome.balance.blue,
        },
      });
      return outcome;
    });
    const shareIndex = new Map<string, FrozenAirShare>();
    for (const share of phase3A.outcome.shares) shareIndex.set(share.shareId, share);
    const groundSpeedFactors = phase3A.outcome.airSituation
      ? marchSpeedFactorBySide(phase3A.outcome.airSituation, rules.rules)
      : { red: 1, blue: 1 };

    const strikeRuntime = createR1StrikeRuntime();
    const phase3B = runPhase("3B", () => {
      const outcome = runR1GroundPhase(stateAfterReplay, domainReferee, window, shareIndex, {
        ...(constraints?.decisionEffectiveHour !== undefined
          ? { decisionEffectiveHour: constraints.decisionEffectiveHour }
          : {}),
        ...(constraints ? { reconOccupancy: constraints.reconOccupancy } : {}),
      }, {
        receipts,
        strategicSpeedFactorBySide: groundSpeedFactors,
        beforeAction: (state, hour) => {
          reforgerRuntime?.applyDueUpTo(state, hour, "3B");
          mobilizationRuntime?.applyDueUpTo(state, hour, "3B");
        },
        beforeEngagement: (snapshot, engagement) => {
          applyDueR1StrikeLossesUpTo(
            snapshot,
            domainReferee,
            window,
            rules.rules,
            strikeRuntime,
            engagement.startHour,
            reforgerRuntime
              ? (state, _strike, hour) => {
                  reforgerRuntime.applyDueUpTo(state, hour, "3B");
                  mobilizationRuntime?.applyDueUpTo(state, hour, "3B");
                }
              : undefined,
          );
          reforgerRuntime?.applyDueUpTo(snapshot, engagement.startHour, "3B");
          mobilizationRuntime?.applyDueUpTo(snapshot, engagement.startHour, "3B");
        },
        resolveDice: (eventId, purpose, inputDice) => {
          const fallback =
            inputDice ??
            referee.dice?.[eventId] ??
            referee.dice?.[`engagement:${eventId}`] ??
            referee.dice?.[purpose];
          return resolveR1Dice(store, {
            campaignId,
            openingHour,
            openingDigest,
            rulesDigest: rules.digest,
            rulesContentDigest: rules.contentDigest,
            eventId,
            purpose,
            ...(fallback !== undefined ? { dice: fallback } : {}),
          });
        },
      });
      for (const movement of outcome.movements) {
        events.push({
          type: "movement",
          phase: "3B",
          startHour: movement.startHour,
          endHour: movement.endHour,
          summary: { unitId: movement.unitId, toLon: movement.to.lon, toLat: movement.to.lat },
        });
      }
      for (const engagement of outcome.engagements) {
        events.push({
          type: "engagement",
          phase: "3B",
          startHour: engagement.startHour,
          endHour: engagement.endHour,
          summary: {
            engagementId: engagement.id,
            theater: engagement.theater,
            shareCount: engagement.shareIds.length,
          },
        });
      }
      for (const contact of outcome.contactEvents ?? []) {
        events.push({
          type: "movement",
          phase: "3B",
          startHour: contact.startHour,
          endHour: contact.endHour,
          summary: {
            contactEventId: contact.eventId,
            red: contact.red,
            blue: contact.blue,
            minDistanceKm: contact.minDistanceKm,
          },
        });
      }
      return outcome;
    });

    for (const engagement of phase3B.outcome.engagements) {
      if (engagement.dice && !diceRecords.some((item) => item.key === engagement.dice!.key)) {
        diceRecords.push(engagement.dice);
      }
    }

    const phase3C = runPhase("3C", () => {
      const outcome = runR1StrikePhase(
        stateAfterReplay,
        domainReferee,
        window,
        shareIndex,
        {
          ...(constraints?.decisionEffectiveHour !== undefined
            ? { decisionEffectiveHour: constraints.decisionEffectiveHour }
            : {}),
        },
        {
          rules: rules.rules,
          runtime: strikeRuntime,
          receipts,
          ...(phase3A.outcome.interceptions
            ? { prelistedInterceptions: phase3A.outcome.interceptions }
            : {}),
          ...(mobilizationRuntime || reforgerRuntime
            ? {
                beforeStrike: (state, _strike, hour) => {
                  reforgerRuntime?.applyDueUpTo(state, hour, "3C");
                  mobilizationRuntime?.applyDueUpTo(state, hour, "3C");
                },
              }
            : {}),
        },
      );
      for (const damage of outcome.facilityDamages) {
        events.push({
          type: "facility",
          phase: "3C",
          startHour: window.startHour,
          endHour: window.endHour,
          summary: {
            airbaseId: damage.airbaseId,
            status: damage.status,
            repairHours: damage.repairHours,
          },
        });
      }
      return outcome;
    });

    currentPhase = "summary";
    const finalState = stateAfterReplay;
    const mobilizationResult: MobilizationRoundResult | undefined = mobilizationRuntime?.finalize(
      finalState,
      window.endHour,
      "summary",
    );
    const reforgerResult = reforgerRuntime?.finalize(finalState, window.endHour, "summary");
    finalState.airbases = transitionFacilitiesR1(
      openingState.airbases,
      finalState.airbases,
      phase3C.outcome.facilityDamages,
      window.endHour - window.startHour,
      rules.rules,
    );
    for (const decision of normalizedDecisions.decisions) {
      if (decision.transfer) {
        finalState.commandAssignments[decision.transfer.nodeId] = decision.transfer.toSeat;
      }
    }
    finalState.hour = window.endHour;
    const airOutcome = phase3A.outcome;
    if (airOutcome.allocations && airOutcome.shares) {
      const shareById = new Map(airOutcome.shares.map((share) => [share.shareId, share]));
      const releasedBySide: Record<"red" | "blue", number> = { red: 0, blue: 0 };
      for (const allocation of airOutcome.allocations) {
        const share = shareById.get(allocation.shareId);
        if (!share) continue;
        if (allocation.mission === "cap") {
          allocation.status = share.consumed ? "executed" : allocation.status ?? "reserved";
          continue;
        }
        if (share.status === "released") {
          allocation.status = "released";
          allocation.executedSorties = 0;
          allocation.releasedSorties = allocation.effectiveSorties;
          releasedBySide[allocation.side] += allocation.effectiveSorties;
        } else if (share.consumed) {
          const executed = share.executedSorties ?? share.effectiveSorties;
          const released = Math.max(0, allocation.effectiveSorties - executed);
          allocation.status = "executed";
          allocation.executedSorties = executed;
          allocation.releasedSorties = released;
          allocation.consumedPhase = share.consumedPhase;
          if (released > 0) releasedBySide[allocation.side] += released;
        } else {
          allocation.status = allocation.status ?? "reserved";
        }
      }
      for (const side of ["red", "blue"] as const) {
        if (releasedBySide[side] > 0) {
          airOutcome.allocatedEffectiveSorties[side] -= releasedBySide[side];
          airOutcome.balance[side] += releasedBySide[side];
        }
      }
    }
    finalState.r1 = {
      ...(finalState.r1 ?? { schemaVersion: 1 }),
      schemaVersion: 1,
      rulesVersion: rules.version,
      rulesDigest: rules.digest,
      ...(airOutcome.airSituation ? { airSituation: structuredClone(airOutcome.airSituation) } : {}),
      ...(airOutcome.cards
        ? {
            airCards: {
              cards: airOutcome.cards.map((card) => ({
                cardId: card.cardId,
                side: card.side,
                baseId: card.baseId,
                maxSorties: card.maxSorties,
                strengthPercent: card.strengthPercent,
                baseRate: card.baseRate,
                weatherMultiplier: card.weatherMultiplier,
                openingCoefficient: card.openingCoefficient,
                capacity: card.capacity,
                reconConsumed: card.reconConsumed,
                remainingCapacity: card.remainingCapacity,
                capReserved: card.capReserved,
                taskBaseAllocated: card.taskBaseAllocated,
                unallocatedBase: card.unallocatedBase,
                unallocatedEffective: card.unallocatedEffective,
              })),
            },
          }
        : {}),
    };

    finishReceipts(receipts, replay.events, replay.effects);

    const baseAuditLog: R1TrialSummary["auditLog"] = [
      {
        type: "trial-summary",
        phase: "summary",
        hour: window.endHour,
        shares: phase3A.outcome.shares.length,
        movements: phase3B.outcome.movements.length,
        engagements: phase3B.outcome.engagements.length,
        strikes: phase3C.outcome.strikes.length,
        events: replay.events.length,
        effects: replay.effects.length,
      },
    ];
    const settlement = settleR1Round({
      state: finalState,
      openingState,
      referee: domainReferee,
      rules: rules.rules,
      window,
      airOutcome: phase3A.outcome,
      groundOutcome: phase3B.outcome,
      strikeOutcome: phase3C.outcome,
      receipts,
      rulings: rulings as unknown as Array<Record<string, unknown>>,
      auditLog: baseAuditLog,
      ...(mobilizationResult ? { mobilization: mobilizationResult } : {}),
      ...(reforgerResult ? { reforger: reforgerResult } : {}),
    });
    const auditLog = settlement.auditLog;
    const r1: R1TrialSummary = {
      rulesVersion: rules.version,
      rulesDigest: rules.digest,
      rulesContentDigest: rules.contentDigest,
      ...(mobilizationResult ? { mobilization: mobilizationResult } : {}),
      ...(reforgerResult ? { reforger: reforgerResult } : {}),
      decisions: normalizedDecisions.decisions,
      rulings,
      events: replay.events,
      effects: replay.effects,
      receipts: [...receipts.values()],
      dice: diceRecords,
      auditLog,
      news: settlement.news,
      reports: settlement.reports,
      settlement,
      seatProjections: settlement.seatProjections,
      ...(airOutcome.airSituation
        ? {
            airSituation: structuredClone(airOutcome.airSituation),
            airLedger: {
              allocations: structuredClone(airOutcome.allocations ?? []),
              cards: structuredClone(airOutcome.cards ?? []),
              openingAvailableSorties: airOutcome.openingAvailableSorties,
              reconConsumedSorties: airOutcome.reconConsumedSorties,
              availableSorties: airOutcome.availableSorties,
              allocatedEffectiveSorties: airOutcome.allocatedEffectiveSorties,
              balance: airOutcome.balance,
              openingCoefficients: airOutcome.openingCoefficients,
              superiorityTiers: airOutcome.superiorityTiers,
              supportCoefficients: airOutcome.supportCoefficients,
              noFormalAirAction: airOutcome.noFormalAirAction,
            },
          }
        : {}),
      strike: {
        strikes: phase3C.outcome.strikes,
        facilityDamages: phase3C.outcome.facilityDamages,
        consumedShareIds: phase3C.outcome.consumedShareIds,
        releasedShareIds: phase3C.outcome.releasedShareIds ?? [],
        interceptions: phase3C.outcome.interceptions ?? [],
        airLosses: phase3C.outcome.airLosses ?? [],
        parkedLosses: phase3C.outcome.parkedLosses ?? [],
        unitLosses: phase3C.outcome.unitLosses ?? [],
        depotDamages: phase3C.outcome.depotDamages ?? [],
      },
      ground: {
        movements: phase3B.outcome.movements,
        contactEvents: phase3B.outcome.contactEvents ?? [],
        contacts: phase3B.outcome.contactCandidates ?? [],
        engagements: phase3B.outcome.engagements,
        losses: phase3B.outcome.losses,
        consumedShareIds: phase3B.outcome.consumedShareIds,
        bridges: finalState.r1?.bridges ?? {},
        ongoingTasks: finalState.r1?.ongoingTasks ?? [],
      },
      replay: {
        order: replay.events.map((event) => event.eventId),
        conflicts: [],
        dependencies: Object.fromEntries(
          replay.events.map((event) => [event.eventId, [...event.dependencies]]),
        ),
        stats: {
          events: replay.events.length,
          effects: replay.effects.length,
          receipts: receipts.size,
          dice: diceRecords.length,
        },
      },
    };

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
      candidateState: finalState,
      events,
      rulesVersion: rules.version,
      rulesDigest: rules.digest,
      r1,
    };
    logger?.info("trial.complete", {
      ...logBase,
      operation: "trial",
      result: "ok",
      phase: "complete",
      durationMs: performance.now() - started,
      counts: {
        shares: phase3A.outcome.shares.length,
        movements: phase3B.outcome.movements.length,
        engagements: phase3B.outcome.engagements.length,
        strikes: phase3C.outcome.strikes.length,
        facilityDamages: phase3C.outcome.facilityDamages.length,
        consumedShares: phase3B.outcome.consumedShareIds.length + phase3C.outcome.consumedShareIds.length,
        events: replay.events.length,
        effects: replay.effects.length,
        receipts: receipts.size,
        ...(reforgerResult ? { reforgerEvents: reforgerResult.totals.events } : {}),
      } as LogSummary,
    });
    return result;
  } catch (error) {
    const trialError = asTrialError(error, currentPhase as TrialPhase | "summary");
    logger?.warn("trial.failed", {
      ...logBase,
      operation: "trial",
      result: "failed",
      phase: trialError.phase,
      durationMs: performance.now() - started,
      errorCode: trialError.code,
      ...(trialError.conflictPhase ? { conflictPhase: trialError.conflictPhase } : {}),
      counts: { officialStateChanged: false },
      ...(trialError.missing ? { debug: { missingCount: trialError.missing.length } } : {}),
    });
    throw trialError;
  }
}

function finishReceipts(
  receipts: Map<string, R1OrderReceipt>,
  events: import("./r1-types.js").R1EventRecord[],
  effects: import("./r1-types.js").R1EffectRecord[],
): void {
  for (const receipt of receipts.values()) {
    if (receipt.sourceActionType === "hold") {
      receipt.status = "executed";
      receipt.reason = "hold";
      continue;
    }
    const relatedEvents = events.filter((event) => event.actionId === receipt.actionId);
    if (relatedEvents.length === 0) {
      if (receipt.eventIds.length === 0 && receipt.status === "executed") {
        receipt.status = "not-executed";
        receipt.reason = receipt.reason ?? "no-adjudicated-event";
      }
      continue;
    }
    for (const event of relatedEvents) {
      if (!receipt.eventIds.includes(event.eventId)) receipt.eventIds.push(event.eventId);
    }
    const statuses = relatedEvents.map((event) => event.status ?? (event.payload?.receiptStatus as string | undefined));
    if (statuses.includes("partial")) receipt.status = "partial";
    else if (statuses.includes("in-progress")) receipt.status = "in-progress";
    else if (statuses.includes("not-executed")) {
      receipt.status = "not-executed";
      receipt.reason = "event-not-executed";
    } else receipt.status = "executed";
    const relatedEffects = effects.filter((effect) => receipt.eventIds.includes(effect.eventId));
    if (relatedEffects.length > 0) {
      receipt.effectIds = relatedEffects.map((effect) => effect.effectId);
    }
  }
}
