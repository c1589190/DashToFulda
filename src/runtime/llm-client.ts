import { Semaphore } from "./agent-executor-types.js";
import { RuntimeError } from "./errors.js";
import { resolveLlmSettings, type LlmEndpointConfig } from "./llm-settings.js";
import type { SeatId } from "../model/types.js";

export interface ModelRequest {
  seat?: SeatId;
  model?: string;
  timeoutMs?: number;
  messages: Array<{ role: string; content: string }>;
}

interface Reply {
  choices?: Array<{ finish_reason?: string; message?: { content?: string | null } }>;
  status?: string;
  incomplete_details?: { reason?: string };
  output?: Array<{ content?: Array<{ type: string; text?: string }> }>;
  output_text?: string;
  usage?: { total_tokens?: number };
}

function parseReply(payload: Reply) {
  const choice = payload.choices?.[0];
  if (choice?.finish_reason === "length" || payload.incomplete_details?.reason === "max_output_tokens") {
    throw new RuntimeError("AGENT_OUTPUT_TRUNCATED", "模型报告达到输出上限，未提交动作");
  }
  if (payload.status === "incomplete" || payload.status === "failed" || choice?.finish_reason === "content_filter") {
    throw new RuntimeError("AGENT_OUTPUT_INCOMPLETE", "模型未完成生成");
  }
  const text = choice?.message?.content ?? payload.output_text ?? payload.output?.flatMap(item => item.content ?? [])
    .filter(item => item.type === "output_text").map(item => item.text).join("");
  if (!text?.trim()) throw new RuntimeError("AGENT_EMPTY_OUTPUT", "模型未返回正文");
  const json = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)```$/i, "$1");
  let value: unknown;
  try { value = JSON.parse(json); } catch { /* 不传播含原文的解析异常。 */ }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RuntimeError("AGENT_INVALID_OUTPUT", "模型未返回有效 JSON 对象");
  }
  return { value, tokens: payload.usage?.total_tokens };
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

export function createLlmClient(llm: LlmEndpointConfig) {
  const limits = modelPools(llm);
  return async function request(input: ModelRequest) {
    const { endpoint, apiFormat, parameters, model, timeoutMs } = resolveLlmSettings(llm, input.seat, input.model);
    const body = apiFormat === "responses" ? { model, input: input.messages, ...parameters }
      : { model, messages: input.messages, ...parameters };
    const send = async () => {
      const signal = AbortSignal.timeout(input.timeoutMs ?? timeoutMs);
      try {
        const response = await fetch(endpoint, {
          method: "POST", redirect: "error", signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${llm.apiKey}` },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new RuntimeError("AGENT_MODEL_FAILED", `模型服务返回 HTTP ${response.status}`);
        const payload = await response.json() as Reply;
        return { ...parseReply(payload), model, apiFormat };
      } catch (error) {
        if (error instanceof RuntimeError) throw error;
        if (signal.aborted) throw new RuntimeError("AGENT_MODEL_TIMEOUT", "模型请求超时");
        throw new RuntimeError("AGENT_MODEL_FAILED", "模型调用失败");
      }
    };
    const pool = limits.get(model);
    return pool ? pool.run(send) : send();
  };
}
