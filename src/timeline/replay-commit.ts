import { join } from "node:path";
import type { CampaignState } from "../model/campaign.js";
import { verifyFrozenOrders, type FrozenOrders } from "../orders/index.js";
import { verifyReconPublication, type ReconPublication, type FrozenReconOrders, type ReconRefereeInput } from "../reconnaissance/index.js";
import { verifySignature, type GmSignature } from "../simulation/signing.js";
import { verifyR2Trial } from "../simulation/trial.js";
import type { R2CampaignReplaySource } from "../simulation/r2-campaign-replay.js";
import { verifyCombatCommit } from "../simulation/combat-selection.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { StoredPhaseResult, RoundHistoryFile } from "../storage/types.js";
import { digestOf } from "../storage/digest.js";
import { writeJsonAtomic } from "../storage/io.js";
import { serializeStateForStorage } from "../storage/resources.js";
import { loadPublishedRecon, storedRecon } from "../storage/recon-store.js";
import { RuntimeError } from "../runtime/errors.js";
import { WorkStore } from "../runtime/store.js";
import type { RoundWorkFile, TrialRecord, TrialResultFile } from "../runtime/work-types.js";
import { branchWorkspaceAbs, padHour } from "./paths.js";
import { writeTimelineStateSnapshot } from "./state.js";
import { writeBranchRecord, writeNodeRecord } from "./store.js";
import type { ReplayRecord, ReplayStepRecord, TimelineBranchRecord, TimelineNodeRecord } from "./types.js";
import type { TimelineDeps, TimelineActor } from "./op-runner.js";

export interface ReplayRoundCommitInput {
  replay: ReplayRecord;
  branch: TimelineBranchRecord;
  step: ReplayStepRecord;
  openingState: CampaignState;
  boundFrozenOrders: FrozenOrders;
  refereeInput: RefereeInput;
  result: TrialResult;
  signature: GmSignature;
  trialId: string;
  reconPublication?: ReconPublication;
  r2ReplaySource?: R2CampaignReplaySource;
  frozenRecon?: FrozenReconOrders;
  reconRefereeInput?: ReconRefereeInput;
  now: string;
}

export interface ReplayRoundCommitOutcome {
  node: TimelineNodeRecord;
  historyPath: string;
  statePath: string;
  stateDigest: string;
  signatureDigest: string;
  committedAt: string;
  branchRevision: number;
}

export function branchTrialFilePath(saveDir: string, branch: TimelineBranchRecord, openingHour: number, trialId: string): string {
  return new WorkStore(saveDir, { workspaceRoot: branchWorkspaceAbs(saveDir, branch) }).trialPath(openingHour, trialId);
}

export function writeBranchPendingTrial(
  saveDir: string,
  branch: TimelineBranchRecord,
  input: {
    campaignId: string;
    openingHour: number;
    trialId: string;
    frozenOrdersDigest: string;
    refereeInput: RefereeInput;
    result: TrialResult;
  },
): string {
  const store = new WorkStore(saveDir, { workspaceRoot: branchWorkspaceAbs(saveDir, branch) });
  const file: TrialResultFile = {
    schemaVersion: 1,
    campaignId: input.campaignId,
    openingHour: input.openingHour,
    trialId: input.trialId,
    frozenOrdersDigest: input.frozenOrdersDigest,
    refereeInput: input.refereeInput,
    result: input.result,
  };
  store.writeTrial(file);
  return store.trialPath(input.openingHour, input.trialId);
}

function trialRecordOf(
  actor: TimelineActor,
  trialId: string,
  result: TrialResult,
  signature: GmSignature,
  now: string,
): TrialRecord {
  return {
    trialId,
    status: "completed",
    refereeDigest: result.refereeDigest,
    ...(result.rulesVersion ? { refereeVersion: result.rulesVersion } : {}),
    ...(result.rulesDigest ? { rulesDigest: result.rulesDigest } : {}),
    resultDigest: signature.digest,
    ...(result.r1?.receipts
      ? {
          receipts: result.r1.receipts.map((item) => ({
            actionId: item.actionId,
            status: item.status,
            ...(item.reason ? { reason: item.reason } : {}),
          })),
        }
      : {}),
    createdBy: {
      participantId: actor.participantId,
      actorId: actor.participantId,
      role: "host",
      ...(actor.appointmentId ? { appointmentId: actor.appointmentId } : {}),
    },
    createdAt: now,
  };
}

export function commitReplayRound(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: ReplayRoundCommitInput,
): ReplayRoundCommitOutcome {
  const { replay, branch, step, openingState, boundFrozenOrders, refereeInput, result, signature, trialId, now } = input;
  verifySignature(result, signature);
  if (digestOf(openingState) !== result.openingDigest) {
    throw new RuntimeError("INPUT_MISMATCH", "分支期初摘要与试算不一致");
  }
  try {
    verifyFrozenOrders(boundFrozenOrders);
  } catch {
    throw new RuntimeError("INPUT_MISMATCH", "分支冻结原令摘要校验失败");
  }
  if (
    boundFrozenOrders.digest !== result.ordersDigest ||
    boundFrozenOrders.campaignId !== result.campaignId ||
    boundFrozenOrders.turn !== step.openingHour ||
    digestOf(refereeInput) !== result.refereeDigest
  ) {
    throw new RuntimeError("INPUT_MISMATCH", "分支冻结原令或裁判输入与试算不一致");
  }
  if (
    result.openingHour !== step.openingHour ||
    result.closingHour !== step.closingHour ||
    result.campaignId !== replay.campaignId
  ) {
    throw new RuntimeError("INPUT_MISMATCH", "分支试算时窗或战局不一致");
  }
  verifyCombatCommit(deps.saveDir, openingState, refereeInput, result);
  const branchRoot = branchWorkspaceAbs(deps.saveDir, branch);
  if (result.reconDigest) {
    if (!input.reconPublication) {
      throw new RuntimeError("INPUT_MISMATCH", "分支试算绑定侦察但缺少发布记录");
    }
    try {
      verifyReconPublication(input.reconPublication);
    } catch {
      throw new RuntimeError("INPUT_MISMATCH", "分支侦察发布签名无效");
    }
    if (
      input.reconPublication.signature.digest !== result.reconDigest ||
      input.reconPublication.result.campaignId !== result.campaignId ||
      input.reconPublication.result.openingHour !== result.openingHour ||
      input.reconPublication.result.closingHour !== result.closingHour ||
      input.reconPublication.result.openingDigest !== result.openingDigest ||
      boundFrozenOrders.reconDigest !== input.reconPublication.signature.digest
    ) {
      throw new RuntimeError("INPUT_MISMATCH", "分支侦察发布与试算或原令绑定不一致");
    }
    const stored = loadPublishedRecon(deps.saveDir, step.openingHour, { workspaceRoot: branchRoot });
    if (!stored || stored.publication.signature.digest !== result.reconDigest) {
      throw new RuntimeError("RECON_NOT_PUBLISHED", "分支侦察发布节点缺失或版本不一致");
    }
  } else if (boundFrozenOrders.reconDigest || input.reconPublication) {
    throw new RuntimeError("INPUT_MISMATCH", "分支试算无侦察绑定却提供侦察记录");
  }
  verifyR2Trial(deps.saveDir, openingState, boundFrozenOrders, refereeInput, result, input.reconPublication, input.r2ReplaySource);
  const expectedParent = replay.steps
    .filter((item) => item.stepIndex < step.stepIndex && item.status === "committed")
    .sort((a, b) => b.stepIndex - a.stepIndex)[0]?.nodeId ?? replay.startNodeId;
  if (branch.headNodeId !== expectedParent) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "分支头与重推进度不一致，请先对账", {
      branchId: branch.branchId,
      expectedParentNodeId: expectedParent,
      currentHeadNodeId: branch.headNodeId,
    });
  }

  const snapshot = writeTimelineStateSnapshot(deps.saveDir, result.candidateState, {
    workspaceDir: branch.workspaceDir,
  });
  const historyPath = `${branch.workspaceDir}/history/round-${padHour(step.openingHour)}-${padHour(step.closingHour)}-${signature.digest.slice(0, 12)}.json`;
  const storedPhases = result.phases.map((phase) => ({
    phase: phase.phase,
    window: phase.window,
    outcome: phase.outcome,
  })) as StoredPhaseResult[];
  const history: RoundHistoryFile = {
    schemaVersion: 1,
    campaignId: result.campaignId,
    openingHour: step.openingHour,
    closingHour: step.closingHour,
    trialId,
    digest: signature.digest,
    signature,
    openingDigest: result.openingDigest,
    ordersDigest: result.ordersDigest,
    refereeDigest: result.refereeDigest,
    ...(result.reconDigest ? { reconDigest: result.reconDigest } : {}),
    ...(input.reconPublication
      ? { reconPublication: storedRecon(deps.saveDir, input.reconPublication) }
      : {}),
    ...(input.frozenRecon ? { frozenRecon: input.frozenRecon } : {}),
    ...(input.reconRefereeInput
      ? { reconRefereeInput: structuredClone(input.reconRefereeInput) }
      : {}),
    frozenOrders: boundFrozenOrders,
    refereeInput,
    phases: storedPhases,
    events: result.events,
    stateAfter: serializeStateForStorage(deps.saveDir, result.candidateState),
    committedAt: now,
    ...(result.combatAdjudication ? { combatAdjudication: result.combatAdjudication } : {}),
    ...(result.rulesVersion ? { rulesVersion: result.rulesVersion } : {}),
    ...(result.rulesDigest ? { rulesDigest: result.rulesDigest } : {}),
    ...(result.r1 ? { r1: result.r1 } : {}),
    ...(result.r2 ? { r2: result.r2 } : {}),
  };
  const nodeId = `node-${digestOf({
    campaignId: result.campaignId,
    kind: "round",
    parentId: expectedParent,
    historyDigest: signature.digest,
    replayId: replay.replayId,
    stepIndex: step.stepIndex,
  }).slice(0, 16)}`;
  const reconStored = input.reconPublication
    ? loadPublishedRecon(deps.saveDir, step.openingHour, { workspaceRoot: branchRoot })
    : undefined;
  const node: TimelineNodeRecord = {
    schemaVersion: 1,
    campaignId: result.campaignId,
    nodeId,
    parentId: expectedParent,
    hour: step.closingHour,
    kind: "round",
    label: `H+${step.closingHour}`,
    stateRef: snapshot.stateRef,
    stateDigest: snapshot.stateDigest,
    historyRef: historyPath,
    sourceRoundId: step.sourceNodeId,
    sourceHistoryDigest: step.sourceHistoryDigest,
    ...(step.sourceTrialId ? { sourceTrialId: step.sourceTrialId } : {}),
    sourceOrdersDigest: step.sourceOrdersDigest,
    ...(reconStored
      ? {
          reconRef: branch.workspaceDir
            ? `${branch.workspaceDir}/${reconStored.pointer.nodePath}`
            : reconStored.pointer.nodePath,
        }
      : {}),
    replayId: replay.replayId,
    replayStepIndex: step.stepIndex,
    createdAt: now,
    createdBy: actor.participantId,
  };
  writeJsonAtomic(join(deps.saveDir, historyPath), history);
  writeNodeRecord(deps.saveDir, node);

  const workStore = new WorkStore(deps.saveDir, {
    workspaceRoot: branchRoot,
  });
  const trialRecord = trialRecordOf(actor, trialId, result, signature, now);
  const existingRound = workStore.readRound(step.openingHour);
  const roundWork: RoundWorkFile = {
    schemaVersion: 1,
    campaignId: result.campaignId,
    openingHour: step.openingHour,
    targetHour: step.closingHour,
    phase: "published",
    version: existingRound ? existingRound.version + 1 : 1,
    createdAt: existingRound?.createdAt ?? now,
    updatedAt: now,
    reconConfig: {
      ...(input.reconRefereeInput?.rules ? { rules: structuredClone(input.reconRefereeInput.rules) } : {}),
      deadlineHour: input.reconRefereeInput?.deadlineHour ?? step.openingHour + 1,
      ...(input.reconRefereeInput?.availableSorties
        ? { availableSorties: structuredClone(input.reconRefereeInput.availableSorties) }
        : {}),
    },
    intake: {},
    commandInterpretations: {},
    commandAssessments: {},
    ...(input.frozenRecon ? { frozenRecon: input.frozenRecon } : {}),
    ...(input.reconRefereeInput
      ? { reconRefereeInput: structuredClone(input.reconRefereeInput) }
      : {}),
    ...(input.reconPublication
      ? {
          reconPublication: {
            digest: input.reconPublication.signature.digest,
            requestDigest: input.reconPublication.requestDigest,
            publishedAt: input.reconPublication.publishedAt,
            signerId: input.reconPublication.signature.signerId,
            signerParticipantId: input.reconPublication.signature.signerId,
            status: "published" as const,
            taskCount: input.reconPublication.result.tasks.length,
            deliveryCount: input.reconPublication.result.deliveries.length,
          },
        }
      : {}),
    frozenOrders: boundFrozenOrders,
    inquiries: [],
    responses: [],
    escalations: [],
    disclosures: [],
    tasks: [],
    drafts: [],
    trials: [trialRecord],
    signed: {
      trialId,
      digest: signature.digest,
      signerParticipantId: actor.participantId,
      signerId: signature.signerId,
      signedAt: now,
      signature,
    },
    published: {
      digest: signature.digest,
      status: "committed",
      closingHour: step.closingHour,
      committedAt: now,
      historyPath,
      statePath: snapshot.stateRef,
      receipt: {
        digest: signature.digest,
        openingHour: step.openingHour,
        closingHour: step.closingHour,
        trialId,
        committedAt: now,
      },
      clockAdvanced: true,
      diagnostics: [],
    },
    reportDeliveries: [],
    deliberations: [],
    deliberationControl: {},
    letters: [],
    nextSequence: 0,
    receipts: {},
  };
  workStore.writeTrial({
    schemaVersion: 1,
    campaignId: result.campaignId,
    openingHour: step.openingHour,
    trialId,
    frozenOrdersDigest: boundFrozenOrders.digest,
    refereeInput,
    result,
  });
  workStore.writeRound(roundWork);

  const nextBranch: TimelineBranchRecord = {
    ...branch,
    headNodeId: nodeId,
    revision: branch.revision + 1,
    updatedAt: now,
  };
  writeBranchRecord(deps.saveDir, nextBranch);
  deps.faultInjector?.("replay-after-branch-head");
  return {
    node,
    historyPath,
    statePath: snapshot.stateRef,
    stateDigest: snapshot.stateDigest,
    signatureDigest: signature.digest,
    committedAt: now,
    branchRevision: nextBranch.revision,
  };
}
