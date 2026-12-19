import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import { requireFrozenOrders, requireRoundVersion } from "./workflow.js";
import {
  nextSequence,
  requireFrozenPhase,
  requireNoPublished,
  snapshot,
  validateActionIds,
} from "./adjudication-shared.js";
import type { ActorSnapshot } from "./types.js";
import type { AdjudicationTask, RoundWorkFile } from "./work-types.js";

export interface TaskAssignInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  taskId?: string;
  assigneeParticipantId: string;
  phase?: AdjudicationTask["phase"];
  theater?: AdjudicationTask["theater"];
  relatedActionIds?: string[];
  allowedMaterials?: string[];
  dependsOn?: string[];
  openQuestions?: string[];
}

export function assignAdjudicationTask(
  ctx: RunContext,
  input: TaskAssignInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("adjudication.assign");
  requireFrozenPhase(round);
  requireRoundVersion(round, input.expectedVersion);
  const assignee = ctx.campaign.participants[input.assigneeParticipantId];
  if (!assignee || assignee.status !== "active") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "任务负责人不存在或已撤权");
  }
  const hasGm = ctx.campaign.appointments.some(
    (item) =>
      item.participantId === assignee.id &&
      item.role === "gm" &&
      item.status === "active",
  );
  if (!hasGm) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "裁判任务只能分派给在任 GM");
  }
  if (input.phase && !["recon", "3A", "3B", "3C", "summary", "cross"].includes(input.phase)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "任务阶段无效");
  }
  if (input.theater && input.theater !== "fulda" && input.theater !== "northag" &&
      !(input.theater === "south" && ctx.auth.roster.includes("blue:south"))) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "任务战区无效");
  }
  const relatedActionIds = validateActionIds(round, input.relatedActionIds ?? []);
  const dependsOn = [...new Set(input.dependsOn ?? [])];
  for (const id of dependsOn) {
    if (id === input.taskId) {
      throw new RuntimeError("INVALID_TASK_STATE", "任务不能依赖自身");
    }
    if (!round.tasks.some((task) => task.taskId === id)) {
      throw new RuntimeError("UNKNOWN_TASK", "依赖任务不存在", { taskId: id });
    }
  }
  const now = ctx.deps.now();
  let taskId = input.taskId?.trim();
  if (taskId) {
    if (round.tasks.some((task) => task.taskId === taskId)) {
      throw new RuntimeError("INVALID_TASK_STATE", "任务编号已存在");
    }
  } else {
    taskId = `task-${nextSequence(round)}`;
  }
  const task: AdjudicationTask = {
    taskId,
    ...(input.phase ? { phase: input.phase } : {}),
    ...(input.theater ? { theater: input.theater } : {}),
    assignedToParticipantId: assignee.id,
    allowedMaterials: input.allowedMaterials ?? ["frozen_orders", "published_recon", "current_state"],
    relatedActionIds,
    dependsOn,
    openQuestions: input.openQuestions ?? [],
    status: "open",
    version: 1,
    createdBy: snapshot(ctx),
    createdAt: now,
    updatedAt: now,
  };
  // 简单环检测。
  const byId = new Map(round.tasks.map((item) => [item.taskId, item]));
  byId.set(taskId, task);
  const visit = (id: string, seen: Set<string>): void => {
    if (seen.has(id)) throw new RuntimeError("INVALID_TASK_STATE", "任务依赖形成循环");
    seen.add(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) visit(dep, seen);
    seen.delete(id);
  };
  visit(taskId, new Set());
  round.tasks.push(task);
  return {
    taskId,
    assigneeParticipantId: assignee.id,
    status: task.status,
    relatedActionIds,
    counts: { tasks: round.tasks.length, relatedActions: relatedActionIds.length },
  };
}


export interface TaskUpdateInput {
  operationId: string;
  openingHour?: number;
  taskId: string;
  expectedVersion: number;
  status?: AdjudicationTask["status"];
  assigneeParticipantId?: string;
  openQuestions?: string[];
  relatedActionIds?: string[];
}

export function updateAdjudicationTask(
  ctx: RunContext,
  input: TaskUpdateInput,
  round: RoundWorkFile,
) {
  requireNoPublished(round);
  const task = round.tasks.find((item) => item.taskId === input.taskId);
  if (!task) throw new RuntimeError("UNKNOWN_TASK", "裁判任务不存在");
  if (!ctx.auth.host && task.assignedToParticipantId !== ctx.auth.participant.id) {
    ctx.auth.require("adjudication.assign");
  }
  if (input.assigneeParticipantId !== undefined && input.assigneeParticipantId !== task.assignedToParticipantId) {
    ctx.auth.require("adjudication.assign");
    const assignee = ctx.campaign.participants[input.assigneeParticipantId];
    if (!assignee || assignee.status !== "active") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "任务负责人不存在或已撤权");
    }
    const hasGm = ctx.campaign.appointments.some(
      (item) =>
        item.participantId === assignee.id && item.role === "gm" && item.status === "active",
    );
    if (!hasGm) throw new RuntimeError("INVALID_RUNTIME_INPUT", "裁判任务只能分派给在任 GM");
    task.assignedToParticipantId = assignee.id;
  }
  if (input.expectedVersion !== task.version) {
    throw new RuntimeError("VERSION_CONFLICT", "任务版本已改变", {
      expectedVersion: input.expectedVersion,
      currentVersion: task.version,
    });
  }
  if (input.status !== undefined) {
    if (!["open", "in_progress", "completed", "cancelled"].includes(input.status)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "任务状态无效");
    }
    task.status = input.status;
  }
  if (input.openQuestions !== undefined) task.openQuestions = [...input.openQuestions];
  if (input.relatedActionIds !== undefined) {
    task.relatedActionIds = validateActionIds(round, input.relatedActionIds);
  }
  task.version += 1;
  task.updatedAt = ctx.deps.now();
  return {
    taskId: task.taskId,
    status: task.status,
    version: task.version,
    assigneeParticipantId: task.assignedToParticipantId,
    counts: { openQuestions: task.openQuestions.length },
  };
}
