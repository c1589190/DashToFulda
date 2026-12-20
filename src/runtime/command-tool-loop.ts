import { performance } from "node:perf_hooks";
import type { SeatId } from "../model/types.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import type { ModelMessage, ModelToolCall, ModelToolDefinition } from "./llm-client.js";
import type { CommandToolBudget } from "./agent-tool-executor.js";
import { AgentToolRuntime } from "./agent-tool-executor.js";

export interface CommandToolChatRequest {
  seat: SeatId;
  messages: ModelMessage[];
  tools: ModelToolDefinition[];
  signal?: AbortSignal;
}

export interface CommandToolChatReply {
  text?: string;
  toolCalls: ModelToolCall[];
  tokens?: number;
}

export interface CommandToolChatModel {
  name?: string;
  chat(request: CommandToolChatRequest): Promise<CommandToolChatReply>;
}

export interface CommandToolLoopStats {
  modelRequests: number;
  toolCalls: number;
  toolResultBytes: number;
  toolErrors: number;
  totalTokens: number;
  durationMs: number;
  fallbackToJson: boolean;
}

export interface CommandCandidateValidation {
  valid: boolean;
  errorCode?: string;
  message?: string;
  retryable?: boolean;
}

export interface CommandToolLoopResult {
  reply: Record<string, unknown>;
  stats: CommandToolLoopStats;
  validation?: CommandCandidateValidation;
}

export interface CommandToolLoopInput {
  model: CommandToolChatModel;
  runtime: AgentToolRuntime;
  seat: SeatId;
  systemPrompt: string;
  baseUserPayload: Record<string, unknown>;
  budget: CommandToolBudget;
  toolsEnabled?: boolean;
  prefetch?: () => Record<string, unknown>;
  validateCandidate?: (candidate: Record<string, unknown>) => CommandCandidateValidation;
  now?: () => number;
  statsOut?: CommandToolLoopStats;
}

function parseReplyText(text: string | undefined): Record<string, unknown> {
  if (!text?.trim()) throw new RuntimeError("AGENT_EMPTY_OUTPUT", "模型未返回正文");
  const json = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)```$/i, "$1");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    /* 不传播含原始正文的解析异常。 */
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型未返回有效 JSON 对象");
  }
  return value as Record<string, unknown>;
}

function userContent(
  payload: Record<string, unknown>,
  prefetched?: Record<string, unknown>,
): string {
  return JSON.stringify({
    ...payload,
    ...(prefetched ? { authorizedContext: prefetched } : {}),
  });
}

function withTimeout<T>(
  promise: Promise<T>,
  remainingMs: number,
  controller: AbortController,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      reject(new RuntimeError("AGENT_TOOL_DEADLINE_EXCEEDED", "模型任务超过总时限"));
    }, Math.max(1, remainingMs));
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function runCommandToolLoop(
  input: CommandToolLoopInput,
): Promise<CommandToolLoopResult> {
  const now = input.now ?? (() => Date.now());
  const started = now();
  const deadline = started + input.budget.maxDurationMs;
  const stats: CommandToolLoopStats = input.statsOut ?? {
    modelRequests: 0,
    toolCalls: 0,
    toolResultBytes: 0,
    toolErrors: 0,
    totalTokens: 0,
    durationMs: 0,
    fallbackToJson: input.toolsEnabled === false,
  };
  let toolsEnabled = input.toolsEnabled !== false;
  let prefetched: Record<string, unknown> | undefined;
  const messages: ModelMessage[] = [
    { role: "system", content: input.systemPrompt },
    { role: "user", content: userContent(input.baseUserPayload) },
  ];
  if (!toolsEnabled && input.prefetch) {
    prefetched = input.prefetch();
    messages[1] = { role: "user", content: userContent(input.baseUserPayload, prefetched) };
  }
  let lastToolCalls: ModelToolCall[] | undefined;
  let repairCount = 0;

  while (stats.modelRequests < input.budget.maxModelRequests) {
    const remaining = deadline - now();
    if (remaining <= 0) {
      throw new RuntimeError("AGENT_TOOL_DEADLINE_EXCEEDED", "模型任务超过总时限");
    }
    // 最后一次请求必须留给结论，避免执行完工具后已无机会回答。
    if (toolsEnabled && stats.modelRequests + 1 === input.budget.maxModelRequests) {
      toolsEnabled = false;
      messages.push({ role: 'user', content: '已到最后一次请求。请根据现有依据返回约定 JSON，依据不足时明确列出未决问题。' });
    }
    stats.modelRequests += 1;
    const controller = new AbortController();
    let reply: CommandToolChatReply;
    try {
      reply = await withTimeout(
        input.model.chat({
          seat: input.seat,
          messages,
          tools: toolsEnabled ? input.runtime.modelTools() : [],
          signal: controller.signal,
        }),
        remaining,
        controller,
      );
    } catch (error) {
      const runtime = toRuntimeError(error, "AGENT_MODEL_FAILED");
      if (runtime.code === "AGENT_TOOLS_UNSUPPORTED" && toolsEnabled) {
        toolsEnabled = false;
        stats.fallbackToJson = true;
        prefetched = input.prefetch ? input.prefetch() : undefined;
        const base = messages[1] ?? { role: "user", content: "" };
        const original = base.content ?? "";
        messages[1] = {
          role: "user",
          content: original === JSON.stringify(input.baseUserPayload)
            ? userContent(input.baseUserPayload, prefetched)
            : JSON.stringify({ originalPrompt: original, authorizedContext: prefetched }),
        };
        continue;
      }
      if (runtime.code === "AGENT_MODEL_ABORTED" && now() >= deadline) {
        throw new RuntimeError("AGENT_TOOL_DEADLINE_EXCEEDED", "模型任务超过总时限");
      }
      throw runtime;
    }
    if (typeof reply.tokens === "number" && Number.isSafeInteger(reply.tokens) && reply.tokens >= 0) {
      stats.totalTokens += reply.tokens;
    }
    const toolCalls = Array.isArray(reply.toolCalls) ? reply.toolCalls : [];
    if (toolCalls.length > 0 && toolsEnabled) {
      lastToolCalls = toolCalls;
      messages.push({
        role: "assistant",
        ...(reply.text ? { content: reply.text } : {}),
        toolCalls,
      });
      for (const call of toolCalls) {
        let args: unknown;
        let parseError: RuntimeError | undefined;
        try {
          args = JSON.parse(call.arguments);
        } catch {
          parseError = new RuntimeError("INVALID_TOOL_ARGUMENTS", "工具参数不是有效 JSON");
        }
        let content: string;
        if (parseError) {
          const failure = input.runtime.recordArgumentError(parseError.code, parseError.message);
          content = JSON.stringify({ errorCode: failure.errorCode, message: failure.message });
        } else {
          const result = await input.runtime.execute(call.name, args);
          content = JSON.stringify(
            result.ok ? result.result : { errorCode: result.errorCode, message: result.message },
          );
        }
        stats.toolCalls = input.runtime.stats.toolCalls;
        stats.toolResultBytes = input.runtime.stats.toolResultBytes;
        stats.toolErrors = input.runtime.stats.toolErrors;
        messages.push({ role: "tool", toolCallId: call.id, content });
      }
      continue;
    }
    if (toolCalls.length > 0 && !toolsEnabled) {
      // 工具协议不可用时忽略工具字段，按 JSON 回复处理或重试。
      if (reply.text) {
        messages.push({ role: "assistant", content: reply.text });
      }
      repairCount += 1;
      if (stats.modelRequests >= input.budget.maxModelRequests) {
        throw new RuntimeError("AGENT_MODEL_CALL_BUDGET_EXCEEDED", "模型请求次数超过预算");
      }
      messages.push({
        role: "user",
        content: "当前模型端点不支持工具调用，请只返回 JSON 对象，不要返回 tool_calls。",
      });
      continue;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = parseReplyText(reply.text);
      const candidate =
        parsed.candidate && typeof parsed.candidate === "object" && !Array.isArray(parsed.candidate)
          ? (parsed.candidate as Record<string, unknown>)
          : undefined;
      const hasQuestions =
        Array.isArray(parsed.openQuestions) && parsed.openQuestions.length > 0;
      if (candidate && input.validateCandidate && !hasQuestions) {
        const validation = input.validateCandidate(candidate);
        if (!validation.valid) {
          if (validation.retryable && stats.modelRequests < input.budget.maxModelRequests) {
            messages.push({ role: "assistant", content: reply.text ?? "" });
            messages.push({
              role: "user",
              content: JSON.stringify({
                validationFeedback: {
                  errorCode: validation.errorCode,
                  message: validation.message,
                },
                instruction:
                  "请使用授权只读工具核对编制、地名或规则后修正候选格式；若原意仍不清楚，请返回 openQuestions 并省略不确定字段。",
              }),
            });
            repairCount += 1;
            continue;
          }
          stats.durationMs = Math.max(0, now() - started);
          return { reply: parsed, stats, validation };
        }
      }
      stats.durationMs = Math.max(0, now() - started);
      return { reply: parsed, stats };
    } catch (error) {
      const runtime = toRuntimeError(error, "AGENT_INVALID_OUTPUT");
      if (
        (runtime.code === "AGENT_INVALID_OUTPUT" || runtime.code === "AGENT_EMPTY_OUTPUT") &&
        stats.modelRequests < input.budget.maxModelRequests
      ) {
        repairCount += 1;
        if (reply.text) messages.push({ role: "assistant", content: reply.text });
        messages.push({
          role: "user",
          content: "上一次回复不是有效的 JSON 对象。请只返回 JSON 对象，不要附加说明或 Markdown。",
        });
        continue;
      }
      throw runtime;
    }
  }
  void lastToolCalls;
  void repairCount;
  throw new RuntimeError("AGENT_MODEL_CALL_BUDGET_EXCEEDED", "模型请求次数超过预算");
}
