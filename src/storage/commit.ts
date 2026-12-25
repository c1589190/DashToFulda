import { performance } from "node:perf_hooks";
import { join } from "node:path";
import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import { OrderError, verifyFrozenOrders, type FrozenOrders } from "../orders/index.js";
import {
  computeResultDigest,
  verifySignature,
  type GmSignature,
} from "../simulation/signing.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import { verifyR2Trial } from "../simulation/trial.js";
import { assertCombatPublishable, verifyCombatCommit } from "../simulation/combat-selection.js";
import { TrialError } from "../simulation/errors.js";
import type { ReconPublication, FrozenReconOrders, ReconRefereeInput } from "../reconnaissance/types.js";
import { storedRecon } from './recon-store.js';
import { verifyCommitReconBinding } from "./recon-binding.js";
import { digestOf } from "./digest.js";
import { CommitError, SigningError } from "./errors.js";
import { writeJsonAtomic } from "./io.js";
import { serializeStateForStorage, writeStateResources, type StateResourceBundle } from "./resources.js";
import {
  STORE_PATHS,
  loadPublishedCampaign,
  readCurrentPointer,
  readStateSnapshotFile,
} from "./campaign-store.js";
import type {
  CurrentPointer,
  LastCommitReceipt,
  RoundHistoryFile,
  StateSnapshotFile,
  StoredPhaseResult,
} from "./types.js";
import { acquireFileLock, releaseFileLock } from "./lock.js";
import { FORMAL_LOCK } from "../timeline/paths.js";
import { readTimelineView, writeBranchRecord, writeNodeRecord } from "../timeline/store.js";
import type { TimelineNodeRecord } from "../timeline/types.js";

export type CommitFaultStage =
  | "after-history"
  | "after-state"
  | "before-pointer-swap";

export interface CommitOptions {
  saveDir: string;
  result: TrialResult;
  signature: GmSignature;
  frozenOrders: FrozenOrders;
  refereeInput: RefereeInput;
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  reconPublication?: ReconPublication;
  logger?: Logger;
  faultInjector?: (stage: CommitFaultStage) => void;
  now?: () => string;
  resources?: StateResourceBundle;
}

export interface CommitDiagnostic {
  errorCode: string;
  event: string;
}

export interface CommitOutcome {
  status: "committed" | "duplicate";
  receipt: LastCommitReceipt;
  pointer: CurrentPointer;
  state: CampaignState;
  clockAdvanced: boolean;
  historyPath?: string;
  statePath?: string;
  diagnostics: CommitDiagnostic[];
}

function padHour(hour: number): string {
  return String(hour).padStart(3, "0");
}

function logFailure(
  result: { ok: boolean } | undefined,
  event: string,
): CommitDiagnostic[] {
  return result && !result.ok
    ? [{ errorCode: "LOG_WRITE_FAILED", event }]
    : [];
}

function commitNodeId(pointer: CurrentPointer, result: TrialResult, signature: GmSignature): string {
  return `node-${digestOf({
    campaignId: result.campaignId,
    kind: "round",
    parentId: pointer.formalNodeId,
    hour: result.closingHour,
    historyDigest: signature.digest,
  }).slice(0, 16)}`;
}

export function commitTrial(options: CommitOptions): CommitOutcome {
  const started = performance.now();
  const { saveDir, result, signature, frozenOrders, refereeInput, logger } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const base = {
    operation: "commit",
    trialId: result.trialId,
    campaignId: result.campaignId,
    gameHour: result.closingHour,
  };
  const timelineLock = acquireFileLock(join(saveDir, FORMAL_LOCK));
  if (!timelineLock) {
    logger?.warn('commit.rejected',{...base,phase:'lock',result:'rejected',errorCode:'FORMAL_LINE_LOCKED',durationMs:performance.now()-started});
    throw new CommitError("FORMAL_LINE_LOCKED", "正式线正在切换或写入，请稍后重试");
  }

  try {
    verifySignature(result, signature);
    assertCombatPublishable(result);

    let pointer: CurrentPointer;
    let currentState: CampaignState;
    try {
      pointer = readCurrentPointer(saveDir);
      const loaded = loadPublishedCampaign(saveDir, { log: false });
      currentState = loaded.state;
    } catch (error) {
      if (error instanceof CommitError) throw error;
      throw new CommitError("STORAGE_READ_ERROR", "读取正式版本失败");
    }

    if (
      pointer.campaignId === result.campaignId &&
      pointer.hour === result.closingHour &&
      pointer.lastCommit &&
      pointer.lastCommit.digest === signature.digest &&
      pointer.lastCommit.openingHour === result.openingHour
    ) {
      const logResult = logger?.info("commit.duplicate", {
        ...base,
        result: "duplicate",
        durationMs: performance.now() - started,
        counts: {
          clockAdvanced: false,
          historyRecords: pointer.historyPaths.length,
        },
      });
      return {
        status: "duplicate",
        receipt: pointer.lastCommit,
        pointer,
        state: currentState,
        clockAdvanced: false,
        diagnostics: logFailure(logResult, "commit.duplicate"),
      };
    }

    if (pointer.campaignId !== result.campaignId) {
      throw new CommitError("STALE_OPENING", "提交战局与正式战局不一致");
    }
    if (pointer.hour === result.closingHour) {
      throw new CommitError("ROUND_ALREADY_COMMITTED", "该轮次已有不同结果正式提交");
    }
    if (pointer.hour !== result.openingHour) {
      throw new CommitError("STALE_OPENING", "提交期初与当前正式时钟不一致");
    }
    if (digestOf(currentState) !== result.openingDigest) {
      throw new CommitError("OPENING_STATE_MISMATCH", "正式期初摘要与试算不一致");
    }
    try {
      verifyFrozenOrders(frozenOrders);
    } catch (error) {
      if (error instanceof OrderError) {
        throw new CommitError("INPUT_MISMATCH", "冻结原令摘要校验失败");
      }
      throw error;
    }
    if (
      frozenOrders.digest !== result.ordersDigest ||
      frozenOrders.turn !== result.openingHour ||
      frozenOrders.campaignId !== result.campaignId ||
      digestOf(refereeInput) !== result.refereeDigest
    ) {
      throw new CommitError("INPUT_MISMATCH", "冻结原令或裁判输入与签署版本不一致");
    }
    if (computeResultDigest(result) !== signature.digest) {
      throw new CommitError("INPUT_MISMATCH", "签署摘要与试算结果不一致");
    }
    verifyCombatCommit(saveDir, currentState, refereeInput, result);
    verifyCommitReconBinding({ saveDir, result, frozenOrders, publication: options.reconPublication });
    verifyR2Trial(saveDir, currentState, frozenOrders, refereeInput, result, options.reconPublication);

    logger?.info('commit.validated',{...base,phase:'validation',formalState:'unchanged',durationMs:performance.now()-started});
    const committedAt = now();
    const commitTag = signature.digest.slice(0, 12);
    const historyPath = `${STORE_PATHS.HISTORY_DIR}/round-${padHour(result.openingHour)}-${padHour(result.closingHour)}-${commitTag}.json`;
    const statePath = `${STORE_PATHS.STATES_DIR}/H${result.closingHour}-${commitTag}.json`;
    const storedPhases = result.phases.map((phase) => ({
      phase: phase.phase,
      window: phase.window,
      outcome: phase.outcome,
    })) as StoredPhaseResult[];
    writeStateResources(saveDir, options.resources);
    const storedState = serializeStateForStorage(saveDir, result.candidateState);
    const history: RoundHistoryFile = {
      schemaVersion: 1,
      campaignId: result.campaignId,
      openingHour: result.openingHour,
      closingHour: result.closingHour,
      trialId: result.trialId,
      digest: signature.digest,
      signature,
      openingDigest: result.openingDigest,
      ordersDigest: result.ordersDigest,
      refereeDigest: result.refereeDigest,
      ...(result.reconDigest ? { reconDigest: result.reconDigest } : {}),
      ...(options.reconPublication ? { reconPublication: storedRecon(saveDir, options.reconPublication) } : {}),
      ...(options.frozenRecon ? { frozenRecon: options.frozenRecon } : {}),
      ...(options.reconRefereeInput ? { reconRefereeInput: structuredClone(options.reconRefereeInput) } : {}),
      frozenOrders,
      refereeInput,
      phases: storedPhases,
      events: result.events,
      stateAfter: storedState,
      committedAt,
      ...(result.combatAdjudication ? { combatAdjudication: result.combatAdjudication } : {}),
      ...(result.rulesVersion ? { rulesVersion: result.rulesVersion } : {}),
      ...(result.rulesDigest ? { rulesDigest: result.rulesDigest } : {}),
      ...(result.r1 ? { r1: result.r1 } : {}),
      ...(result.r2 ? { r2: result.r2 } : {}),
    };
    writeJsonAtomic(join(saveDir, historyPath), history);
    options.faultInjector?.("after-history");

    const snapshot: StateSnapshotFile = {
      schemaVersion: 1,
      kind: "state",
      campaignId: result.campaignId,
      hour: result.closingHour,
      state: storedState,
    };
    writeJsonAtomic(join(saveDir, statePath), snapshot);
    options.faultInjector?.("after-state");

    const receipt: LastCommitReceipt = {
      digest: signature.digest,
      openingHour: result.openingHour,
      closingHour: result.closingHour,
      trialId: result.trialId,
      committedAt,
    };
    let newPointer: CurrentPointer = {
      schemaVersion: 1,
      campaignId: result.campaignId,
      hour: result.closingHour,
      statePath,
      historyPaths: [...pointer.historyPaths, historyPath],
      lastCommit: receipt,
    };
    if (pointer.schemaVersion === 2) {
      const view = readTimelineView(saveDir);
      const nodeId = commitNodeId(pointer, result, signature);
      const node: TimelineNodeRecord = {
        schemaVersion: 1,
        campaignId: result.campaignId,
        nodeId,
        parentId: pointer.formalNodeId ?? null,
        hour: result.closingHour,
        kind: "round",
        label: `H+${result.closingHour}`,
        stateRef: statePath,
        stateDigest: digestOf(result.candidateState),
        historyRef: historyPath,
        createdAt: committedAt,
        createdBy: signature.signerId,
      };
      writeNodeRecord(saveDir, node);
      const branch = view.formalBranch;
      const nextBranch = {
        ...branch,
        headNodeId: nodeId,
        revision: branch.revision + 1,
        updatedAt: committedAt,
      };
      writeBranchRecord(saveDir, nextBranch);
      newPointer = {
        ...pointer,
        schemaVersion: 2,
        formatVersion: 1,
        hour: result.closingHour,
        statePath,
        historyPaths: [...pointer.historyPaths, historyPath],
        lastCommit: receipt,
        formalBranchId: pointer.formalBranchId,
        formalNodeId: nodeId,
        formalRevision: nextBranch.revision,
        activeWorkspace: pointer.activeWorkspace ?? "",
      };
    }
    options.faultInjector?.("before-pointer-swap");
    writeJsonAtomic(join(saveDir, STORE_PATHS.POINTER), newPointer);

    const logResult = logger?.info("commit.committed", {
      ...base,
      result: "ok",
      durationMs: performance.now() - started,
      counts: {
        clockAdvanced: true,
        historyRecords: newPointer.historyPaths.length,
      },
    });
    return {
      status: "committed",
      receipt,
      pointer: newPointer,
      state: structuredClone(result.candidateState),
      clockAdvanced: true,
      historyPath,
      statePath,
      diagnostics: logFailure(logResult, "commit.committed"),
    };
  } catch (error) {
    if (error instanceof SigningError) {
      logger?.warn("commit.rejected", {
        ...base,
        gameHour: result.openingHour,
        result: "rejected",
        durationMs: performance.now() - started,
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
      throw error;
    }
    if (error instanceof CommitError || error instanceof TrialError) {
      logger?.warn("commit.rejected", {
        ...base,
        result: "rejected",
        durationMs: performance.now() - started,
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
      throw error;
    }
    const interrupted = new CommitError("COMMIT_INTERRUPTED", "提交中断，正式指针未替换");
    logger?.warn("commit.interrupted", {
      ...base,
      result: "failed",
      durationMs: performance.now() - started,
      errorCode: interrupted.code,
      counts: { officialStateChanged: false },
    });
    throw interrupted;
  } finally {
    releaseFileLock(timelineLock);
  }
}
