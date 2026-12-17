import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { loadPublishedCampaign } from "../storage/campaign-store.js";
import {
  commitTrial,
  type CommitDiagnostic,
  type CommitFaultStage,
  type CommitOutcome,
} from "../storage/commit.js";
import {
  freezeOrders,
  type FrozenOrders,
} from "../orders/index.js";
import {
  materializeScenarioOrders,
  type ScenarioRound,
} from "../scenario/index.js";
import {
  runTrial,
} from "../simulation/trial.js";
import {
  signTrial,
  type GmSignature,
  type GmSigner,
} from "../simulation/signing.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { StateResourceBundle } from "../storage/resources.js";

export interface ExecuteRoundOptions {
  saveDir: string;
  round: ScenarioRound;
  logger?: Logger;
  gmSigner?: GmSigner;
  trialId?: string;
  now?: () => string;
  faultInjector?: (stage: CommitFaultStage) => void;
  resources?: StateResourceBundle;
}

export interface ExecuteRoundOutcome {
  frozenOrders: FrozenOrders;
  result: TrialResult;
  signature: GmSignature;
  commit: CommitOutcome;
  diagnostics: CommitDiagnostic[];
}

export function executeScenarioRound(
  options: ExecuteRoundOptions,
): ExecuteRoundOutcome {
  const { saveDir, round, logger } = options;
  const started = performance.now();
  const loaded = loadPublishedCampaign(saveDir, { logger });
  const state = loaded.state;
  if (round.turn !== state.hour) {
    throw new Error(
      `轮次输入时钟 ${round.turn} 与正式期初 ${state.hour} 不一致`,
    );
  }
  const { candidates, confirmations } = materializeScenarioOrders(round, logger);
  const frozenOrders = freezeOrders(
    {
      campaignId: state.campaignId,
      turn: state.hour,
      candidates,
      confirmations,
      tree: state.formations,
      assignments: state.commandAssignments,
    },
    logger,
  );
  const refereeInput: RefereeInput = structuredClone(round.referee);
  const result = runTrial(state, frozenOrders, refereeInput, {
    ...(options.trialId ? { trialId: options.trialId } : {}),
    logger,
  });
  const signer: GmSigner = options.gmSigner ?? { id: "gm-synthetic", role: "gm" };
  const signature = signTrial(result, signer, options.now, logger);
  const commit = commitTrial({
    saveDir,
    result,
    signature,
    frozenOrders,
    refereeInput,
    logger,
    ...(options.faultInjector ? { faultInjector: options.faultInjector } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.resources ? { resources: options.resources } : {}),
  });
  logger?.info("round.completed", {
    operation: "round",
    result: "ok",
    campaignId: state.campaignId,
    gameHour: result.closingHour,
    trialId: result.trialId,
    durationMs: performance.now() - started,
    counts: {
      openingHour: result.openingHour,
      closingHour: result.closingHour,
      historyRecords: commit.pointer.historyPaths.length,
      clockAdvanced: commit.clockAdvanced,
    },
  });
  return {
    frozenOrders,
    result,
    signature,
    commit,
    diagnostics: commit.diagnostics,
  };
}
