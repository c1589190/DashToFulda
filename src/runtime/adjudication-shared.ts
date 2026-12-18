import type { CampaignState } from "../model/campaign.js";
import { isSeatId } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { computeResultDigest, signTrial, verifySignature } from "../simulation/signing.js";
import { R1DraftStore } from "../simulation/r1-draft-store.js";
import { runTrial } from "../simulation/trial.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import type { RefereeInput, TrialResult } from "../simulation/types.js";
import type { RunContext } from "./core.js";
import { loadOfficialState } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireFrozenOrders, requireRoundVersion } from "./workflow.js";
import { buildReviewSummary, diffTrialResults, trialSummary } from "./trial-diff.js";
import type { ActorSnapshot } from "./types.js";
import type {
  AdjudicationDraft,
  AdjudicationDraftVersion,
  AdjudicationTask,
  RoundWorkFile,
  TrialRecord,
} from "./work-types.js";

export function snapshot(ctx: RunContext): ActorSnapshot {
  return {
    participantId: ctx.auth.participant.id,
    actorId: ctx.auth.participant.id,
    role: ctx.auth.host ? "host" : "gm",
  };
}

export function requireNoPublished(round: RoundWorkFile): void {
  if (round.phase === "published") {
    throw new RuntimeError("ROUND_ALREADY_PUBLISHED", "本轮已正式发布，不能修改裁判工作");
  }
}

export function requireFrozenPhase(round: RoundWorkFile): void {
  requireNoPublished(round);
  if (round.phase !== "orders_frozen" && round.phase !== "signed") {
    throw new RuntimeError("INVALID_ROUND_STATE", "正式命令尚未冻结", {
      phase: round.phase,
    });
  }
  requireFrozenOrders(round);
}

export function requireDraftAccess(
  ctx: RunContext, round: RoundWorkFile, draft: AdjudicationDraft, taskId?: string,
): void {
  const task = round.tasks.find((item) => item.taskId === draft.taskId);
  if (!ctx.auth.host && (!task || !ctx.auth.canReadTask(task))) {
    throw new RuntimeError("TASK_NOT_ASSIGNED", "当前 GM 未获分配工作稿所属任务");
  }
  if (taskId !== undefined && taskId !== draft.taskId) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "工作稿与指定任务不匹配");
  }
}

export function draftRevisionDigest(round: RoundWorkFile): string {
  return digestOf(round.drafts.map(({ draftId, currentVersion }) => [draftId, currentVersion]));
}

export function invalidateSignature(round: RoundWorkFile): void {
  if (round.phase === "signed" || round.signed) {
    delete round.signed;
    round.phase = "orders_frozen";
  }
}

export function allActionIds(round: RoundWorkFile): string[] {
  const ids: string[] = [];
  if (!round.frozenOrders) return ids;
  for (const decision of Object.values(round.frozenOrders.decisions)) {
    for (const action of decision.actions ?? []) ids.push(action.actionId);
  }
  return ids;
}

export function validateActionIds(round: RoundWorkFile, ids: string[] | undefined): string[] {
  const known = new Set(allActionIds(round));
  const list = ids ?? [...known];
  for (const id of list) {
    if (!known.has(id)) {
      throw new RuntimeError("UNKNOWN_ACTION", "裁判工作稿引用未知行动编号", { actionId: id });
    }
  }
  return [...new Set(list)];
}

export function nextSequence(round: RoundWorkFile): number {
  const sequence = round.nextSequence + 1;
  round.nextSequence = sequence;
  return sequence;
}
export function tableExists(taskId: string | undefined): boolean {
  return taskId !== undefined;
}
