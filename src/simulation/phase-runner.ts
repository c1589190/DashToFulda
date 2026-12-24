import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { LogFields, LogSummary } from "../logging/types.js";
import { OrderError } from "../orders/index.js";
import { TrialError } from "./errors.js";
import type { AirPhaseOutcome, GroundPhaseOutcome, PhaseResult, StrikePhaseOutcome, TimeWindow, TrialPhase } from "./types.js";

export function asTrialError(error: unknown, phase: TrialPhase | "summary"): TrialError {
  if (error instanceof TrialError) return error;
  if (error instanceof OrderError) return new TrialError("INVALID_ORDERS", phase, "冻结原令校验失败");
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
