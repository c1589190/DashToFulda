import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { TrialError } from "../simulation/errors.js";

export interface MobilizationOptions {
  logger?: Logger;
  trialId?: string;
  phase?: string;
  planVersion?: string;
}

export function logFailure(logger: Logger | undefined, error: unknown, options: MobilizationOptions, started: number): void {
  if (!(error instanceof TrialError)) return;
  logger?.warn("mobilization.failed", {
    operation: "mobilization",
    result: "failed",
    ...(options.phase ? { phase: options.phase } : {}),
    ...(options.trialId ? { trialId: options.trialId } : {}),
    durationMs: performance.now() - started,
    errorCode: error.code,
    counts: { officialStateChanged: false },
  });
}
