import { existsSync } from "node:fs";
import { join } from "node:path";
import { bindR2Adjudications } from "../simulation/r2-campaign-adjudication.js";
import { r2ReplaySelection, selectionKeys, type R2CampaignReplaySource } from "../simulation/r2-campaign-replay.js";
import { withFileLock } from '../storage/lock.js';
import { TIMELINE_LOCK } from './paths.js';
import { pendingReview } from './pending-review.js';
import type { CampaignState } from "../model/campaign.js";
import { RuntimeError, toRuntimeError } from "../runtime/errors.js";
import { bindAirOrders } from "../runtime/gm-worksheet.js";
import { verifyFrozenOrders } from "../orders/index.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { loadPublishedRecon, publishReconResult } from "../storage/recon-store.js";
import { WorkStore } from "../runtime/store.js";
import { R1DraftStore } from "../simulation/r1-draft-store.js";
import { indexReplayR1Dice } from "./replay-r1-dice.js";
export { replayR2IsolatedRound } from "./replay-r2-dice.js";
import { TrialError } from "../simulation/errors.js";
import { checkTrialIntensity } from "../simulation/r1-intensity.js";
import { computeResultDigest, signTrial, verifySignature } from "../simulation/signing.js";
import { verifyCombatCommit } from "../simulation/combat-selection.js";
import { runTrial, verifyR2Trial } from "../simulation/trial.js";
import {
  computeReconRequestDigest,
  createReconPublication,
  runReconnaissance,
  signReconResult,
  verifyFrozenReconOrders,
} from "../reconnaissance/index.js";
import type { ReconPublication } from "../reconnaissance/index.js";
import type { FrozenOrders } from "../orders/index.js";
import {
  activeReplayForBranch,
  branchLineage,
  nodeStateForView,
  readReplayRecord,
  readTimelineView,
  writeReplayRecord,
  type TimelineView,
} from "./store.js";
import {
  branchReplayInputPath,
  branchWorkspaceAbs,
  padHour,
} from "./paths.js";
import { runTimelineWrite, type TimelineActor, type TimelineDeps } from "./op-runner.js";
import { buildReplayPlan, validateRefereeForRulePath } from "./replay-plan.js";
import {
  commitReplayRound,
  writeBranchPendingTrial,
} from "./replay-commit.js";
import type {
  CancelReplayInput,
  GetReplayInput,
  ReplayPendingItem,
  ReplayPlanGap,
  ReplayRecord,
  ReplayResult,
  ReplayStepRecord,
  ResumeReplayInput,
  StartReplayInput,
  StoredReplayInputs,
  TimelineBranchRecord,
} from "./types.js";

const IMMUTABLE_GAP_CODES = new Set([
  "SOURCE_ORDERS_INVALID",
  "ORDER_ITEM_DIGEST_MISSING",
  "ORDER_ITEM_DIGEST_MISMATCH",
  "SOURCE_ORDERS_INCOMPLETE",
  "SOURCE_HISTORY_INVALID",
  "REPLAY_ROUND_GAP",
  "RECON_PUBLICATION_INVALID",
  "RECON_BINDING_MISMATCH",
]);

const CONDITION_CHANGED_CODES = new Set([
  "INVALID_ORDERS",
  "UNKNOWN_UNIT",
  "BEFORE_DECISION_EFFECTIVE",
  "INTEL_REPORT_UNAVAILABLE",
  "INTEL_REPORT_EXPIRED",
  "INTEL_REPORT_FALSE",
  "INTEL_REPORT_SUPERSEDED",
  "UNKNOWN_REPORT",
  "MISSING_INTEL_REPORTS",
  "AIR_ORDER_MISMATCH",
  "RECON_VERSION_MISMATCH",
  "STALE_OPENING",
  "OUTSIDE_TIME_WINDOW",
  "INVALID_TIME_WINDOW",
]);

function branchForReplay(view: TimelineView, replay: ReplayRecord): TimelineBranchRecord {
  const branch = view.branches.get(replay.targetBranchId);
  if (!branch) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推目标分支不存在", {
      branchId: replay.targetBranchId,
    });
  }
  return branch;
}

function findPendingForStep(replay: ReplayRecord, stepIndex: number): ReplayPendingItem | undefined {
  return replay.pendingItems.find((item) => item.stepIndex === stepIndex);
}

function replacePending(replay: ReplayRecord, item: ReplayPendingItem): void {
  replay.pendingItems = [
    ...replay.pendingItems.filter((entry) => entry.stepIndex !== item.stepIndex),
    item,
  ].sort((a, b) => a.stepIndex - b.stepIndex);
}

function clearPendingForStep(replay: ReplayRecord, stepIndex: number): void {
  replay.pendingItems = replay.pendingItems.filter((item) => item.stepIndex !== stepIndex);
}

function persistReplay(deps: TimelineDeps, replay: ReplayRecord, bump = true): void {
  replay.updatedAt = deps.now();
  if (bump) replay.version += 1;
  writeReplayRecord(deps.saveDir, replay);
}

function buildReplayResult(deps: TimelineDeps, replay: ReplayRecord): ReplayResult {
  const view = readTimelineView(deps.saveDir);
  const branch = branchForReplay(view, replay);
  const committed = replay.steps.filter((step) => step.status === "committed").length;
  const awaiting = replay.steps.filter((step) => step.status === "awaiting_signature").length;
  const pending = replay.steps.filter((step) => step.status === "pending").length;
  const blocked = replay.steps.filter((step) => step.status === "blocked").length;
  const currentStep = replay.steps.find((step) => step.status !== "committed");
  const head = view.nodes.get(branch.headNodeId);
  const review = currentStep?.status === 'awaiting_signature' && replay.status === 'paused' && head
    ? pendingReview(deps.saveDir, view, branch, head, currentStep) : undefined;
  const allowedActions =
    replay.status === "completed"
      ? ["getReplay", "compare", "activate"]
      : replay.status === "cancelled"
        ? ["getReplay", "fork"]
        : ["resumeReplay", "cancelReplay", "getReplay"];
  return {
    replayId: replay.replayId,
    campaignId: replay.campaignId,
    targetBranchId: replay.targetBranchId,
    sourceBranchId: replay.sourceBranchId,
    targetNodeId: replay.targetNodeId,
    sourceHeadNodeId: replay.sourceHeadNodeId,
    startNodeId: replay.startNodeId,
    status: replay.status,
    version: replay.version,
    createdAt: replay.createdAt,
    updatedAt: replay.updatedAt,
    progress: {
      total: replay.steps.length,
      committed,
      awaitingSignature: awaiting,
      pending,
      blocked,
    },
    ...(currentStep ? { currentStep: structuredClone(currentStep) } : {}),
    ...(review ? { review } : {}),
    steps: replay.steps.map((step) => structuredClone(step)),
    pendingItems: replay.pendingItems.map((item) => structuredClone(item)),
    sourceCorrections: structuredClone(replay.sourceCorrections),
    manualResolutions: structuredClone(replay.manualResolutions),
    branch: {
      branchId: branch.branchId,
      headNodeId: branch.headNodeId,
      headHour: head?.hour ?? 0,
      revision: branch.revision,
    },
    allowedActions,
    ...(replay.lastError ? { lastError: structuredClone(replay.lastError) } : {}),
    counts: {
      steps: replay.steps.length,
      committed,
      pending: replay.pendingItems.length,
    },
  };
}

function immutableGaps(step: ReplayStepRecord): ReplayPlanGap[] {
  return step.gaps.filter((gap) => gap.blocking && IMMUTABLE_GAP_CODES.has(gap.code));
}

function pendingFromImmutable(step: ReplayStepRecord, gap: ReplayPlanGap): ReplayPendingItem {
  return {
    kind:
      gap.code === "SOURCE_ORDERS_INVALID" ||
      gap.code.startsWith("ORDER_ITEM_") ||
      gap.code === "SOURCE_ORDERS_INCOMPLETE"
        ? "source_orders_invalid"
        : "plan_gap",
    stepIndex: step.stepIndex,
    code: gap.code,
    message: gap.message,
    ...(gap.missing ? { missing: gap.missing } : {}),
    ...(gap.details ? { details: gap.details } : {}),
    allowedActions: ["cancelReplay"],
  };
}

function pendingTrialError(step: ReplayStepRecord, error: TrialError): ReplayPendingItem {
  const kind =
    error.code === "NEEDS_RULING"
      ? "needs_ruling"
      : CONDITION_CHANGED_CODES.has(error.code)
        ? "condition_changed"
        : "trial_failed";
  return {
    kind,
    stepIndex: step.stepIndex,
    code: error.code,
    message: error.message,
    phase: String(error.phase),
    ...(error.missing ? { missing: [...error.missing] } : {}),
    ...(error.details ? { details: structuredClone(error.details) } : {}),
    allowedActions:
      kind === "needs_ruling"
        ? ["provide_ruling", "provide_referee_input", "cancelReplay"]
        : ["provide_referee_input", "cancelReplay"],
  };
}

interface StepInputs {
  refereeInput: import("../simulation/types.js").RefereeInput;
  frozenRecon?: import("../reconnaissance/index.js").FrozenReconOrders;
  reconRefereeInput?: import("../reconnaissance/index.js").ReconRefereeInput;
  sourceOrders: FrozenOrders;
  sourceHistory: ReturnType<typeof parseRoundHistory>;
}

function readStoredInputs(
  saveDir: string,
  branch: TimelineBranchRecord,
  replayId: string,
  stepIndex: number,
): StoredReplayInputs | undefined {
  const path = branchReplayInputPath(saveDir, branch, replayId, stepIndex);
  if (!existsSync(path)) return undefined;
  let stored: StoredReplayInputs;
  try {
    stored = readJsonFile<StoredReplayInputs>(path);
  } catch {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推输入记录无法解析", {
      replayId,
      stepIndex,
    });
  }
  if (
    stored.schemaVersion !== 1 ||
    stored.replayId !== replayId ||
    stored.stepIndex !== stepIndex
  ) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推输入记录字段无效", {
      replayId,
      stepIndex,
    });
  }
  return stored;
}

function writeStoredInputs(
  saveDir: string,
  branch: TimelineBranchRecord,
  replayId: string,
  stepIndex: number,
  sourceNodeId: string,
  inputs: StepInputs,
  now: string,
): void {
  const stored: StoredReplayInputs = {
    schemaVersion: 1,
    replayId,
    stepIndex,
    sourceNodeId,
    refereeInput: inputs.refereeInput,
    ...(inputs.frozenRecon ? { frozenRecon: inputs.frozenRecon } : {}),
    ...(inputs.reconRefereeInput ? { reconRefereeInput: inputs.reconRefereeInput } : {}),
    sourceOrders: inputs.sourceOrders,
    updatedAt: now,
  };
  writeJsonAtomic(branchReplayInputPath(saveDir, branch, replayId, stepIndex), stored);
}

function loadStepInputs(
  deps: TimelineDeps,
  view: TimelineView,
  replay: ReplayRecord,
  branch: TimelineBranchRecord,
  step: ReplayStepRecord,
): StepInputs {
  const sourceNode = view.nodes.get(step.sourceNodeId);
  if (!sourceNode?.historyRef) {
    throw new RuntimeError("REPLAY_BLOCKED", "源轮历史缺失", {
      stepIndex: step.stepIndex,
      sourceNodeId: step.sourceNodeId,
      allowedActions: ["cancelReplay"],
    });
  }
  let sourceHistory: StepInputs['sourceHistory'];
  try {
    sourceHistory = parseRoundHistory(deps.saveDir, sourceNode.historyRef);
    verifyFrozenOrders(sourceHistory.frozenOrders);
  } catch {
    throw new RuntimeError('REPLAY_BLOCKED', '原轮历史或冻结命令无法验证', { stepIndex: step.stepIndex });
  }
  if (sourceHistory.digest !== step.sourceHistoryDigest || sourceHistory.ordersDigest !== step.sourceOrdersDigest ||
      sourceHistory.frozenOrders.digest !== step.sourceOrdersDigest) {
    throw new RuntimeError('REPLAY_BLOCKED', '原轮历史或冻结命令已改变，请重新核对来源');
  }
  const stored = readStoredInputs(deps.saveDir, branch, replay.replayId, step.stepIndex);
  const refereeInput = structuredClone(stored?.refereeInput ?? sourceHistory.refereeInput);
  // 历史线上曾获准新增的事件，在本次重推中已经是有原骰的来源事件。
  if (!stored) {
    delete refereeInput.replayDice;
    delete refereeInput.r2Adjudications;
  }
  if (step.rulePath === "R2") {
    delete refereeInput.r2Replay;
    if (step.r2Selection) refereeInput.r2Replay = step.r2Selection;
  }
  return {
    refereeInput,
    ...(stored?.frozenRecon ?? sourceHistory.frozenRecon
      ? { frozenRecon: structuredClone(stored?.frozenRecon ?? sourceHistory.frozenRecon!) }
      : {}),
    ...(stored?.reconRefereeInput ?? sourceHistory.reconRefereeInput
      ? {
          reconRefereeInput: structuredClone(
            stored?.reconRefereeInput ?? sourceHistory.reconRefereeInput!,
          ),
        }
      : {}),
    sourceOrders: structuredClone(sourceHistory.frozenOrders),
    sourceHistory,
  };
}

function r2Source(deps: TimelineDeps, replay: ReplayRecord, branch: TimelineBranchRecord, step: ReplayStepRecord,
  inputs: StepInputs): R2CampaignReplaySource | undefined {
  return step.rulePath === "R2" ? { nodeId: step.sourceNodeId, history: inputs.sourceHistory,
    draftWorkspace: join(branchWorkspaceAbs(deps.saveDir, branch), "replay-dice", replay.replayId),
    actorId: replay.createdBy, registeredAt: replay.createdAt, stamps: step.r2DecisionStamps } : undefined;
}

function ensureBranchRecon(
  deps: TimelineDeps,
  actor: TimelineActor,
  replay: ReplayRecord,
  branch: TimelineBranchRecord,
  step: ReplayStepRecord,
  openingState: CampaignState,
  inputs: StepInputs,
): ReconPublication {
  if (!inputs.frozenRecon || !inputs.reconRefereeInput) {
    throw new RuntimeError("RECON_INPUT_MISSING", "缺少分支侦察决定或裁定输入", {
      hasFrozenReconInput: Boolean(inputs.frozenRecon),
      hasReconRefereeInput: Boolean(inputs.reconRefereeInput),
    });
  }
  verifyFrozenReconOrders(inputs.frozenRecon);
  if (
    inputs.frozenRecon.campaignId !== replay.campaignId ||
    inputs.frozenRecon.turn !== step.openingHour ||
    inputs.reconRefereeInput.turn !== step.openingHour ||
    inputs.reconRefereeInput.targetTurn !== step.closingHour
  ) {
    throw new RuntimeError("RECON_VERSION_MISMATCH", "分支侦察输入时窗不一致");
  }
  const rules = inputs.reconRefereeInput.rules;
  const requestDigest = computeReconRequestDigest({
    campaignId: replay.campaignId,
    openingHour: step.openingHour,
    openingDigest: digestOf(openingState),
    frozenRecon: inputs.frozenRecon,
    referee: inputs.reconRefereeInput,
    ...(rules ? { rules } : {}),
  });
  const branchRoot = branchWorkspaceAbs(deps.saveDir, branch);
  const existing = loadPublishedRecon(deps.saveDir, step.openingHour, {
    workspaceRoot: branchRoot,
  });
  if (existing) {
    if (existing.publication.requestDigest !== requestDigest) {
      throw new RuntimeError("RECON_ALREADY_PUBLISHED", "分支侦察结果已发布且请求不同", {
        openingHour: step.openingHour,
      });
    }
    return existing.publication;
  }
  const result = runReconnaissance(
    openingState,
    inputs.frozenRecon,
    inputs.reconRefereeInput,
    {
      ...(rules ? { rules } : {}),
      ...(deps.logger ? { logger: deps.logger } : {}),
    },
  );
  const timestamp = deps.now();
  const signature = signReconResult(
    result,
    { id: actor.participantId, role: "gm" },
    () => timestamp,
    deps.logger,
  );
  const publication = createReconPublication(result, requestDigest, signature, timestamp);
  publishReconResult({
    saveDir: deps.saveDir,
    publication,
    workspaceRoot: branchRoot,
    ...(deps.logger ? { logger: deps.logger } : {}),
  });
  return publication;
}

function boundOrders(
  step: ReplayStepRecord,
  sourceOrders: FrozenOrders,
  publication: ReconPublication | undefined,
): FrozenOrders {
  if (!publication && sourceOrders.reconDigest) {
    throw new RuntimeError("RECON_VERSION_MISMATCH", "原令绑定侦察但此前置侦察未构建");
  }
  const payload = {
    campaignId: sourceOrders.campaignId,
    turn: step.openingHour,
    decisions: structuredClone(sourceOrders.decisions),
    ...(publication ? { reconDigest: publication.signature.digest } : {}),
  };
  return { ...payload, digest: digestOf(payload) };
}

function applyResolution(
  deps: TimelineDeps,
  actor: TimelineActor,
  replay: ReplayRecord,
  branch: TimelineBranchRecord,
  step: ReplayStepRecord,
  pending: ReplayPendingItem,
  resolution: NonNullable<ResumeReplayInput["resolution"]>,
  inputs: StepInputs,
  now: string,
): void {
  if (pending.kind === "signature_required") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "待签轮次需通过 sign 操作继续");
  }
  if (pending.kind === "source_orders_invalid" || pending.kind === "plan_gap") {
    throw new RuntimeError("REPLAY_BLOCKED", pending.message, {
      pendingItems: [structuredClone(pending)],
      allowedActions: ["cancelReplay"],
    });
  }
  const action = resolution.action ?? "resolve";
  if (resolution.action === "sign") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "当前待裁项不接受该恢复动作");
  }
  let changed = false;
  if (resolution.refereeInput !== undefined) {
    const input = resolution.refereeInput;
    if (
      !input ||
      typeof input !== "object" ||
      typeof input.turn !== "number" ||
      typeof input.targetTurn !== "number" ||
      !input.air ||
      !input.ground ||
      !Array.isArray(input.strikes)
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "人工裁判输入格式无效");
    }
    if (input.turn !== step.openingHour || input.targetTurn !== step.closingHour) {
      throw new RuntimeError("STALE_OPENING", "人工裁判输入时窗与本轮不一致", {
        turn: input.turn,
        targetTurn: input.targetTurn,
        expectedOpeningHour: step.openingHour,
        expectedClosingHour: step.closingHour,
      });
    }
    inputs.refereeInput = structuredClone(input);
    if (inputs.refereeInput.r2Adjudications !== undefined) {
      inputs.refereeInput.r2Adjudications = bindR2Adjudications(inputs.refereeInput.r2Adjudications, actor.participantId, now);
    }
    changed = true;
  }
  if (resolution.rulings !== undefined) {
    if (!Array.isArray(resolution.rulings)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "人工裁定列表无效");
    }
    if (step.rulePath !== "R1") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "传统裁判路径不接受 R1 裁定列表");
    }
    const currentR1 = inputs.refereeInput.r1 ?? {};
    inputs.refereeInput = {
      ...inputs.refereeInput,
      r1: {
        ...currentR1,
        rulings: [
          ...((currentR1 as { rulings?: unknown[] }).rulings ?? []),
          ...structuredClone(resolution.rulings),
        ] as import("../simulation/r1-types.js").R1RulingInput[],
      },
    };
    changed = true;
  }
  if (resolution.frozenRecon !== undefined) {
    inputs.frozenRecon = structuredClone(resolution.frozenRecon);
    changed = true;
  }
  if (resolution.reconRefereeInput !== undefined) {
    inputs.reconRefereeInput = structuredClone(resolution.reconRefereeInput);
    changed = true;
  }
  if (!changed && action !== "retry") {
    throw new RuntimeError(
      "INVALID_RUNTIME_INPUT",
      "恢复请求缺少人工处理内容，请提供裁定、裁判输入或侦察依据",
      { pendingItem: structuredClone(pending), allowedActions: pending.allowedActions },
    );
  }
  writeStoredInputs(
    deps.saveDir,
    branch,
    replay.replayId,
    step.stepIndex,
    step.sourceNodeId,
    inputs,
    now,
  );
  replay.manualResolutions.push({
    stepIndex: step.stepIndex,
    at: now,
    by: actor.participantId,
    action,
    ...(resolution.note ? { note: resolution.note.slice(0, 1000) } : {}),
    ...(pending.code ? { code: pending.code } : {}),
  });
  step.lastErrorCode = undefined;
  step.status = "pending";
  clearPendingForStep(replay, step.stepIndex);
}

function reconcileReplayRecord(
  deps: TimelineDeps,
  view: TimelineView,
  replay: ReplayRecord,
): boolean {
  if (replay.status === "cancelled" || replay.status === "completed") return false;
  const branch = branchForReplay(view, replay);
  const nodes = branchLineage(view, branch);
  let changed = false;
  for (const node of nodes) {
    if (node.replayId !== replay.replayId || node.replayStepIndex === undefined) continue;
    const step = replay.steps[node.replayStepIndex];
    if (!step) continue;
    if (step.status === "committed" && step.nodeId === node.nodeId) continue;
    step.status = "committed";
    step.nodeId = node.nodeId;
    step.statePath = node.stateRef;
    step.stateDigest = node.stateDigest;
    step.committedAt = node.createdAt;
    if (node.historyRef) {
      step.historyPath = node.historyRef;
      try {
        const history = parseRoundHistory(deps.saveDir, node.historyRef);
        step.trialId = history.trialId;
        step.trialResultDigest = history.digest;
        step.signatureDigest = history.signature.digest;
        step.signerParticipantId = history.signature.signerId;
        step.boundOrdersDigest = history.ordersDigest;
        step.committedAt = history.committedAt;
      } catch {
        // 历史校验由后续读取报告；至少恢复已提交进度。
      }
    }
    delete step.lastErrorCode;
    clearPendingForStep(replay, step.stepIndex);
    changed = true;
  }
  if (replay.steps.every((step) => step.status === "committed")) {
    replay.status = "completed";
    changed = true;
    if (replay.pendingItems.length > 0) {
      replay.pendingItems = [];
      changed = true;
    }
  }
  return changed;
}

function signAndCommitStep(
  deps: TimelineDeps,
  actor: TimelineActor,
  view: TimelineView,
  replay: ReplayRecord,
  branch: TimelineBranchRecord,
  step: ReplayStepRecord,
  resolution: NonNullable<ResumeReplayInput["resolution"]>,
): void {
  if (step.rulePath === "R2" && (!resolution.trialId || !resolution.resultDigest)) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "R2 审签须明确绑定当前试算编号和摘要");
  }
  if (resolution.trialId !== undefined && step.trialId !== resolution.trialId) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签试算编号不匹配", {
      expectedTrialId: step.trialId,
      providedTrialId: resolution.trialId,
      allowedActions: ["getReplay"],
    });
  }
  if (resolution.resultDigest !== undefined && step.trialResultDigest !== resolution.resultDigest) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签试算结果摘要不匹配", {
      expectedResultDigest: step.trialResultDigest,
      providedResultDigest: resolution.resultDigest,
      allowedActions: ["getReplay"],
    });
  }
  if (!step.trialId) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签轮次缺少试算编号", {
      stepIndex: step.stepIndex,
    });
  }
  const branchRoot = branchWorkspaceAbs(deps.saveDir, branch);
  const workStore = new WorkStore(deps.saveDir, { workspaceRoot: branchRoot });
  const trialFile = workStore.readTrial(step.openingHour, step.trialId);
  if (!trialFile) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签试算结果文件缺失", {
      stepIndex: step.stepIndex,
      trialId: step.trialId,
    });
  }
  if (view.nodes.get(branch.headNodeId)?.stateDigest !== trialFile.result.openingDigest) {
    throw new RuntimeError('REPLAY_STATE_CONFLICT', '分支期初状态已改变，请取消并重新试算');
  }
  if (trialFile.frozenOrdersDigest !== step.boundOrdersDigest) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签试算绑定的冻结原令已改变", {
      stepIndex: step.stepIndex,
    });
  }
  if (computeResultDigest(trialFile.result) !== step.trialResultDigest) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签试算摘要不一致", {
      stepIndex: step.stepIndex,
    });
  }
  const parentNodeId =
    replay.steps
      .filter((item) => item.stepIndex < step.stepIndex && item.status === "committed")
      .sort((a, b) => b.stepIndex - a.stepIndex)[0]?.nodeId ?? replay.startNodeId;
  const parentNode = view.nodes.get(parentNodeId);
  if (!parentNode) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "重推父节点缺失", { parentNodeId });
  }
  if (branch.headNodeId !== parentNodeId) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "分支头已改变，请先对账", {
      branchId: branch.branchId,
      expectedParentNodeId: parentNodeId,
      currentHeadNodeId: branch.headNodeId,
      allowedActions: ["getReplay"],
    });
  }
  const openingState = nodeStateForView(deps.saveDir, view, parentNode);
  const inputs = loadStepInputs(deps, view, replay, branch, step);
  if (step.rulePath === "R2" && digestOf(inputs.refereeInput.r2Replay ?? null) !== digestOf(trialFile.refereeInput.r2Replay ?? null)) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "当前保留选择与待签候选不一致");
  }
  const reconPublication =
    trialFile.result.reconDigest !== undefined
      ? loadPublishedRecon(deps.saveDir, step.openingHour, { workspaceRoot: branchRoot })
          ?.publication
      : undefined;
  if (trialFile.result.reconDigest && !reconPublication) {
    throw new RuntimeError("RECON_NOT_PUBLISHED", "分支侦察发布节点缺失");
  }
  const bound = boundOrders(step, inputs.sourceOrders, reconPublication);
  if (bound.digest !== trialFile.frozenOrdersDigest || bound.digest !== trialFile.result.ordersDigest) {
    throw new RuntimeError("REPLAY_STATE_CONFLICT", "分支冻结原令绑定与待签试算不一致", {
      stepIndex: step.stepIndex,
    });
  }
  verifyCombatCommit(deps.saveDir, openingState, trialFile.refereeInput, trialFile.result);
  const r2ReplaySource = r2Source(deps, replay, branch, step, inputs);
  verifyR2Trial(deps.saveDir, openingState, bound, trialFile.refereeInput, trialFile.result, reconPublication, r2ReplaySource);
  const now = deps.now();
  const signature = signTrial(trialFile.result, { id: actor.participantId, role: "gm" }, () => now, deps.logger);
  verifySignature(trialFile.result, signature);
  const outcome = commitReplayRound(deps, actor, {
    replay,
    branch,
    step,
    openingState,
    boundFrozenOrders: bound,
    refereeInput: trialFile.refereeInput,
    result: trialFile.result,
    signature,
    trialId: step.trialId,
    ...(r2ReplaySource ? { r2ReplaySource } : {}),
    ...(reconPublication ? { reconPublication } : {}),
    ...(inputs.frozenRecon ? { frozenRecon: inputs.frozenRecon } : {}),
    ...(inputs.reconRefereeInput
      ? { reconRefereeInput: inputs.reconRefereeInput }
      : {}),
    now,
  });
  step.status = "committed";
  step.nodeId = outcome.node.nodeId;
  step.historyPath = outcome.historyPath;
  step.statePath = outcome.statePath;
  step.stateDigest = outcome.stateDigest;
  step.committedAt = outcome.committedAt;
  step.signatureDigest = outcome.signatureDigest;
  step.signerParticipantId = actor.participantId;
  delete step.lastErrorCode;
  clearPendingForStep(replay, step.stepIndex);
  replay.manualResolutions.push({
    stepIndex: step.stepIndex,
    at: now,
    by: actor.participantId,
    action: "sign",
    ...(resolution.note ? { note: resolution.note.slice(0, 1000) } : {}),
  });
}

function advanceReplay(
  deps: TimelineDeps,
  actor: TimelineActor,
  viewArg: TimelineView,
  replay: ReplayRecord,
  resolution?: ResumeReplayInput["resolution"],
): ReplayResult {
  let view = viewArg;
  let changed = reconcileReplayRecord(deps, view, replay);
  let resolved = false;
  if (replay.steps.every((step) => step.status === "committed")) {
    if (replay.status !== "completed") {
      replay.status = "completed";
      replay.pendingItems = [];
      replay.lastError = undefined;
      changed = true;
    }
    if (changed) persistReplay(deps, replay, true);
    return buildReplayResult(deps, replay);
  }
  while (true) {
    if (reconcileReplayRecord(deps, view, replay)) changed = true;
    if (replay.steps.every((step) => step.status === "committed")) {
      replay.status = "completed";
      replay.pendingItems = [];
      replay.lastError = undefined;
      changed = true;
      break;
    }
    const step = replay.steps.find((item) => item.status !== "committed")!;
    const branch = branchForReplay(view, replay);
    if (resolution && !resolved && resolution.action === "sign") {
      const targetStep =
        resolution.stepIndex !== undefined
          ? replay.steps[resolution.stepIndex]
          : resolution.trialId !== undefined
            ? replay.steps.find((item) => item.trialId === resolution.trialId)
            : undefined;
      if (
        targetStep?.status === "committed" &&
        (resolution.trialId === undefined || targetStep.trialId === resolution.trialId)
      ) {
        resolved = true;
        continue;
      }
    }
    if (resolution?.action === "reselect" && !resolved) {
      const choice = r2ReplaySelection.safeParse(resolution.r2Selection);
      if (step.rulePath !== "R2" || !findPendingForStep(replay, step.stepIndex)?.allowedActions.includes("reselect") ||
          !choice.success || (resolution.stepIndex !== undefined && resolution.stepIndex !== step.stepIndex)) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "请为当前 R2 待审轮提交明确的保留方案");
      }
      if (digestOf(step.r2Selection ?? null) === digestOf(choice.data)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "保留方案未改变");
      const at = deps.now();
      const stamps = step.r2DecisionStamps ??= selectionKeys(step.r2Selection).map(key => ({ key, actorId: replay.createdBy, registeredAt: replay.createdAt }));
      for (const key of selectionKeys(choice.data)) {
        if (!stamps.some(item => item.key === key)) stamps.push({ key, actorId: actor.participantId, registeredAt: at });
      }
      step.r2Selection = choice.data;
      step.status = "pending";
      delete step.trialId;
      delete step.trialResultDigest;
      replay.pendingItems = [];
      replay.status = "running";
      replay.manualResolutions.push({ stepIndex: step.stepIndex, at, by: actor.participantId, action: "reselect" });
      persistReplay(deps, replay, true);
      changed = false;
      resolved = true;
      continue;
    }
    if (step.status === "awaiting_signature") {
      if (resolution && !resolved) {
        if (resolution.action !== "sign") {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "当前轮等待独立审签，请使用 sign 动作恢复", {
            stepIndex: step.stepIndex,
            pendingItems: replay.pendingItems,
            allowedActions: ["sign", "cancelReplay"],
          });
        }
        if (resolution.stepIndex !== undefined && resolution.stepIndex !== step.stepIndex) {
          throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签步骤编号不匹配", {
            expectedStepIndex: step.stepIndex,
            providedStepIndex: resolution.stepIndex,
          });
        }
        signAndCommitStep(deps, actor, view, replay, branch, step, resolution);
        resolved = true;
        view = readTimelineView(deps.saveDir);
        replay.status = "running";
        replay.lastError = undefined;
        persistReplay(deps, replay, true);
        changed = false;
        continue;
      }
      if (!step.trialId || !step.trialResultDigest) {
        throw new RuntimeError("REPLAY_STATE_CONFLICT", "待签轮次缺少试算记录", {
          stepIndex: step.stepIndex,
        });
      }
      replacePending(replay, {
        kind: "signature_required",
        stepIndex: step.stepIndex,
        message: "新试算已完成，等待主持人独立审签",
        allowedActions: ["sign", ...(step.rulePath === "R2" ? ["reselect"] : []), "cancelReplay"],
        trialId: step.trialId,
        resultDigest: step.trialResultDigest,
      });
      replay.status = "paused";
      changed = true;
      break;
    }
    const existingPending = findPendingForStep(replay, step.stepIndex);
    if (resolution && !resolved) {
      if (resolution.stepIndex !== undefined && resolution.stepIndex !== step.stepIndex) {
        throw new RuntimeError("REPLAY_STATE_CONFLICT", "恢复步骤编号不匹配", {
          currentStepIndex: step.stepIndex,
          providedStepIndex: resolution.stepIndex,
          allowedActions: ["getReplay"],
        });
      }
      if (!existingPending) {
        throw new RuntimeError("REPLAY_NOT_PENDING", "当前轮没有待处理事项", {
          stepIndex: step.stepIndex,
          allowedActions: ["getReplay"],
        });
      }
      const inputs = loadStepInputs(deps, view, replay, branch, step);
      applyResolution(
        deps,
        actor,
        replay,
        branch,
        step,
        existingPending,
        resolution,
        inputs,
        deps.now(),
      );
      resolved = true;
      changed = true;
    } else if (existingPending) {
      replay.status = "paused";
      break;
    }
    const immutable = immutableGaps(step);
    if (immutable.length > 0) {
      const gap = immutable[0]!;
      const pending = pendingFromImmutable(step, gap);
      step.status = "blocked";
      step.lastErrorCode = gap.code;
      replacePending(replay, pending);
      replay.status = "paused";
      replay.lastError = { code: gap.code, message: gap.message, stepIndex: step.stepIndex };
      changed = true;
      break;
    }
    let inputs: StepInputs;
    try {
      inputs = loadStepInputs(deps, view, replay, branch, step);
    } catch (error) {
      const runtime = toRuntimeError(error, "TIMELINE_STORAGE_ERROR");
      const pending: ReplayPendingItem = {
        kind: "plan_gap",
        stepIndex: step.stepIndex,
        code: runtime.code,
        message: runtime.message,
        allowedActions: ["cancelReplay"],
      };
      step.status = "blocked";
      step.lastErrorCode = runtime.code;
      replacePending(replay, pending);
      replay.status = "paused";
      replay.lastError = { code: runtime.code, message: runtime.message, stepIndex: step.stepIndex };
      changed = true;
      break;
    }
    const ruleGaps = validateRefereeForRulePath(inputs.refereeInput, step.rulePath, {
      ...(step.rulesVersion ? { rulesVersion: step.rulesVersion } : {}),
      ...(step.rulesDigest ? { rulesDigest: step.rulesDigest } : {}),
    }).filter((gap) => gap.blocking);
    if (ruleGaps.length > 0) {
      const pending: ReplayPendingItem = {
        kind: "rules_unavailable",
        stepIndex: step.stepIndex,
        code: ruleGaps[0]!.code,
        message: ruleGaps[0]!.message,
        missing: ruleGaps.flatMap((gap) => gap.missing ?? []),
        details: { gaps: ruleGaps },
        allowedActions: ["provide_ruling", "provide_referee_input", "cancelReplay"],
      };
      step.status = "pending";
      step.lastErrorCode = pending.code;
      replacePending(replay, pending);
      replay.status = "paused";
      replay.lastError = { code: pending.code ?? "RULES_UNAVAILABLE", message: pending.message, stepIndex: step.stepIndex };
      changed = true;
      break;
    }
    if (
      inputs.refereeInput.turn !== step.openingHour ||
      inputs.refereeInput.targetTurn !== step.closingHour
    ) {
      const pending: ReplayPendingItem = {
        kind: "condition_changed",
        stepIndex: step.stepIndex,
        code: "REFEREE_INPUT_INVALID",
        message: "裁判输入时窗与本轮不一致，请补充人工裁判输入",
        allowedActions: ["provide_referee_input", "cancelReplay"],
      };
      step.status = "pending";
      step.lastErrorCode = pending.code;
      replacePending(replay, pending);
      replay.status = "paused";
      changed = true;
      break;
    }
    const parentNodeId =
      replay.steps
        .filter((item) => item.stepIndex < step.stepIndex && item.status === "committed")
        .sort((a, b) => b.stepIndex - a.stepIndex)[0]?.nodeId ?? replay.startNodeId;
    if (branch.headNodeId !== parentNodeId) {
      throw new RuntimeError("REPLAY_STATE_CONFLICT", "分支头与重推进度不一致，请先对账", {
        branchId: branch.branchId,
        expectedParentNodeId: parentNodeId,
        currentHeadNodeId: branch.headNodeId,
        allowedActions: ["getReplay"],
      });
    }
    const parentNode = view.nodes.get(parentNodeId);
    if (!parentNode) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推父节点缺失", { parentNodeId });
    }
    const openingState = nodeStateForView(deps.saveDir, view, parentNode);
    if (openingState.hour !== step.openingHour) {
      const pending: ReplayPendingItem = {
        kind: "plan_gap",
        stepIndex: step.stepIndex,
        code: "REPLAY_ROUND_GAP",
        message: `分支期初 H+${openingState.hour} 与源轮期初 H+${step.openingHour} 不一致`,
        allowedActions: ["cancelReplay"],
      };
      step.status = "blocked";
      step.lastErrorCode = pending.code;
      replacePending(replay, pending);
      replay.status = "paused";
      changed = true;
      break;
    }
    let publication: ReconPublication | undefined;
    if (step.recon.required) {
      if (!inputs.frozenRecon || !inputs.reconRefereeInput) {
        const pending: ReplayPendingItem = {
          kind: "recon_input_missing",
          stepIndex: step.stepIndex,
          code: "RECON_INPUT_MISSING",
          message: "原轮绑定了前置侦察，缺少可重放的侦察决定或裁定输入",
          allowedActions: ["provide_recon", "cancelReplay"],
          details: {
            hasFrozenReconInput: Boolean(inputs.frozenRecon),
            hasReconRefereeInput: Boolean(inputs.reconRefereeInput),
          },
        };
        step.status = "pending";
        step.lastErrorCode = pending.code;
        replacePending(replay, pending);
        replay.status = "paused";
        replay.lastError = { code: pending.code ?? "RECON_INPUT_MISSING", message: pending.message, stepIndex: step.stepIndex };
        changed = true;
        break;
      }
      try {
        publication = ensureBranchRecon(
          deps,
          actor,
          replay,
          branch,
          step,
          openingState,
          inputs,
        );
      } catch (error) {
        const runtime = toRuntimeError(error, "RECON_FAILED");
        const pending: ReplayPendingItem = {
          kind: "recon_failed",
          stepIndex: step.stepIndex,
          code: runtime.code,
          message: runtime.message,
          ...(runtime.details ? { details: runtime.details } : {}),
          allowedActions: ["provide_recon", "cancelReplay"],
        };
        step.status = "pending";
        step.lastErrorCode = runtime.code;
        replacePending(replay, pending);
        replay.status = "paused";
        replay.lastError = { code: runtime.code, message: runtime.message, stepIndex: step.stepIndex };
        changed = true;
        break;
      }
    }
    try {
      const bound = boundOrders(step, inputs.sourceOrders, publication);
      verifyFrozenOrders(bound);
      bindAirOrders(bound, inputs.refereeInput);
      checkTrialIntensity(inputs.refereeInput);
      // A → B → A 仍需新审签。恢复沿用已落盘的修订序号；骰稿独立于候选编号。
      const suffix = step.rulePath === "R2" ? `-v${replay.manualResolutions.length}-${digestOf(inputs.refereeInput).slice(0, 8)}` : "";
      const trialId = `trial-H${padHour(step.openingHour)}-${replay.replayId.slice(-8)}-s${step.stepIndex + 1}${suffix}`;
      const result = runTrial(openingState, bound, inputs.refereeInput, {
        trialId,
        ...(deps.logger ? { logger: deps.logger } : {}),
        ...(publication ? { reconPublication: publication } : {}),
        saveDir: deps.saveDir,
        r2ReplaySource: r2Source(deps, replay, branch, step, inputs),
        draftStore: new R1DraftStore(branchWorkspaceAbs(deps.saveDir, branch), step.rulePath === "R1"
          ? indexReplayR1Dice(step.sourceNodeId, inputs.sourceHistory, inputs.refereeInput) : undefined),
      });
      const unresolved = result.r2?.engagements.find(event => !event.effects.reviewable);
      if (unresolved) {
        const motion = unresolved.effects.motion;
        const reasons = [motion.a, motion.b, ...(unresolved.effects.reinforcementMotion ?? [])]
          .filter(row => row.status === "needs-ruling").map(row => row.reason);
        throw new TrialError("NEEDS_RULING", "3B", "战后行动或控制权存在冲突，请核对路线、授权与裁定", {
          missing: reasons.length ? [...new Set(reasons)] : ["control-conflict"], details: { eventId: unresolved.contest },
        });
      }
      const resultDigest = computeResultDigest(result);
      writeBranchPendingTrial(deps.saveDir, branch, {
        campaignId: replay.campaignId,
        openingHour: step.openingHour,
        trialId,
        frozenOrdersDigest: bound.digest,
        refereeInput: inputs.refereeInput,
        result,
      });
      writeStoredInputs(
        deps.saveDir,
        branch,
        replay.replayId,
        step.stepIndex,
        step.sourceNodeId,
        inputs,
        deps.now(),
      );
      step.status = "awaiting_signature";
      step.trialId = trialId;
      step.trialResultDigest = resultDigest;
      step.boundOrdersDigest = bound.digest;
      if (publication) step.branchReconDigest = publication.signature.digest;
      else delete step.branchReconDigest;
      delete step.lastErrorCode;
      replacePending(replay, {
        kind: "signature_required",
        stepIndex: step.stepIndex,
        message: "新试算已完成，等待主持人独立审签",
        allowedActions: ["sign", ...(step.rulePath === "R2" ? ["reselect"] : []), "cancelReplay"],
        trialId,
        resultDigest,
      });
      replay.status = "paused";
      replay.lastError = undefined;
      changed = true;
      break;
    } catch (error) {
      let pending: ReplayPendingItem;
      if (error instanceof TrialError) {
        pending = pendingTrialError(step, error);
      } else {
        const runtime = toRuntimeError(error, "TRIAL_FAILED");
        pending = {
          kind: CONDITION_CHANGED_CODES.has(runtime.code) ? "condition_changed" : "trial_failed",
          stepIndex: step.stepIndex,
          code: runtime.code,
          message: runtime.message,
          ...(runtime.details ? { details: runtime.details } : {}),
          allowedActions: ["provide_referee_input", "cancelReplay"],
        };
      }
      if (step.rulePath === "R2") pending.allowedActions = ["reselect", "provide_referee_input", "cancelReplay"];
      step.status = "pending";
      step.lastErrorCode = pending.code;
      replacePending(replay, pending);
      replay.status = "paused";
      replay.lastError = {
        code: pending.code ?? "TRIAL_FAILED",
        message: pending.message,
        stepIndex: step.stepIndex,
      };
      changed = true;
      break;
    }
  }
  if (changed) persistReplay(deps, replay, true);
  return buildReplayResult(deps, replay);
}

export function startReplay(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: StartReplayInput,
): ReplayResult {
  return runTimelineWrite(deps, actor, "timeline_start_replay", input, (view) => {
    if (!input.branchId) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "开启重推须指定目标分支");
    }
    const branch = view.branches.get(input.branchId);
    if (!branch) {
      throw new RuntimeError("UNKNOWN_BRANCH", "目标分支不存在", {
        branchId: input.branchId,
      });
    }
    if (branch.branchId === view.formalBranchId) {
      throw new RuntimeError("BRANCH_READ_ONLY", "正式线不可直接重推，请先建立独立分支", {
        branchId: branch.branchId,
      });
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== branch.revision) {
      throw new RuntimeError("VERSION_CONFLICT", "目标分支版本已改变", {
        conflict: "branch_revision",
        branchId: branch.branchId,
        expectedVersion: input.expectedVersion,
        currentVersion: branch.revision,
        allowedActions: ["refresh", "startReplay"],
      });
    }
    if (
      input.expectedHeadNodeId !== undefined &&
      input.expectedHeadNodeId !== branch.headNodeId
    ) {
      throw new RuntimeError("BRANCH_HEAD_CONFLICT", "目标分支头已改变", {
        branchId: branch.branchId,
        expectedHeadNodeId: input.expectedHeadNodeId,
        currentHeadNodeId: branch.headNodeId,
        currentVersion: branch.revision,
      });
    }
    const active = activeReplayForBranch(deps.saveDir, branch.branchId);
    if (active) {
      throw new RuntimeError("REPLAY_STATE_CONFLICT", "该分支已有进行中的重推任务", {
        activeReplayId: active.replayId,
        status: active.status,
        allowedActions: ["getReplay", "resumeReplay", "cancelReplay"],
      });
    }
    const startNode = view.nodes.get(branch.headNodeId);
    if (!startNode) {
      throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "分支头节点缺失", {
        nodeId: branch.headNodeId,
      });
    }
    const startState = nodeStateForView(deps.saveDir, view, startNode);
    const plan = buildReplayPlan(deps.saveDir, view, {
      targetBranch: branch,
      startNode,
      startState,
      ...(input.sourceBranchId ? { sourceBranchId: input.sourceBranchId } : {}),
      targetNodeId: input.targetNodeId,
    });
    const selections = new Map<number, NonNullable<ReplayStepRecord["r2Selection"]>>();
    if (input.r2Selections !== undefined) {
      if (!Array.isArray(input.r2Selections) || input.r2Selections.length > plan.steps.length) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "R2 重推选择数量无效");
      }
      for (const row of input.r2Selections) {
        const parsed = r2ReplaySelection.safeParse(row?.selection);
        if (!row || !parsed.success || selections.has(row.openingHour) || !plan.steps.some(step => step.rulePath === "R2" && step.openingHour === row.openingHour)) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "R2 重推选择未对应到唯一来源轮");
        }
        selections.set(row.openingHour, parsed.data);
      }
    }
    const replayId = `replay-${digestOf({
      campaignId: view.campaignId,
      branchId: branch.branchId,
      operationId: input.operationId,
    }).slice(0, 16)}`;
    const now = deps.now();
    const replay: ReplayRecord = {
      schemaVersion: 1,
      replayId,
      campaignId: view.campaignId,
      targetBranchId: branch.branchId,
      sourceBranchId: plan.sourceBranch.branchId,
      targetNodeId: plan.targetNode.nodeId,
      sourceHeadNodeId: plan.sourceHeadNodeId,
      startNodeId: branch.headNodeId,
      status: "running",
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.participantId,
      steps: plan.steps.map((step) => ({ ...step, status: "pending" as const,
        ...(selections.has(step.openingHour) ? { r2Selection: selections.get(step.openingHour)! } : {}) })),
      pendingItems: [],
      sourceCorrections: plan.sourceCorrections,
      manualResolutions: [],
    };
    writeReplayRecord(deps.saveDir, replay);
    return advanceReplay(deps, actor, view, replay);
  });
}

export function getReplay(
  deps: TimelineDeps,
  input: GetReplayInput,
): ReplayResult {
  // 恢复可能补写已提交轮次，必须和签署/取消串行，避免旧读覆盖进度。
  return withFileLock(`${deps.saveDir}/${TIMELINE_LOCK}`, () => {
    throw new RuntimeError('VERSION_CONFLICT', '时间线正在写入，请刷新后重试');
  }, () => {
    const view = readTimelineView(deps.saveDir);
    const replay = readReplayRecord(deps.saveDir, input.replayId);
    if (replay.campaignId !== view.campaignId) {
      throw new RuntimeError('TIMELINE_STORAGE_ERROR', '重推任务与当前战局不一致');
    }
    if (reconcileReplayRecord(deps, view, replay)) {
      replay.updatedAt = deps.now();
      writeReplayRecord(deps.saveDir, replay);
    }
    return buildReplayResult(deps, replay);
  });
}

export function resumeReplay(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: ResumeReplayInput,
): ReplayResult {
  return runTimelineWrite(deps, actor, "timeline_resume_replay", input, (view) => {
    const replay = readReplayRecord(deps.saveDir, input.replayId);
    if (replay.campaignId !== view.campaignId) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推任务与当前战局不一致");
    }
    if (
      input.expectedVersion !== undefined &&
      input.expectedVersion !== replay.version
    ) {
      throw new RuntimeError("VERSION_CONFLICT", "重推任务版本已改变", {
        conflict: "replay_version",
        replayId: replay.replayId,
        expectedVersion: input.expectedVersion,
        currentVersion: replay.version,
        allowedActions: ["getReplay"],
      });
    }
    if (replay.status === "completed") {
      throw new RuntimeError("REPLAY_ALREADY_COMPLETED", "重推任务已完成", {
        replayId: replay.replayId,
        allowedActions: ["getReplay", "compare", "activate"],
      });
    }
    if (replay.status === "cancelled") {
      throw new RuntimeError("REPLAY_CANCELLED", "重推任务已取消", {
        replayId: replay.replayId,
        allowedActions: ["getReplay", "fork"],
      });
    }
    if (!input.resolution && replay.pendingItems.length > 0) {
      throw new RuntimeError("REPLAY_PENDING", "重推任务等待人工处理", {
        replayId: replay.replayId,
        currentVersion: replay.version,
        pendingItems: replay.pendingItems,
        allowedActions: ["resumeReplay", "cancelReplay"],
      });
    }
    const copy = structuredClone(replay);
    const result = advanceReplay(deps, actor, view, copy, input.resolution);
    return result;
  });
}

export function cancelReplay(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: CancelReplayInput,
): ReplayResult {
  return runTimelineWrite(deps, actor, "timeline_cancel_replay", input, (view) => {
    const replay = readReplayRecord(deps.saveDir, input.replayId);
    if (replay.campaignId !== view.campaignId) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推任务与当前战局不一致");
    }
    if (
      input.expectedVersion !== undefined &&
      input.expectedVersion !== replay.version
    ) {
      throw new RuntimeError("VERSION_CONFLICT", "重推任务版本已改变", {
        conflict: "replay_version",
        replayId: replay.replayId,
        expectedVersion: input.expectedVersion,
        currentVersion: replay.version,
        allowedActions: ["getReplay"],
      });
    }
    if (replay.status === "completed") {
      throw new RuntimeError("REPLAY_ALREADY_COMPLETED", "重推任务已完成，不能取消", {
        replayId: replay.replayId,
        allowedActions: ["getReplay", "compare", "activate"],
      });
    }
    if (replay.status === "cancelled") {
      throw new RuntimeError("REPLAY_CANCELLED", "重推任务已取消", {
        replayId: replay.replayId,
        allowedActions: ["getReplay", "fork"],
      });
    }
    const copy = structuredClone(replay);
    copy.status = "cancelled";
    copy.pendingItems = [];
    copy.lastError = undefined;
    if (input.reason) {
      copy.manualResolutions.push({
        stepIndex: copy.steps.find((step) => step.status !== "committed")?.stepIndex ?? copy.steps.length,
        at: deps.now(),
        by: actor.participantId,
        action: "cancel",
        note: input.reason.slice(0, 1000),
      });
    }
    persistReplay(deps, copy, true);
    return buildReplayResult(deps, copy);
  });
}
