import { digestOf } from "../storage/digest.js";
import { requireFrozenOrders } from "./workflow.js";
import type { RefereeInput } from "../simulation/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import {
  invalidateSignature,
  requireDraftAccess,
  nextSequence,
  requireFrozenPhase,
  snapshot,
  validateActionIds,
} from "./adjudication-shared.js";
import type {
  AdjudicationDraft,
  AdjudicationDraftVersion,
  RoundWorkFile,
} from "./work-types.js";

export interface DraftSaveInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  taskId?: string;
  draftId?: string;
  refereeInput?: RefereeInput;
  notes?: string;
  openQuestions?: string[];
  rulings?: import("../simulation/r1-types.js").R1RulingInput[];
  revisionReason?: string;
  actionIds?: string[];
}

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

import { requireJudge } from './review.js';

export function saveAdjudicationDraft(
  ctx: RunContext,
  input: DraftSaveInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("adjudication.write");
  requireFrozenPhase(round);
  requireJudge(ctx,round);
  const now = ctx.deps.now();
  const task = input.taskId
    ? round.tasks.find((item) => item.taskId === input.taskId)
    : undefined;
  if (input.taskId && !task) throw new RuntimeError("UNKNOWN_TASK", "裁判任务不存在");
  if (task) {
    if (!ctx.auth.host && task.assignedToParticipantId !== ctx.auth.participant.id) {
      throw new RuntimeError("TASK_NOT_ASSIGNED", "当前 GM 未获分配该任务");
    }
    if (ctx.auth.delegationFor("adjudication.write", undefined, task.taskId) === undefined && !ctx.auth.host && !ctx.auth.roles.has("gm")) {
      throw new RuntimeError("PERMISSION_DENIED", "无权读取该任务");
    }
  } else if (!ctx.auth.host) {
    const hasTask = round.tasks.some(
      (item) => item.assignedToParticipantId === ctx.auth.participant.id,
    );
    if (!hasTask) throw new RuntimeError("TASK_NOT_ASSIGNED", "GM 需要先被分派任务");
  }
  const frozenOrders = requireFrozenOrders(round);
  const existing = input.draftId
    ? round.drafts.find((item) => item.draftId === input.draftId)
    : undefined;
  if (input.draftId && !existing) throw new RuntimeError("UNKNOWN_DRAFT", "裁判工作稿不存在");
  if (existing) {
    requireDraftAccess(ctx, round, existing, input.taskId);
    if (input.expectedVersion === undefined) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "修改工作稿必须提供预期版本");
    }
    if (input.expectedVersion !== existing.currentVersion) {
      throw new RuntimeError("VERSION_CONFLICT", "工作稿版本已改变", {
        expectedVersion: input.expectedVersion,
        currentVersion: existing.currentVersion,
      });
    }
  } else if (input.expectedVersion !== undefined && input.expectedVersion !== 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "新建工作稿不能指定非零预期版本");
  }
  if (input.refereeInput !== undefined) validateRefereeShape(input.refereeInput, round);
  const draftTaskId = existing?.taskId ?? task?.taskId;
  if (!ctx.auth.host && !draftTaskId) {
    throw new RuntimeError("TASK_NOT_ASSIGNED", "新建工作稿需指定本人负责的任务");
  }
  const actionIds = validateActionIds(
    round,
    input.actionIds ?? (task?.relatedActionIds.length ? task.relatedActionIds : existing?.actionIds),
  );
  const previousVersion = existing?.versions.find((item) => item.version === existing.currentVersion);
  const versionNumber = existing ? existing.currentVersion + 1 : 1;
  const refereeInput =
    input.refereeInput !== undefined
      ? structuredClone(input.refereeInput)
      : previousVersion?.refereeInput
        ? structuredClone(previousVersion.refereeInput)
        : undefined;
  const notes = input.notes !== undefined ? input.notes : previousVersion?.notes;
  const openQuestions =
    input.openQuestions !== undefined
      ? [...input.openQuestions]
      : previousVersion?.openQuestions
        ? [...previousVersion.openQuestions]
        : [];
  const rulings =
    input.rulings !== undefined
      ? structuredClone(input.rulings)
      : previousVersion?.rulings
        ? structuredClone(previousVersion.rulings)
        : undefined;
  const version: AdjudicationDraftVersion = {
    version: versionNumber,
    frozenOrdersDigest: frozenOrders.digest,
    actionIds,
    ...(refereeInput ? { refereeInput } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(openQuestions.length > 0 ? { openQuestions } : {}),
    ...(rulings ? { rulings } : {}),
    ...(input.revisionReason ? { revisionReason: input.revisionReason } : {}),
    contentDigest: digestOf({
      frozenOrdersDigest: frozenOrders.digest,
      actionIds,
      refereeInput: refereeInput ?? null,
      notes: notes ?? null,
      openQuestions,
      rulings: rulings ?? null,
    }),
    createdBy: snapshot(ctx),
    createdAt: now,
  };
  let draft: AdjudicationDraft;
  if (existing) {
    existing.versions.push(version);
    existing.currentVersion = versionNumber;
    existing.frozenOrdersDigest = frozenOrders.digest;
    existing.actionIds = actionIds;
    existing.updatedAt = now;
    existing.status = "draft";
    draft = existing;
  } else {
    const draftId = input.draftId?.trim() ?? `draft-${nextSequence(round)}`;
    if (round.drafts.some((item) => item.draftId === draftId)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "工作稿编号已存在");
    }
    draft = {
      draftId,
      ...(draftTaskId ? { taskId: draftTaskId } : {}),
      status: "draft",
      currentVersion: 1,
      frozenOrdersDigest: frozenOrders.digest,
      actionIds,
      versions: [version],
      createdAt: now,
      updatedAt: now,
    };
    round.drafts.push(draft);
  }
  if (task) {
    task.status = "in_progress";
    task.version += 1;
    if (input.openQuestions) task.openQuestions = [...input.openQuestions];
    task.updatedAt = now;
  }
  invalidateSignature(round);
  return {
    draftId: draft.draftId,
    taskId: draft.taskId,
    version: versionNumber,
    contentDigest: version.contentDigest,
    hasRefereeInput: Boolean(refereeInput),
    actionIds,
    counts: { drafts: round.drafts.length, versions: draft.versions.length },
  };
}
