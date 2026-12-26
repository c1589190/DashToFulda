import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { LogFields, LogSummary } from "../logging/types.js";
import { TacticUnavailable } from '../tactics/budget.js';
import { ReadinessError } from "../readiness/model.js";
import { OrderError } from "../orders/index.js";
import { R2TravelConflict } from "./r2-scheduled-travel.js";
import { TrialError } from "./errors.js";
import type { AirPhaseOutcome, GroundPhaseOutcome, PhaseResult, StrikePhaseOutcome, TimeWindow, TrialPhase } from "./types.js";

import { AwaitingDice } from './interactive-dice.js';
export function asTrialError(error: unknown, phase: TrialPhase | "summary"): TrialError {
  if (error instanceof AwaitingDice) throw error;
  if (error instanceof TrialError) return error;
  if (error instanceof OrderError) return new TrialError("INVALID_ORDERS", phase, "冻结原令校验失败");
  if (error instanceof R2TravelConflict) return new TrialError("NEEDS_RULING", phase, "战后路线遇到须复核的接触", {
    missing: [error.message, `游戏秒 ${error.second}`, `锁定路段 ${JSON.stringify(error.laneId.slice(0, 128))}`, `行动 ${error.mode}`],
  });
  if (error instanceof TacticUnavailable) return new TrialError('NEEDS_RULING', phase, '战术不可执行，请核对冻结版本的回退授权', {
    missing: [`R2_TACTIC_${error.reason.replace('-', '_').toUpperCase()}`],
  });
  if (error instanceof ReadinessError) return Object.assign(new TrialError("NEEDS_RULING", phase, "请复核 R2 行动资格、通路或战备依据",
    { missing: [/^(?:R2|GROUND)_[A-Z_]+$/.test(error.message) ? error.message : error.code] }), { cause: error });
  return new TrialError("INVALID_REFEREE_INPUT", phase, "试算输入无效");
}

/** 两种旧路径共享阶段边界和诊断，原算法继续作为阶段回调。 */
export function createPhaseRunner(window: TimeWindow, logger: Logger | undefined, fields: LogFields,
  onPhase: (phase: TrialPhase) => void) {
  return function runPhase<P extends TrialPhase>(phase: P, task: () => PhaseResult<P>["outcome"]): PhaseResult<P> {
    onPhase(phase);
    const scope = { ...fields, operation: "trial", phase };
    logger?.info("trial.phase.start", { ...scope, result: "started" });
    const started = performance.now();
    try {
      const outcome = task();
      const durationMs = performance.now() - started;
      const counts: LogSummary = phase === "3A" ? { shares: (outcome as AirPhaseOutcome).shares.length }
        : phase === "3B" ? {
          movements: (outcome as GroundPhaseOutcome).movements.length,
          engagements: (outcome as GroundPhaseOutcome).engagements.length,
        } : {
          strikes: (outcome as StrikePhaseOutcome).strikes.length,
          facilityDamages: (outcome as StrikePhaseOutcome).facilityDamages.length,
        };
      logger?.info("trial.phase.complete", { ...scope, result: "ok", durationMs, counts: { ...fields.counts, ...counts } });
      return { phase, window: { ...window }, durationMs, outcome };
    } catch (error) {
      const trialError = asTrialError(error, phase);
      logger?.warn("trial.phase.failed", {
        ...scope, result: "failed", durationMs: performance.now() - started, errorCode: trialError.code,
        ...(trialError.conflictPhase ? { conflictPhase: trialError.conflictPhase } : {}),
        counts: { ...fields.counts, officialStateChanged: false },
      });
      throw trialError;
    }
  };
}
