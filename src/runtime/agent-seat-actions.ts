import type { Principal } from "./types.js";
import type { DecisionRuntimeService } from "./service.js";
import type { SeatAgentConfig } from "./agent-config.js";
import type { AgentStage, SeatModelReply } from "./agent-model.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import {
  actionComplete,
  currentAction,
  hash,
  type SeatAgentResult,
} from "./agent-executor-types.js";

export interface SeatMemorySnapshot {
  facts: string[];
  decisions: string[];
  commitments: string[];
  openItems: string[];
}

export interface ApplySeatReplyInput {
  service: DecisionRuntimeService;
  principal: Principal;
  config: SeatAgentConfig;
  stage: AgentStage;
  openingHour?: number;
  actualOpening: number;
  campaignId: string;
  appointmentId?: string;
  reviewedAction?: import("./agent-executor-types.js").ActionSummary;
  recordStatus: string;
  memory: SeatMemorySnapshot;
  reply: SeatModelReply;
  result: SeatAgentResult;
}

export interface ApplySeatReplyOutcome {
  progress: boolean;
  terminalStatus?: "paused" | "timed_out";
}

export async function applySeatReply(input: ApplySeatReplyInput): Promise<ApplySeatReplyOutcome> {
  const {
    service,
    principal,
    config,
    stage,
    openingHour,
    actualOpening,
    campaignId,
    appointmentId,
    recordStatus,
    memory,
    reply,
    result,
  } = input;
  const opId = (kind: string, key: string) =>
    `agent:${campaignId}:H${actualOpening}:${stage}:${config.seat.replace(":", "-")}:${appointmentId ?? "seat"}:${kind}:${key}`;
  let progress = false;

  if (reply.memory) {
    const payload = {
      facts: reply.memory.facts ?? memory.facts,
      decisions: reply.memory.decisions ?? memory.decisions,
      commitments: reply.memory.commitments ?? memory.commitments,
      openItems: reply.memory.openItems ?? memory.openItems,
    };
    service.updateDecisionMemory(principal, {
      operationId: opId("memory", hash(payload)),
      openingHour: actualOpening,
      seat: config.seat,
      ...payload,
    });
    progress = true;
  }
  for (const letterId of reply.handle ?? []) {
    try {
      service.communicationHandle(principal, {
        operationId: opId("handle", letterId),
        openingHour: actualOpening,
        letterId,
      });
      result.handled += 1;
      progress = true;
    } catch (error) {
      const code = toRuntimeError(error).code;
      if (code !== "INVALID_LETTER_STATE" && code !== "UNKNOWN_LETTER") throw error;
    }
  }
  for (const item of reply.reply ?? []) {
    const key = `${item.letterId}:${item.key ?? hash({ letterId: item.letterId, text: item.text })}`;
    service.communicationReply(principal, {
      operationId: opId("reply", key),
      openingHour: actualOpening,
      stage,
      letterId: item.letterId,
      text: item.text,
      ...(item.requiresReply !== undefined ? { requiresReply: item.requiresReply } : {}),
    });
    result.replies += 1;
    progress = true;
  }
  for (const item of reply.chat ?? []) {
    if (!item || typeof item.text !== "string") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "群聊动作缺少正文");
    }
    const key =
      item.key ??
      hash({
        text: item.text,
        mentions: item.mentions ?? [],
        replyTo: item.replyTo,
      });
    service.chatSend(principal, {
      operationId: opId("chat", key),
      openingHour: actualOpening,
      stage,
      seat: config.seat,
      text: item.text,
      ...(item.mentions ? { mentions: item.mentions } : {}),
      ...(item.replyTo ? { replyTo: item.replyTo } : {}),
    });
    result.chatSends += 1;
    progress = true;
  }
  for (const item of reply.send ?? []) {
    const key =
      item.key ??
      hash({
        toSeat: item.toSeat,
        kind: item.kind,
        replyTo: item.replyTo,
        requiresReply: item.requiresReply,
        text: item.text,
      });
    service.communicationSend(principal, {
      operationId: opId("send", key),
      openingHour: actualOpening,
      stage,
      seat: config.seat,
      toSeat: item.toSeat,
      text: item.text,
      ...(item.kind ? { kind: item.kind } : {}),
      ...(item.replyTo ? { replyTo: item.replyTo } : {}),
      ...(item.requiresReply !== undefined ? { requiresReply: item.requiresReply } : {}),
    });
    result.sends += 1;
    progress = true;
  }
  if (reply.complete !== false && recordStatus !== "completed") {
    const memo = reply.memo ?? "";
    try {
      service.completeActivity(principal, {
        operationId: opId("complete", hash(memo)),
        openingHour: actualOpening,
        stage,
        ...(memo ? { memo } : {}),
      });
      result.completed += 1;
      result.status = "completed";
      progress = true;
    } catch (error) {
      const code = toRuntimeError(error).code;
      if (code === "DELIBERATION_PAUSED") return { progress, terminalStatus: "paused" };
      if (code === "DELIBERATION_TIMED_OUT") return { progress, terminalStatus: "timed_out" };
      if (code !== "DELIBERATION_ALREADY_COMPLETED") throw error;
    }
  }
  const explicitText =
    typeof reply.originalText === "string" && reply.originalText.trim()
      ? reply.originalText.trim()
      : undefined;
  if (
    (reply.candidate || reply.confirmDigest || explicitText) &&
    reply.submit !== false &&
    reply.complete !== false
  ) {
    const refreshed = service.getWorkContext(principal, { openingHour: actualOpening });
    let actionNow = currentAction(refreshed, config.seat, stage);
    if (!actionComplete(actionNow)) {
      const reviewed = input.reviewedAction;
      if (actionNow?.intakeId !== reviewed?.intakeId || actionNow?.version !== reviewed?.version ||
          actionNow?.status !== reviewed?.status || actionNow?.contentDigest !== reviewed?.contentDigest) {
        throw new RuntimeError("VERSION_CONFLICT", "研判期间行动记录已改变，请重新核对");
      }
      if (actionNow?.status === "awaiting_confirmation" &&
          (!reply.confirmDigest || reply.confirmDigest !== actionNow.contentDigest || reply.candidate)) {
        if (reply.candidate || reply.confirmDigest || explicitText) {
          throw new RuntimeError("STALE_CONFIRMATION", "需明确确认本席已查阅的草稿摘要");
        }
      }
      if (!actionNow || actionNow.status === "returned") {
        if (!reply.candidate && !explicitText) {
          throw new RuntimeError("STALE_CONFIRMATION", "缺少可确认的候选");
        }
        const key = hash({
          candidate: reply.candidate,
          originalText: explicitText,
          intakeId: actionNow?.intakeId,
          version: actionNow?.version,
        });
        let submitted;
        if (actionNow?.intentId && actionNow.status === "returned") {
          const existing = service.getCommandIntent(principal, {
            intentId: actionNow.intentId,
            openingHour: actualOpening,
          });
          submitted = await service.updateCommandIntent(principal, {
            operationId: opId(`${stage}-intent-update`, key),
            openingHour: actualOpening,
            intentId: actionNow.intentId,
            expectedVersion: existing.currentVersion,
            ...(explicitText !== undefined ? { originalText: explicitText } : {}),
            ...(reply.candidate ? { candidate: reply.candidate as never } : {}),
          });
        } else {
          submitted = await service.submitCommandIntent(principal, {
            operationId: opId(`${stage}-intent-submit`, key),
            openingHour: actualOpening,
            stage,
            seat: config.seat,
            ...(explicitText !== undefined ? { originalText: explicitText } : {}),
            ...(reply.candidate ? { candidate: reply.candidate as never } : {}),
          });
        }
        result.recorded += 1;
        progress = true;
        if (
          submitted.status === "awaiting_confirmation" &&
          submitted.intakeId &&
          submitted.intakeVersion !== undefined &&
          submitted.intakeContentDigest
        ) {
          actionNow = {
            intakeId: submitted.intakeId,
            intentId: submitted.intentId,
            intentVersion: submitted.version,
            intentContentDigest: submitted.contentDigest,
            status: submitted.status,
            version: submitted.intakeVersion,
            contentDigest: submitted.intakeContentDigest,
          };
        } else {
          actionNow = undefined;
        }
      }
      const explicitDecision = Boolean(reply.candidate || reply.confirmDigest);
      if (actionNow && actionNow.status === "awaiting_confirmation" && explicitDecision) {
        if (actionNow.intentId) {
          const intent = service.getCommandIntent(principal, {
            intentId: actionNow.intentId,
            openingHour: actualOpening,
          });
          if (
            intent.intakeId !== actionNow.intakeId ||
            (actionNow.contentDigest !== undefined &&
              intent.versions.find((item) => item.version === intent.currentVersion)
                ?.intakeContentDigest !== actionNow.contentDigest)
          ) {
            throw new RuntimeError("STALE_CONFIRMATION", "命令意图与行动候选版本不一致");
          }
          service.confirmCommandIntent(principal, {
            operationId: opId(
              `${stage}-confirm`,
              hash({
                intakeId: actionNow.intakeId,
                version: actionNow.version,
                digest: actionNow.contentDigest,
                intentId: actionNow.intentId,
                intentVersion: intent.currentVersion,
              }),
            ),
            openingHour: actualOpening,
            intentId: actionNow.intentId,
            expectedVersion: intent.currentVersion,
            intentVersion: intent.currentVersion,
            contentDigest: intent.contentDigest,
          });
        } else {
          service.actionConfirm(principal, {
            operationId: opId(
              `${stage}-confirm`,
              hash({
                intakeId: actionNow.intakeId,
                version: actionNow.version,
                digest: actionNow.contentDigest,
              }),
            ),
            openingHour: actualOpening,
            intakeId: actionNow.intakeId,
            expectedVersion: actionNow.version,
            candidateVersion: actionNow.version,
            ...(actionNow.contentDigest ? { contentDigest: actionNow.contentDigest } : {}),
          });
        }
        result.confirmed += 1;
        progress = true;
      }
    }
  }
  void openingHour;
  return { progress };
}
