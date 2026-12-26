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
  loadPublishedRecon,
  publishReconResult,
  type ReconFaultStage,
} from "../storage/recon-store.js";
import { digestOf } from "../storage/digest.js";
import {
  freezeOrders,
  type FrozenOrders,
} from "../orders/index.js";
import {
  materializeScenarioOrders,
  materializeScenarioReconOrders,
  type ScenarioRound,
} from "../scenario/index.js";
import {
  runTrial, verifyR2Trial,
} from "../simulation/trial.js";
import {
  signTrial,
  type GmSignature,
  type GmSigner,
} from "../simulation/signing.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { StateResourceBundle } from "../storage/resources.js";
import {
  computeReconRequestDigest,
  createReconPublication,
  freezeReconOrders,
  ReconError,
  runReconnaissance,
  signReconResult,
  type FrozenReconOrders,
  type ReconPublication,
  type ReconRefereeInput,
  type ReconRules,
} from "../reconnaissance/index.js";

export interface ExecuteRoundOptions {
  saveDir: string;
  round: ScenarioRound;
  logger?: Logger;
  gmSigner?: GmSigner;
  trialId?: string;
  now?: () => string;
  faultInjector?: (stage: CommitFaultStage) => void;
  reconFaultInjector?: (stage: ReconFaultStage) => void;
  reconRules?: ReconRules;
  resources?: StateResourceBundle;
}

export interface ExecuteRoundOutcome {
  frozenOrders: FrozenOrders;
  result: TrialResult;
  signature: GmSignature;
  commit: CommitOutcome;
  diagnostics: CommitDiagnostic[];
  reconPublication?: ReconPublication;
}

export interface PublishReconRoundOptions {
  saveDir: string;
  round: ScenarioRound;
  logger?: Logger;
  gmSigner?: GmSigner;
  now?: () => string;
  reconFaultInjector?: (stage: ReconFaultStage) => void;
  reconRules?: ReconRules;
}

export interface PublishReconRoundOutcome {
  reconPublication: ReconPublication;
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  status: "published" | "duplicate" | "recovered";
}

function nowIso(options: { now?: () => string }): string {
  return (options.now ?? (() => new Date().toISOString()))();
}

function rulesForRound(round: ScenarioRound, override?: ReconRules): ReconRules | undefined {
  return override ?? round.recon?.rules ?? round.recon?.referee.rules;
}

function ensureReconPublication(
  state: ReturnType<typeof loadPublishedCampaign>["state"],
  saveDir: string,
  round: ScenarioRound,
  options: ExecuteRoundOptions,
  logger?: Logger,
): PublishReconRoundOutcome {
  if (!round.recon) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "轮次输入缺少前置侦察数据");
  }
  const rules = rulesForRound(round, options.reconRules);
  const { candidates, confirmations } = materializeScenarioReconOrders(
    round,
    state,
    logger,
    rules,
  );
  const availableSorties = round.referee.air?.adjudication?.availableSorties;
  const frozenRecon: FrozenReconOrders = freezeReconOrders(
    {
      campaignId: state.campaignId,
      turn: state.hour,
      candidates,
      confirmations,
      state,
      deadlineHour: round.recon.referee.deadlineHour,
      ...(rules ? { rules } : {}),
      ...(round.recon.supportApprovals
        ? { supportApprovals: round.recon.supportApprovals }
        : {}),
      ...(availableSorties ? { availableSorties } : {}),
    },
    logger,
  );
  const requestDigest = computeReconRequestDigest({
    campaignId: state.campaignId,
    openingHour: state.hour,
    openingDigest: digestOf(state),
    frozenRecon,
    referee: round.recon.referee,
    ...(rules ? { rules } : {}),
  });
  const existing = loadPublishedRecon(saveDir, state.hour);
  if (existing) {
    if (existing.publication.requestDigest !== requestDigest) {
      const error = new ReconError(
        "RECON_ALREADY_PUBLISHED",
        "该轮侦察结果已发布，不能覆盖已披露版本",
      );
      logger?.warn("recon.publish_failed", {
        operation: "recon",
        result: "rejected",
        campaignId: state.campaignId,
        gameHour: state.hour,
        phase: "recon",
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
      throw error;
    }
    logger?.info("recon.recovered", {
      operation: "recon",
      result: "recovered",
      campaignId: state.campaignId,
      gameHour: state.hour,
      phase: "recon",
      counts: {
        tasks: existing.publication.result.tasks.length,
        deliveries: existing.publication.result.deliveries.length,
        officialStateChanged: false,
      },
    });
    return {
      reconPublication: existing.publication,
      frozenRecon,
      reconRefereeInput: structuredClone(round.recon.referee),
      status: "recovered",
    };
  }
  const result = runReconnaissance(state, frozenRecon, round.recon.referee, {
    ...(rules ? { rules } : {}),
    ...(availableSorties ? { availableSorties } : {}),
    ...(logger ? { logger } : {}),
  });
  const signer: GmSigner = options.gmSigner ?? { id: "gm-synthetic", role: "gm" };
  const timestamp = nowIso(options);
  const signature = signReconResult(result, signer, () => timestamp, logger);
  const publication = createReconPublication(result, requestDigest, signature, timestamp);
  const published = publishReconResult({
    saveDir,
    publication,
    ...(logger ? { logger } : {}),
    ...(options.reconFaultInjector ? { faultInjector: options.reconFaultInjector } : {}),
  });
  return {
    reconPublication: published.publication,
    frozenRecon,
    reconRefereeInput: structuredClone(round.recon.referee),
    status: published.status === "published" ? "published" : "recovered",
  };
}

export function publishScenarioRecon(options: PublishReconRoundOptions): PublishReconRoundOutcome {
  const loaded = loadPublishedCampaign(options.saveDir, { logger: options.logger });
  if (options.round.turn !== loaded.state.hour) {
    throw new Error(
      `轮次输入时钟 ${options.round.turn} 与正式期初 ${loaded.state.hour} 不一致`,
    );
  }
  return ensureReconPublication(
    loaded.state,
    options.saveDir,
    options.round,
    options as ExecuteRoundOptions,
    options.logger,
  );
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
  if (state.combatRules?.version === "R2" && (!options.gmSigner?.id || options.gmSigner.id === "gm-synthetic")) {
    throw new Error("RULES_NOT_READY：R2 发布必须使用主持人授权的正式战役服务");
  }
  const reconOutcome = round.recon
    ? ensureReconPublication(state, saveDir, round, options, logger)
    : undefined;
  const reconPublication = reconOutcome?.reconPublication ??
    (round.recon ? undefined : loadPublishedRecon(saveDir, state.hour)?.publication);
  const { candidates, confirmations } = materializeScenarioOrders(round, logger);
  const frozenOrders = freezeOrders(
    {
      campaignId: state.campaignId,
      turn: state.hour,
      candidates,
      confirmations,
      tree: state.formations,
      assignments: state.commandAssignments,
      state,
      ...(reconPublication ? { reconDigest: reconPublication.signature.digest } : {}),
    },
    logger,
  );
  const refereeInput: RefereeInput = structuredClone(round.referee);
  if (round.rulesVersion !== undefined && refereeInput.rulesVersion === undefined) {
    refereeInput.rulesVersion = round.rulesVersion;
  }
  if (round.rulesDigest !== undefined && refereeInput.rulesDigest === undefined) {
    refereeInput.rulesDigest = round.rulesDigest;
  }
  if (round.rules !== undefined && refereeInput.rules === undefined) {
    refereeInput.rules = structuredClone(round.rules);
  }
  if (round.r1 !== undefined && refereeInput.r1 === undefined) {
    refereeInput.r1 = structuredClone(round.r1);
  }
  const result = runTrial(state, frozenOrders, refereeInput, {
    ...(options.trialId ? { trialId: options.trialId } : {}),
    logger,
    ...(reconPublication ? { reconPublication } : {}),
    saveDir,
  });
  const signer: GmSigner = options.gmSigner ?? { id: "gm-synthetic", role: "gm" };
  verifyR2Trial(saveDir, state, frozenOrders, refereeInput, result, reconPublication);
  const signature = signTrial(result, signer, options.now, logger);
  const commit = commitTrial({
    saveDir,
    result,
    signature,
    frozenOrders,
    refereeInput,
    ...(reconOutcome?.frozenRecon ? { frozenRecon: reconOutcome.frozenRecon } : {}),
    ...(reconOutcome?.reconRefereeInput ? { reconRefereeInput: reconOutcome.reconRefereeInput } : {}),
    ...(reconPublication ? { reconPublication } : {}),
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
    ...(reconPublication ? { reconPublication } : {}),
  };
}
