import { Semaphore } from "./agent-executor-types.js";
import { RuntimeError } from "./errors.js";
import { resolveLlmSettings, type LlmEndpointConfig } from "./llm-settings.js";
import type { SeatId } from "../model/types.js";

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ModelMessage {
  role: string;
  content?: string | null;
  toolCalls?: ModelToolCall[];
  toolCallId?: string;
}

export interface ModelToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  seat?: SeatId;
  model?: string;
  timeoutMs?: number;
  messages: ModelMessage[];
  tools?: ModelToolDefinition[];
  signal?: AbortSignal;
}

interface Reply {
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | null; tool_calls?: unknown };
  }>;
  status?: string;
  incomplete_details?: { reason?: string };
  output?: Array<{
    type?: string;
    id?: string;
    call_id?: string;
    name?: string;
    arguments?: string;
    content?: Array<{ type: string; text?: string }>;
  }>;
  output_text?: string;
  usage?: { total_tokens?: number };
}

function parseToolCalls(raw: unknown, protocol: "chat_completions" | "responses"): ModelToolCall[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型工具调用格式无效");
  }
  const output: ModelToolCall[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型工具调用格式无效");
    }
    let id: unknown;
    let name: unknown;
    let args: unknown;
    if (protocol === "chat_completions") {
      const value = item as {
        id?: unknown;
        function?: { name?: unknown; arguments?: unknown };
      };
      id = value.id;
      name = value.function?.name;
      args = value.function?.arguments;
    } else {
      const value = item as {
        type?: unknown;
        id?: unknown;
        call_id?: unknown;
        name?: unknown;
        arguments?: unknown;
      };
      if (value.type !== "function_call") continue;
      id = value.call_id ?? value.id;
      name = value.name;
      args = value.arguments;
    }
    if (
      typeof id !== "string" ||
      !id.trim() ||
      typeof name !== "string" ||
      !name.trim() ||
      typeof args !== "string"
    ) {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型工具调用缺少有效编号、名称或参数");
    }
    if (ids.has(id)) {
      throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型工具调用编号重复");
    }
    ids.add(id);
    output.push({ id, name, arguments: args });
  }
  return output;
}

function parseJsonText(text: string): unknown {
  const json = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)```$/i, "$1");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    /* 不传播含原文的解析异常。 */
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型未返回有效 JSON 对象");
  }
  return value;
}

function parseReply(payload: Reply, protocol: "chat_completions" | "responses") {
  if (protocol === "chat_completions") {
    const choice = payload.choices?.[0];
    if (
      choice?.finish_reason === "length" ||
      payload.incomplete_details?.reason === "max_output_tokens"
    ) {
      throw new RuntimeError("AGENT_OUTPUT_TRUNCATED", "模型报告达到输出上限，未提交动作");
    }
    if (
      payload.status === "incomplete" ||
      payload.status === "failed" ||
      choice?.finish_reason === "content_filter"
    ) {
      throw new RuntimeError("AGENT_OUTPUT_INCOMPLETE", "模型未完成生成");
    }
    const toolCalls = parseToolCalls(choice?.message?.tool_calls, protocol);
    const text =
      choice?.message?.content ??
      payload.output_text ??
      (Array.isArray(payload.output)
        ? payload.output
            .flatMap((item) => item.content ?? [])
            .filter((item) => item.type === "output_text")
            .map((item) => item.text ?? "")
            .join("")
        : undefined);
    if (toolCalls.length > 0) {
      return {
        toolCalls,
        ...(typeof text === "string" && text.trim() ? { text } : {}),
        tokens: payload.usage?.total_tokens,
      };
    }
    if (!text?.trim()) throw new RuntimeError("AGENT_EMPTY_OUTPUT", "模型未返回正文");
    return {
      value: parseJsonText(text),
      text,
      toolCalls: [],
      tokens: payload.usage?.total_tokens,
    };
  }
  const output = Array.isArray(payload.output) ? payload.output : [];
  if (
    payload.incomplete_details?.reason === "max_output_tokens" ||
    payload.status === "incomplete" ||
    payload.status === "failed"
  ) {
    if (payload.incomplete_details?.reason === "max_output_tokens") {
      throw new RuntimeError("AGENT_OUTPUT_TRUNCATED", "模型报告达到输出上限，未提交动作");
    }
    throw new RuntimeError("AGENT_OUTPUT_INCOMPLETE", "模型未完成生成");
  }
  const textFromOutput = output
    .filter((item) => item.type === "message" || item.type === undefined)
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === "output_text")
    .map((item) => item.text ?? "")
    .join("");
  const text = payload.output_text ?? textFromOutput;
  const toolCalls = parseToolCalls(output, protocol);
  if (toolCalls.length > 0) {
    return {
      toolCalls,
      ...(typeof text === "string" && text.trim() ? { text } : {}),
      tokens: payload.usage?.total_tokens,
    };
  }
  if (!text?.trim()) throw new RuntimeError("AGENT_EMPTY_OUTPUT", "模型未返回正文");
  return {
    value: parseJsonText(text),
    text,
    toolCalls: [],
    tokens: payload.usage?.total_tokens,
  };
}

function chatMessages(messages: ModelMessage[]): unknown[] {
  const special = messages.some((item) => item.toolCalls?.length || item.toolCallId);
  if (!special) return messages;
  return messages.map((item) => {
    if (item.toolCalls?.length) {
      return {
        role: "assistant",
        content: item.content ?? null,
        tool_calls: item.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    if (item.toolCallId) {
      return {
        role: "tool",
        tool_call_id: item.toolCallId,
        content: item.content ?? "",
      };
    }
    return {
      role: item.role,
      ...(item.content !== undefined ? { content: item.content } : {}),
    };
  });
}

function responsesInput(messages: ModelMessage[]): unknown[] {
  const special = messages.some((item) => item.toolCalls?.length || item.toolCallId);
  if (!special) return messages;
  const output: unknown[] = [];
  for (const item of messages) {
    if (item.toolCallId) {
      output.push({
        type: "function_call_output",
        call_id: item.toolCallId,
        output: item.content ?? "",
      });
      continue;
    }
    if (item.toolCalls?.length) {
      if (typeof item.content === "string" && item.content.trim()) {
        output.push({ role: "assistant", content: item.content });
      }
      for (const call of item.toolCalls) {
        output.push({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        });
      }
      continue;
    }
    output.push({
      role: item.role,
      ...(item.content !== undefined ? { content: item.content } : {}),
    });
  }
  return output;
}

// 同一配置创建的所有席位适配器共享模型组配额。
const pools = new WeakMap<LlmEndpointConfig, Map<string, Semaphore>>();
function modelPools(llm: LlmEndpointConfig) {
  const existing = pools.get(llm);
  if (existing) return existing;
  const limits = new Map<string, Semaphore>();
  for (const group of llm.concurrency) {
    const pool = new Semaphore(group.maxInFlight);
    for (const model of group.models) {
      if (limits.has(model) || !Number.isSafeInteger(group.maxInFlight) || group.maxInFlight < 1) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "模型并发分组重复或上限无效");
      }
      limits.set(model, pool);
    }
  }
  pools.set(llm, limits);
  return limits;
}

function requestSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([timeout, external]);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (external.aborted || timeout.aborted) abort();
  external.addEventListener("abort", abort, { once: true });
  timeout.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

export function createLlmClient(llm: LlmEndpointConfig) {
  const limits = modelPools(llm);
  return async function request(input: ModelRequest) {
    const { endpoint, apiFormat, parameters, model, timeoutMs } = resolveLlmSettings(
      llm,
      input.seat,
      input.model,
    );
    const tools = input.tools?.length ? input.tools : undefined;
    const body = apiFormat === "responses"
      ? {
          model,
          input: tools ? responsesInput(input.messages) : input.messages,
          ...parameters,
          ...(tools
            ? {
                tools: tools.map((tool) => ({
                  type: "function",
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                })),
              }
            : {}),
        }
      : {
          model,
          messages: tools ? chatMessages(input.messages) : input.messages,
          ...parameters,
          ...(tools
            ? {
                tools: tools.map((tool) => ({
                  type: "function",
                  function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                  },
                })),
              }
            : {}),
        };
    const send = async () => {
      const signal = requestSignal(input.timeoutMs ?? timeoutMs, input.signal);
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          redirect: "error",
          signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${llm.apiKey}` },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          let detail = "";
          try {
            if (typeof response.text === "function") detail = await response.text();
          } catch {
            /* 错误正文仅用于识别工具协议不支持，不进入异常消息。 */
          }
          if (
            tools &&
            (response.status === 400 || response.status === 422) &&
            /tool/i.test(detail)
          ) {
            throw new RuntimeError("AGENT_TOOLS_UNSUPPORTED", "模型端点不支持工具调用");
          }
          throw new RuntimeError('AGENT_MODEL_FAILED', `模型服务返回 HTTP ${response.status}`, {
            retryable: [408,429,500,502,503,504].includes(response.status),
          });
        }
        const payload = await response.json() as Reply;
        const parsed = parseReply(payload, apiFormat as "chat_completions" | "responses");
        return { ...parsed, model, apiFormat };
      } catch (error) {
        if (error instanceof RuntimeError) {
          if (error.code === "AGENT_TOOLS_UNSUPPORTED") throw error;
          if (signal.aborted && (error.code === "AGENT_MODEL_TIMEOUT" || signal.reason)) {
            if (input.signal?.aborted) {
              throw new RuntimeError("AGENT_MODEL_ABORTED", "模型请求已中止");
            }
          }
          throw error;
        }
        if (signal.aborted) {
          if (input.signal?.aborted) {
            throw new RuntimeError("AGENT_MODEL_ABORTED", "模型请求已中止");
          }
          throw new RuntimeError("AGENT_MODEL_TIMEOUT", "模型请求超时");
        }
        throw new RuntimeError('AGENT_MODEL_FAILED', '模型调用失败', {retryable:error instanceof TypeError});
      }
    };
    const pool = limits.get(model);
    return pool ? pool.run(send) : send();
  };
}
