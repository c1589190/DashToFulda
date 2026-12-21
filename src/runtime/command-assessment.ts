import type { RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import {
  canReadCommandIntent,
  canSubmitCommandIntent,
  resolveCommandIntentSubmitter,
} from "./command-intent-access.js";
import { loadCommandIntent } from "./command-intent.js";
import type {
  CommandIntentAssessment,
  CommandIntentFinding,
  CommandIntentQuestion,
  CommandIntentTranslationMeta,
} from "./command-intent-types.js";
import type { SeatId } from "../model/types.js";
import type { IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import { createLlmClient } from "./llm-client.js";

export interface CommandAssessmentContext {
  campaignId: string;
  openingHour: number;
  stage: IntakeStage;
  seat: SeatId;
  intentId: string;
  version: number;
  contentDigest: string;
  originalText: string | null;
  candidate: Record<string, unknown> | null;
  openQuestions: CommandIntentQuestion[];
  authorizedContext?: Record<string, unknown>;
}

export interface CommandAssessmentReply {
  findings?: unknown[];
  suggestedCandidate?: Record<string, unknown> | null;
}

export interface CommandAssessmentModel {
  readonly name?: string;
  assess(
    context: CommandAssessmentContext,
  ): Promise<CommandAssessmentReply> | CommandAssessmentReply;
}

export interface PreparedAssessment {
  status: "completed" | "failed";
  findings: CommandIntentFinding[];
  suggestedCandidate?: Record<string, unknown> | null;
  errorCode?: string;
  model?: string;
  counts: Record<string, number | boolean>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function normalizeAssessmentFindings(value: unknown): CommandIntentFinding[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "语义审核意见必须为数组");
  }
  const output: CommandIntentFinding[] = [];
  for (const raw of value) {
    if (!isPlainObject(raw)) {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "语义审核意见格式无效");
    }
    const message = typeof raw.message === "string" ? raw.message.trim() : "";
    if (!message) {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "语义审核意见缺少说明");
    }
    const code =
      typeof raw.code === "string" && raw.code.trim()
        ? raw.code.trim()
        : typeof raw.category === "string" && raw.category.trim()
          ? raw.category.trim()
          : "FINDING";
    const category =
      typeof raw.category === "string" && raw.category.trim()
        ? raw.category.trim()
        : code;
    const finding: CommandIntentFinding = { code, category, message };
    if (typeof raw.actionId === "string" && raw.actionId.trim()) {
      finding.actionId = raw.actionId.trim();
    }
    if (typeof raw.basis === "string" && raw.basis.trim()) {
      finding.basis = raw.basis.trim();
    }
    if (raw.severity === "info" || raw.severity === "warning" || raw.severity === "critical") {
      finding.severity = raw.severity;
    }
    // 模型自报的 reviewer、确认、认证或状态字段不会进入意见记录。
    output.push(finding);
  }
  return output;
}

export function normalizeAssessmentReply(reply: unknown): {
  findings: CommandIntentFinding[];
  suggestedCandidate?: Record<string, unknown> | null;
} {
  if (!isPlainObject(reply)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "语义审核模型未返回有效意见");
  }
  const findings = normalizeAssessmentFindings(reply.findings);
  let suggestedCandidate: Record<string, unknown> | null | undefined;
  if (reply.suggestedCandidate === null) suggestedCandidate = null;
  else if (reply.suggestedCandidate !== undefined) {
    if (!isPlainObject(reply.suggestedCandidate)) {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "语义审核建议候选格式无效");
    }
    suggestedCandidate = structuredClone(reply.suggestedCandidate);
  }
  return { findings, ...(suggestedCandidate !== undefined ? { suggestedCandidate } : {}) };
}

export class OfflineCommandAssessmentModel implements CommandAssessmentModel {
  readonly name = "offline-deterministic";

  assess(context: CommandAssessmentContext): CommandAssessmentReply {
    const findings: CommandIntentFinding[] = [];
    const candidateText = context.candidate ? JSON.stringify(context.candidate) : "";
    const actions = Array.isArray(context.candidate?.actions)
      ? (context.candidate!.actions as Array<Record<string, unknown>>)
      : [];
    if (!context.originalText || !context.originalText.trim()) {
      findings.push({
        code: "NO_ORIGINAL_TEXT",
        category: "missing_original_text",
        message: "该候选为结构化直交，没有原话可用于核对原意",
      });
      return { findings };
    }
    if (
      /(?:留|保留|派出).{0,6}(?:营|连).{0,8}(?:掩护|留守)|(?:掩护|留守)/.test(context.originalText) &&
      !/(?:掩护|留守|cover|guard|reserve|defend|hold)/i.test(candidateText)
    ) {
      findings.push({
        code: "MISSING_COVER_CONDITION",
        category: "missing_condition",
        message: "原话要求保留掩护或留守条件，候选未体现对应行动或条件",
        ...(typeof actions[0]?.actionId === "string" ? { actionId: actions[0].actionId } : {}),
      });
    }
    return { findings };
  }
}

export function createOfflineCommandAssessmentModel(): CommandAssessmentModel {
  return new OfflineCommandAssessmentModel();
}

export async function prepareAssessment(input: {
  model: CommandAssessmentModel;
  intentId: string;
  version: number;
  contentDigest: string;
  originalText: string | null;
  candidate: Record<string, unknown> | null;
  openQuestions: CommandIntentQuestion[];
  context: Omit<CommandAssessmentContext, "originalText" | "candidate" | "openQuestions" | "intentId" | "version" | "contentDigest">;
}): Promise<PreparedAssessment> {
  const modelName = input.model.name ?? "offline";
  let result: PreparedAssessment;
  try {
    const reply = await input.model.assess({
      ...input.context,
      intentId: input.intentId,
      version: input.version,
      contentDigest: input.contentDigest,
      originalText: input.originalText,
      candidate: input.candidate ? structuredClone(input.candidate) : null,
      openQuestions: structuredClone(input.openQuestions),
    });
    const normalized = normalizeAssessmentReply(reply);
    result = {
      status: "completed",
      findings: normalized.findings,
      ...(normalized.suggestedCandidate !== undefined
        ? { suggestedCandidate: normalized.suggestedCandidate }
        : {}),
      model: modelName,
      counts: {
        findings: normalized.findings.length,
        suggested: normalized.suggestedCandidate ? 1 : 0,
        officialStateChanged: false,
      },
    };
  } catch (error) {
    const runtime = toRuntimeError(error, "ASSESSMENT_FAILED");
    result = {
      status: "failed",
      findings: [],
      errorCode: runtime.code,
      model: modelName,
      counts: { findings: 0, suggested: 0, officialStateChanged: false },
    };
  }
  return result;
}

export function assessmentsForVersion(
  round: RoundWorkFile,
  intentId: string,
  version: number,
): CommandIntentAssessment[] {
  return Object.values(round.commandAssessments ?? {})
    .filter((item) => item.intentId === intentId && item.version === version)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.assessmentId.localeCompare(b.assessmentId))
    .map((item) => structuredClone(item));
}

export interface CommandIntentAssessInput {
  operationId: string;
  openingHour?: number;
  intentId: string;
  expectedVersion: number;
  contentDigest: string;
}

export function persistCommandAssessment(
  ctx: RunContext,
  round: RoundWorkFile,
  input: CommandIntentAssessInput,
  prepared: PreparedAssessment,
): CommandIntentAssessment {
  const intent = loadCommandIntent(round, input.intentId);
  const seat = intent.seat;
  if (!canReadCommandIntent(ctx.auth, seat) || !canSubmitCommandIntent(ctx.auth, seat)) {
    throw new RuntimeError("PERMISSION_DENIED", "语义审核需要该席位的读取与代录授权", { seat });
  }
  if (typeof input.expectedVersion !== "number") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "语义审核必须提供预期版本");
  }
  if (input.expectedVersion !== intent.currentVersion) {
    throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变，审核结果未写入", {
      expectedVersion: input.expectedVersion,
      currentVersion: intent.currentVersion,
    });
  }
  const current = intent.versions.find((item) => item.version === intent.currentVersion);
  if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "命令意图当前版本缺失");
  if (input.contentDigest !== current.contentDigest) {
    throw new RuntimeError("STALE_ASSESSMENT", "审核绑定的命令摘要已过期，审核结果未写入", {
      currentContentDigest: current.contentDigest,
    });
  }
  const submitter = resolveCommandIntentSubmitter(ctx, seat);
  const now = ctx.deps.now();
  let sequence = round.nextSequence + 1;
  let assessmentId = `assessment-H${String(round.openingHour).padStart(3, "0")}-${sequence}`;
  while (round.commandAssessments?.[assessmentId]) {
    sequence += 1;
    assessmentId = `assessment-H${String(round.openingHour).padStart(3, "0")}-${sequence}`;
  }
  round.nextSequence = sequence;
  const record: CommandIntentAssessment = {
    assessmentId,
    intentId: intent.intentId,
    version: current.version,
    contentDigest: current.contentDigest,
    status: prepared.status,
    findings: structuredClone(prepared.findings),
    ...(prepared.suggestedCandidate !== undefined
      ? { suggestedCandidate: structuredClone(prepared.suggestedCandidate) }
      : {}),
    createdAt: now,
    reviewer: {
      participantId: ctx.auth.participant.id,
      role: submitter.submitter.role,
      seat,
      source: submitter.submitter.source,
      ...(submitter.submitter.delegationId
        ? { delegationId: submitter.submitter.delegationId }
        : {}),
    },
    ...(prepared.errorCode ? { errorCode: prepared.errorCode } : {}),
    ...(prepared.model ? { model: prepared.model } : {}),
    counts: {
      findings: prepared.findings.length,
      suggested: prepared.suggestedCandidate ? 1 : 0,
      officialStateChanged: false,
    },
  };
  if (!round.commandAssessments) round.commandAssessments = {};
  round.commandAssessments[assessmentId] = record;
  return structuredClone(record);
}

void (null as unknown as CommandIntentTranslationMeta | undefined);


export function createOpenAiCompatibleAssessmentModel(
  llm: import("./llm-settings.js").LlmEndpointConfig,
  options: { timeoutMs?: number; modelName?: string } = {},
): CommandAssessmentModel {
  const request = createLlmClient(llm);
  const modelName = options.modelName ?? `http:${llm.model}`;
  return {
    name: modelName,
    async assess(context: CommandAssessmentContext): Promise<CommandAssessmentReply> {
      const { value } = await request({
        seat: context.seat,
        model: options.modelName,
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        messages: [
          {
            role: "system",
            content:
              "你是军事文游中的独立语义审核助手，只检查给定原话与结构化候选的差异，不得修改正式状态或代替 DM 确认。" +
              "只返回 JSON 对象：{findings?:[{code,category,message,actionId?,basis?,severity?}],suggestedCandidate?:object|null}。" +
              "重复原文中的条件、单位、时限、地域、掩护/留守、资源限制等关键语义；漏掉条件时给出稳定类别、说明和关联 actionId，必要时给出可选建议候选。" +
              "没有原话时明确返回类别 missing_original_text，说明无法判断原意；不得猜测玩家身份、认证、审核者或确认状态。" +
              "不得在输出中包含私令全文、凭据或完整对话。",
          },
          {
            role: "user",
            content: JSON.stringify({
              campaignId: context.campaignId,
              openingHour: context.openingHour,
              stage: context.stage,
              seat: context.seat,
              intentId: context.intentId,
              version: context.version,
              contentDigest: context.contentDigest,
              originalText: context.originalText,
              candidate: context.candidate,
              openQuestions: context.openQuestions,
              ...(context.authorizedContext
                ? { authorizedContext: context.authorizedContext }
                : {}),
            }),
          },
        ],
      });
      return (value ?? {}) as CommandAssessmentReply;
    },
  };
}
