import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { toRuntimeError } from "./errors.js";
import { resolveCommandIntentSubmitter } from "./command-intent-access.js";
import type { CommandIntentQuestion, CommandIntentTranslationMeta } from "./command-intent-types.js";
import type {
  CommandIntentResult,
  CommandTranslationPrepared,
} from "./command-intent-model.js";
import {
  COMMAND_TRANSLATION_TOOL_PROMPT,
  createOfflineCommandTranslationModel,
  normalizeOpenQuestions,
  translateCommandIntent,
  type CommandTranslationModel,
  type CommandTranslationReply,
} from "./command-translation.js";
import {
  buildOrderCandidate,
  buildReconCandidate,
} from "./intake-build.js";
import type { IntakeRecord, IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import type { Principal } from "./types.js";
import type { DecisionRuntimeService } from "./service.js";
import {
  AgentToolRuntime,
  resolveCommandToolBudget,
  type CommandToolBudget,
} from "./agent-tool-executor.js";
import {
  runCommandToolLoop,
  type CommandToolChatModel,
  type CommandToolLoopStats,
} from "./command-tool-loop.js";
import { validateCandidateWithoutWrite } from "./command-query-helpers.js";

const RETRYABLE_CANDIDATE_ERRORS = new Set([
  "INVALID_ORDER",
  "INVALID_RECON_REQUEST",
  "INVALID_RUNTIME_INPUT",
  "INVALID_TIME_WINDOW",
  "UNKNOWN_UNIT",
  "UNKNOWN_AIRBASE",
  "HOLD_WITH_UNITS",
  "ORDER_UNAUTHORIZED",
  "INVALID_ACTOR",
  "CAMPAIGN_MISMATCH",
  "STALE_ROUND",
]);

/** 仅写委托不能读取原话/候选正文，只返回最小回执。 */
export function minimalCommandIntentReceipt(result: CommandIntentResult): CommandIntentResult {
  const receipt = {
    intentId: result.intentId,
    version: result.version,
    status: result.status,
    contentDigest: result.contentDigest,
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    stage: result.stage,
    seat: result.seat,
    inputKind: result.inputKind,
    source: result.source,
    ...(result.intakeId ? { intakeId: result.intakeId } : {}),
    ...(result.intakeVersion !== undefined ? { intakeVersion: result.intakeVersion } : {}),
    ...(result.intakeContentDigest
      ? { intakeContentDigest: result.intakeContentDigest }
      : {}),
    ...(result.validationErrorCode ? { validationErrorCode: result.validationErrorCode } : {}),
    ...(result.translationErrorCode ? { translationErrorCode: result.translationErrorCode } : {}),
    translation: { status: result.translation.status },
    counts: { ...result.counts, receiptOnly: true },
    receiptOnly: true as const,
  };
  return receipt as unknown as CommandIntentResult;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizeLoopReply(reply: Record<string, unknown>): {
  candidate?: Record<string, unknown>;
  openQuestions: CommandIntentQuestion[];
} {
  const candidate = isPlainObject(reply.candidate)
    ? structuredClone(reply.candidate)
    : undefined;
  const questions = normalizeOpenQuestions(reply.openQuestions);
  if (!questions) {
    return {
      openQuestions: [
        {
          code: "AGENT_INVALID_OUTPUT",
          text: "GA 模型返回的未决问题格式无效，请补充原话或重新翻译",
          blocking: true,
        },
      ],
    };
  }
  if (!candidate && questions.length === 0) {
    questions.push({
      code: "EMPTY_CANDIDATE",
      text: "GA 未返回可用的格式化候选，请补充原话或重新翻译",
      blocking: true,
    });
  }
  return { ...(candidate ? { candidate } : {}), openQuestions: questions };
}

function translationMetaFromStats(
  modelName: string,
  started: number,
  stats: CommandToolLoopStats,
  status: "ok" | "failed",
  extra: { errorCode?: string } = {},
): CommandIntentTranslationMeta {
  return {
    status,
    model: modelName,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
    modelRequests: stats.modelRequests,
    toolCalls: stats.toolCalls,
    toolResultBytes: stats.toolResultBytes,
    totalTokens: stats.totalTokens,
    fallbackToJson: stats.fallbackToJson,
    ...(extra.errorCode ? { errorCode: extra.errorCode } : {}),
  };
}

export async function prepareIntentTranslation(params: {
  model?: CommandTranslationModel;
  logger?: Logger;
  ctx: RunContext;
  openingHour: number;
  seat: SeatId;
  stage: IntakeStage;
  originalText: string;
  explicitQuestions: CommandIntentQuestion[];
  existingCandidate?: Record<string, unknown> | null;
  existingQuestions?: CommandIntentQuestion[];
  principal?: Principal;
  service?: DecisionRuntimeService;
  round?: RoundWorkFile;
  intentId?: string;
  existingIntake?: IntakeRecord;
  toolBudget?: Partial<CommandToolBudget>;
}): Promise<CommandTranslationPrepared> {
  const model = params.model ?? createOfflineCommandTranslationModel();
  const modelName = model.name ?? "offline";
  if (
    params.principal &&
    params.service &&
    params.round &&
    typeof model.chat === "function"
  ) {
    const started = performance.now();
    const budget = resolveCommandToolBudget(params.toolBudget);
    const runtime = new AgentToolRuntime({
      service: params.service,
      principal: params.principal,
      allowedSeats: [params.seat],
      budget,
    });
    const stats: CommandToolLoopStats = {
      modelRequests: 0,
      toolCalls: 0,
      toolResultBytes: 0,
      toolErrors: 0,
      totalTokens: 0,
      durationMs: 0,
      fallbackToJson: false,
    };
    try {
      const loop = await runCommandToolLoop({
        model: model as CommandToolChatModel,
        runtime,
        seat: params.seat,
        systemPrompt: COMMAND_TRANSLATION_TOOL_PROMPT,
        baseUserPayload: {
          campaignId: params.ctx.campaign.campaignId,
          openingHour: params.openingHour,
          seat: params.seat,
          stage: params.stage,
          originalText: params.originalText,
          ...(params.existingCandidate
            ? { existingCandidate: params.existingCandidate }
            : {}),
          ...(params.existingQuestions?.length
            ? { existingQuestions: params.existingQuestions }
            : {}),
        },
        budget,
        statsOut: stats,
        prefetch: () => {
          try {
            return params.service!.prefetchCommandContext(params.principal!, {
              seat: params.seat,
              stage: params.stage,
              openingHour: params.openingHour,
              ...(params.intentId ? { intentId: params.intentId } : {}),
            });
          } catch (error) {
            const runtimeError = toRuntimeError(error);
            return { unavailable: runtimeError.code };
          }
        },
        validateCandidate: (candidate) => {
          const result = validateCandidateWithoutWrite({
            ctx: params.ctx,
            round: params.round!,
            seat: params.seat,
            stage: params.stage,
            candidate,
            ...(params.existingIntake ? { existingIntake: params.existingIntake } : {}),
          });
          return {
            valid: result.valid,
            ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            ...(result.message ? { message: result.message } : {}),
            retryable: !!result.errorCode && RETRYABLE_CANDIDATE_ERRORS.has(result.errorCode),
          };
        },
      });
      const normalized = normalizeLoopReply(loop.reply);
      const blocking = normalized.openQuestions.some((item) => item.blocking !== false);
      const meta = translationMetaFromStats(
        modelName,
        started,
        { ...loop.stats, durationMs: Math.round(performance.now() - started) },
        blocking ? "failed" : "ok",
        blocking ? { errorCode: "TRANSLATION_NEEDS_CLARIFICATION" } : {},
      );
      params.logger?.info("command_intent.translation.completed", {
        operation: "runtime",
        result: meta.status === "ok" ? "ok" : "rejected",
        campaignId: params.ctx.campaign.campaignId,
        gameHour: params.openingHour,
        phase: params.stage,
        durationMs: meta.durationMs,
        ...(meta.errorCode ? { errorCode: meta.errorCode } : {}),
        counts: {
          modelCalls: loop.stats.modelRequests,
          toolCalls: loop.stats.toolCalls,
          toolResultBytes: loop.stats.toolResultBytes,
          totalTokens: loop.stats.totalTokens,
          fallbackToJson: loop.stats.fallbackToJson,
          modelName,
          candidatePresent: normalized.candidate ? 1 : 0,
          openQuestions: normalized.openQuestions.length,
        },
      });
      return {
        ...(normalized.candidate ? { candidate: normalized.candidate } : {}),
        openQuestions: [...normalized.openQuestions, ...params.explicitQuestions],
        translation: meta,
        candidateSource: "translated",
      };
    } catch (error) {
      const runtimeError = toRuntimeError(error, "COMMAND_TRANSLATION_FAILED");
      const meta = translationMetaFromStats(modelName, started, stats, "failed", {
        errorCode: runtimeError.code,
      });
      params.logger?.warn("command_intent.translation.failed", {
        operation: "runtime",
        result: "failed",
        campaignId: params.ctx.campaign.campaignId,
        gameHour: params.openingHour,
        phase: params.stage,
        durationMs: meta.durationMs,
        errorCode: runtimeError.code,
        counts: {
          modelCalls: stats.modelRequests,
          toolCalls: stats.toolCalls,
          toolResultBytes: stats.toolResultBytes,
          totalTokens: stats.totalTokens,
          fallbackToJson: stats.fallbackToJson,
          modelName,
          officialStateChanged: 0,
        },
      });
      return {
        openQuestions: [
          ...params.explicitQuestions,
          {
            code: runtimeError.code,
            text: "GA 翻译未得到可用候选，已保留原话等待补充或重试",
            blocking: true,
          },
        ],
        translation: meta,
        candidateSource: "translated",
      };
    }
  }
  const outcome = await translateCommandIntent({
    model,
    ...(params.logger ? { logger: params.logger } : {}),
    context: {
      campaignId: params.ctx.campaign.campaignId,
      openingHour: params.openingHour,
      seat: params.seat,
      stage: params.stage,
      originalText: params.originalText,
      ...(params.existingCandidate
        ? { existingCandidate: structuredClone(params.existingCandidate) }
        : {}),
      ...(params.existingQuestions?.length
        ? { existingQuestions: structuredClone(params.existingQuestions) }
        : {}),
    },
  });
  return {
    ...(outcome.candidate ? { candidate: outcome.candidate } : {}),
    openQuestions: [...outcome.openQuestions, ...params.explicitQuestions],
    translation: outcome.meta,
    candidateSource: "translated",
  };
}

/** 清除原话必须同时给出可通过当前阶段规则校验的候选；校验不写盘。 */
export function validateClearCandidate(params: {
  ctx: RunContext;
  round: RoundWorkFile;
  existing: { stage: IntakeStage; seat: SeatId; intakeId?: string; currentVersion: number };
  existingIntake: IntakeRecord | undefined;
  candidate: Record<string, unknown>;
}): void {
  const { ctx, round, existing, existingIntake, candidate } = params;
  const recorder = resolveCommandIntentSubmitter(ctx, existing.seat).recorder;
  const nextVersion = existingIntake ? existingIntake.currentVersion + 1 : 1;
  try {
    if (existing.stage === "orders") {
      buildOrderCandidate(
        ctx,
        round,
        existing.seat,
        existingIntake,
        candidate as never,
        recorder.actor,
        nextVersion,
      );
    } else {
      buildReconCandidate(
        ctx,
        round,
        existing.seat,
        existingIntake,
        candidate as never,
        recorder.actor,
        nextVersion,
      );
    }
  } catch (error) {
    throw toRuntimeError(error, "INVALID_RUNTIME_INPUT");
  }
}
