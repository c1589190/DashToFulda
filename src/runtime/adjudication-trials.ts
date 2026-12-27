import { AwaitingDice, type DiceChoice } from '../simulation/interactive-dice.js';
import { beginDice } from './dice-session.js';
import { bindAirOrders } from "./gm-worksheet.js";
import { checkIntensityOverrides } from './review-intensity.js';
import { verifyExternalReview } from './external-review.js';
import { checkTrialIntensity } from '../simulation/r1-intensity.js';
import { requireJudge, requireApproval, reviewedFile, submitForReview } from './review.js';
import { checkReplay, checkReplayResult } from './review-replay.js';
import { digestOf } from "../storage/digest.js";
import { computeResultDigest, signTrial, verifySignature } from "../simulation/signing.js";
import { verifyCombatCommit } from "../simulation/combat-selection.js";
import { R1DraftStore } from "../simulation/r1-draft-store.js";
import { bindR2Adjudications } from "../simulation/r2-campaign-adjudication.js";
import { runTrial, verifyR2Trial } from "../simulation/trial.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { RunContext } from "./core.js";
import { loadOfficialState } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireFrozenOrders, requireRoundVersion } from "./workflow.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import { buildReviewSummary, diffTrialResults, trialSummary } from "./trial-diff.js";
import {
  allActionIds,
  invalidateSignature,
  draftRevisionDigest,
  requireDraftAccess,
  nextSequence,
  requireFrozenPhase,
  snapshot,
} from "./adjudication-shared.js";
import type {
  AdjudicationDraft,
  AdjudicationDraftVersion,
  RoundWorkFile,
  TrialRecord,
} from "./work-types.js";

function validateRefereeShape(referee: RefereeInput, round: RoundWorkFile): void {
  if (!referee || typeof referee !== "object") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "裁判输入格式无效");
  }
  if (
    typeof referee.turn !== "number" ||
    typeof referee.targetTurn !== "number" ||
    !referee.air ||
    !referee.ground ||
    !Array.isArray(referee.strikes)
  ) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "裁判输入缺少必要字段");
  }
  if (referee.turn !== round.openingHour || referee.targetTurn !== round.targetHour) {
    throw new RuntimeError("STALE_OPENING", "裁判输入时窗与本轮期初不一致", {
      turn: referee.turn,
      targetTurn: referee.targetTurn,
      openingHour: round.openingHour,
      targetHour: round.targetHour,
    });
  }
}

export interface TrialRunInput {
  operationId: string;
  openingHour?: number;
  taskId?: string;
  draftId?: string;
  draftVersion?: number;
  refereeInput?: RefereeInput;
  trialId?: string;
}

function resolveDraft(
  ctx: RunContext,
  round: RoundWorkFile,
  input: TrialRunInput,
): { draft?: AdjudicationDraft; version?: AdjudicationDraftVersion; refereeInput?: RefereeInput } {
  if (input.draftId) {
    const draft = round.drafts.find((item) => item.draftId === input.draftId);
    if (!draft) throw new RuntimeError("UNKNOWN_DRAFT", "裁判工作稿不存在");
    requireDraftAccess(ctx, round, draft, input.taskId);
    const version = draft.versions.find(
      (item) => item.version === (input.draftVersion ?? draft.currentVersion),
    );
    if (!version) throw new RuntimeError("UNKNOWN_DRAFT", "工作稿版本不存在");
    return { draft, version, ...(version.refereeInput ? { refereeInput: version.refereeInput } : {}) };
  }
  if (input.taskId) {
    const drafts = round.drafts.filter((item) => item.taskId === input.taskId);
    const draft = drafts[drafts.length - 1];
    if (draft) {
      const version = draft.versions.find((item) => item.version === draft.currentVersion);
      if (version?.refereeInput) {
        return { draft, version, refereeInput: version.refereeInput };
      }
    }
  }
  return {};
}

export function runRoundTrial(
  ctx: RunContext,
  input: TrialRunInput,
  round: RoundWorkFile,
  choice?: DiceChoice,
) {
  ctx.auth.require("trial.run");
  requireFrozenPhase(round);
  requireJudge(ctx,round);
  const frozenOrders = requireFrozenOrders(round);
  if (input.taskId) {
    const task = round.tasks.find((item) => item.taskId === input.taskId);
    if (!task) throw new RuntimeError("UNKNOWN_TASK", "裁判任务不存在");
    if (!ctx.auth.host && task.assignedToParticipantId !== ctx.auth.participant.id) {
      throw new RuntimeError("TASK_NOT_ASSIGNED", "当前 GM 未获分配该任务");
    }
  } else if (!ctx.auth.host) {
    const hasTask = round.tasks.some(
      (item) => item.assignedToParticipantId === ctx.auth.participant.id,
    );
    if (!hasTask) throw new RuntimeError("TASK_NOT_ASSIGNED", "GM 需要先被分派任务");
  }
  const resolved = resolveDraft(ctx, round, input);
  const refereeInput =
    input.refereeInput !== undefined
      ? structuredClone(input.refereeInput)
      : resolved.refereeInput
        ? structuredClone(resolved.refereeInput)
        : undefined;
  if (!refereeInput) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少可用于试算的裁判输入");
  }
  validateRefereeShape(refereeInput, round);
  bindAirOrders(frozenOrders, refereeInput);
  const revision=round.review?.revision;
  const source=revision && reviewedFile(ctx,round,revision.sourceTrialId);
  if (revision && source) checkReplay(source.refereeInput,refereeInput,revision.scope,revision.eventIds);
  if (input.trialId !== undefined && !/^[A-Za-z0-9_.-]{1,64}$/.test(input.trialId)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "试算编号格式无效");
  }
  const sequence = nextSequence(round);
  const trialId =
    input.trialId ?? `trial-H${String(round.openingHour).padStart(3, "0")}-${sequence}`;
  if (ctx.deps.store.readTrial(round.openingHour, trialId)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "试算编号已存在");
  }
  const now = ctx.deps.now();
  const createdBy = snapshot(ctx);
  const state = loadOfficialState(ctx.deps.saveDir);
  const reconPublication = round.reconPublication
    ? loadPublishedRecon(ctx.deps.saveDir, round.openingHour)?.publication
    : undefined;
  if (round.reconPublication && !reconPublication) {
    throw new RuntimeError("RECON_NOT_PUBLISHED", "侦察发布节点缺失");
  }
  const resume={...input,trialId,refereeInput};
  const gate=beginDice(ctx,round,resume,choice);
  let result: TrialResult;
  try {
    checkTrialIntensity(refereeInput);
    if (refereeInput.r2Adjudications !== undefined) {
      refereeInput.r2Adjudications = bindR2Adjudications(refereeInput.r2Adjudications, ctx.auth.participant.id, now,
        source?.refereeInput.r2Adjudications, source?.result.r2);
    }
    result = runTrial(state, frozenOrders, refereeInput, {
      trialId,dice:gate,
      ...(ctx.deps.logger ? { logger: ctx.deps.logger } : {}),
      ...(reconPublication ? { reconPublication } : {}),
      saveDir: ctx.deps.saveDir,
      draftStore: new R1DraftStore(ctx.deps.saveDir),
    });
  } catch (error) {
    if(error instanceof AwaitingDice && gate && round.interactiveDice){
      Object.assign(round.interactiveDice,{pending:error.event,resume,results:gate.results});
      return {status:'awaiting_dice' as const,trialId,eventId:error.event.eventId,counts:{trials:round.trials.length}};
    }
    if(choice) throw error;
    const runtime = toRuntimeError(error);
    const failure: TrialRecord = {
      trialId,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(resolved.draft ? { draftId: resolved.draft.draftId } : {}),
      ...(resolved.version ? { draftVersion: resolved.version.version } : {}),
      status: "failed",
      errorCode: runtime.code,
      ...(typeof runtime.details?.phase === "string" ? { errorPhase: runtime.details.phase } : {}),
      ...(Array.isArray(runtime.details?.missing)
        ? { missing: runtime.details.missing as string[] }
        : {}),
      createdBy,
      createdAt: now,
    };
    round.trials.push(failure);
    return {
      status: runtime.code === "NEEDS_RULING" ? ("needs_ruling" as const) : ("failed" as const),
      trialId,
      errorCode: runtime.code,
      phase: runtime.details?.phase,
      missing: runtime.details?.missing,
      counts: { trials: round.trials.length, failed: 1 },
    };
  }
  if (revision && source) checkReplayResult(source.result,result,revision.scope,revision.eventIds);
  checkIntensityOverrides(round,result,refereeInput);
  const resultDigest = computeResultDigest(result);
  if(gate && round.interactiveDice){
    const needsRuling=result.r2?.engagements.filter(row=>!row.effects.reviewable).length;
    round.interactiveDice={enabled:true,results:gate.results,completed:{trialId,digest:resultDigest,needsRuling}};
  }
  const previousRecord = [...round.trials]
    .reverse()
    .find((item) => item.status === "completed" && item.resultDigest && item.trialId !== trialId);
  let previousFile: { trialId: string; result: TrialResult } | undefined;
  if (previousRecord) {
    const raw = ctx.deps.store.readTrial(round.openingHour, previousRecord.trialId);
    if (raw) previousFile = { trialId: previousRecord.trialId, result: raw.result };
  }
  const diff = previousFile
    ? diffTrialResults(previousFile, { trialId, result })
    : undefined;
  const summary = trialSummary(result);
  const record: TrialRecord = {
    trialId,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(resolved.draft ? { draftId: resolved.draft.draftId } : {}),
    ...(resolved.version ? { draftVersion: resolved.version.version } : {}),
    status: "completed",
    draftRevisionDigest: draftRevisionDigest(round),
    refereeDigest: digestOf(refereeInput),
    ...(result.rulesVersion ? { refereeVersion: result.rulesVersion } : {}),
    ...(result.rulesDigest ? { rulesDigest: result.rulesDigest } : {}),
    resultDigest,
    summary,
    ...(diff ? { diff } : {}),
    ...(result.r1?.receipts
      ? {
          receipts: result.r1.receipts.map((item) => ({
            actionId: item.actionId,
            status: item.status,
            ...(item.reason ? { reason: item.reason } : {}),
          })),
        }
      : {}),
    ...(result.r1?.replay?.conflicts?.length
      ? { resourceConflicts: [...result.r1.replay.conflicts] }
      : {}),
    createdBy,
    createdAt: now,
  };
  ctx.deps.store.writeTrial({
    schemaVersion: 1,
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    trialId,
    frozenOrdersDigest: frozenOrders.digest,
    refereeInput,
    result,
  });
  round.trials.push(record);
  invalidateSignature(round);
  submitForReview(ctx,round,record);
  return {
    status: "completed" as const,
    trialId,
    resultDigest,
    draftId: resolved.draft?.draftId,
    draftVersion: resolved.version?.version,
    summary,
    diff,
    counts: {
      phases: result.phases.length,
      events: result.events.length,
      receipts: record.receipts?.length ?? 0,
    },
  };
}

export interface TrialSignInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  trialId?: string;
}

export function signRoundTrial(
  ctx: RunContext,
  input: TrialSignInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("trial.sign");
  if(round.interactiveDice?.pending)throw new RuntimeError('INVALID_ROUND_STATE','本轮仍有未提交的骰点');
  requireFrozenPhase(round);
  if (round.phase !== "orders_frozen") {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前已签署，请重新试算后再签");
  }
  requireRoundVersion(round, input.expectedVersion);
  if (ctx.auth.participant.id === "gm-synthetic" || !ctx.auth.has("trial.sign")) {
    throw new RuntimeError("SYNTHETIC_SIGNER_FORBIDDEN", "签署人必须来自当前授权");
  }
  const completed = round.trials.filter((item) => item.status === "completed" && item.resultDigest);
  const record = input.trialId
    ? completed.find((item) => item.trialId === input.trialId)
    : completed[completed.length - 1];
  if (!record) throw new RuntimeError("TRIAL_NOT_COMPLETED", "没有可签署的已完成试算");
  verifyExternalReview(ctx,round,'orders');
  requireApproval(ctx,round,record.trialId,record.resultDigest!);
  const draft = round.drafts.find((item) => item.draftId === record.draftId);
  if (record !== completed[completed.length - 1] ||
      (record.draftId && draft?.currentVersion !== record.draftVersion) ||
      (record.draftRevisionDigest !== undefined && record.draftRevisionDigest !== draftRevisionDigest(round))) {
    throw new RuntimeError("VERSION_CONFLICT", "试算或工作稿版本已变更，请核对最新试算");
  }
  const trialFile = ctx.deps.store.readTrial(round.openingHour, record.trialId);
  if (!trialFile) throw new RuntimeError("TRIAL_NOT_COMPLETED", "试算结果文件缺失");
  if (computeResultDigest(trialFile.result) !== record.resultDigest) {
    throw new RuntimeError("TRIAL_DIGEST_MISMATCH", "试算结果摘要与记录不一致");
  }
  if (trialFile.frozenOrdersDigest !== round.frozenOrders?.digest) {
    throw new RuntimeError("TRIAL_DIGEST_MISMATCH", "试算绑定的冻结原令已改变");
  }
  const opening = loadOfficialState(ctx.deps.saveDir);
  if (digestOf(opening) !== trialFile.result.openingDigest || digestOf(trialFile.refereeInput) !== trialFile.result.refereeDigest) {
    throw new RuntimeError("TRIAL_DIGEST_MISMATCH", "试算期初或裁判输入已改变，请重新试算");
  }
  verifyCombatCommit(ctx.deps.saveDir, opening, trialFile.refereeInput, trialFile.result);
  if (trialFile.result.rulesVersion === "R2") {
    const recon = loadPublishedRecon(ctx.deps.saveDir, round.openingHour)?.publication;
    verifyR2Trial(ctx.deps.saveDir, opening, requireFrozenOrders(round), trialFile.refereeInput, trialFile.result, recon);
  }
  const now = ctx.deps.now();
  const signature = signTrial(
    trialFile.result,
    { id: ctx.auth.participant.id, role: "gm" },
    () => now,
    ctx.deps.logger,
  );
  verifySignature(trialFile.result, signature);
  round.signed = {
    trialId: record.trialId,
    digest: signature.digest,
    signerParticipantId: ctx.auth.participant.id,
    signerId: signature.signerId,
    signedAt: now,
    signature,
  };
  round.phase = "signed";
  return {
    phase: round.phase,
    trialId: record.trialId,
    digest: signature.digest,
    signerId: signature.signerId,
    signedAt: now,
    counts: { signed: 1 },
  };
}

export { buildReviewSummary };
export function reviewCurrentRound(round: RoundWorkFile) {
  return buildReviewSummary(round);
}
export function frozenActionIdsForRound(round: RoundWorkFile): string[] {
  return allActionIds(round);
}
