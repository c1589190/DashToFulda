import { z } from "zod";
import type { SeatId } from "../model/types.js";
import { RuntimeError } from "./errors.js";

const name = z.string().trim().min(1);
const positive = z.number().int().positive();
const format = z.enum(["auto", "chat_completions", "responses"]);
const generation = z.strictObject({
  temperature: z.number().min(0).max(2).nullish(),
  top_p: z.number().min(0).max(1).nullish(),
  max_tokens: positive.nullish(),
  max_completion_tokens: positive.nullish(),
  max_output_tokens: positive.nullish(),
  reasoning_effort: name.nullish(),
  thinking: z.strictObject({ type: z.enum(["enabled", "disabled", "auto"]), budget_tokens: positive.optional() }).nullish(),
  json_mode: z.boolean().nullish(),
});
const layer = z.strictObject({
  api_format: format.optional(),
  generation: generation.optional(),
  timeout_ms: positive.max(2147483647).optional(),
});
const route = layer.extend({ context_window: positive.optional() });
export const seatSchema = layer.extend({
  participantId: name.optional(), displayName: name.optional(), model: name.optional(),
  token_file: name.optional(), token: name.optional(),
});
export const endpointSchema = route.extend({
  version: z.literal(1).optional(), base_url: name, model: name,
  api_key_file: name.optional(), api_key: name.optional(), api_key_env: name.optional(),
  profiles_file: name.optional(), gm_model: name.optional(), political_model: name.optional(),
  model_routes: z.record(name, route).optional(),
  model_concurrency: z.array(z.strictObject({ models: z.array(name).min(1), max_in_flight: positive })).optional(),
});
export function invalidConfig(field: string): never {
  throw new RuntimeError("INVALID_RUNTIME_INPUT", `LLM 配置无效，请检查 ${field}`);
}
export function parseConfig<T>(schema: z.ZodType<T>, value: unknown, field: string): T {
  const result = schema.safeParse(value);
  if (!result.success) invalidConfig([field, ...result.error.issues[0]!.path].join("."));
  return result.data;
}

type Settings = z.infer<typeof route>;
export interface LlmEndpointConfig {
  baseUrl: string;
  apiFormat: string;
  model: string;
  apiKey: string;
  concurrency: Array<{ models: string[]; maxInFlight: number }>;
  defaults?: Settings;
  routes?: Record<string, Settings>;
  profiles?: Partial<Record<SeatId, Settings & { model?: string }>>;
}

const limits = ["max_tokens", "max_completion_tokens", "max_output_tokens"] as const;

/** 仅返回非凭据配置。输出额度字段组成同一组，局部设置可清除上层限额。 */
export function resolveLlmSettings(llm: LlmEndpointConfig, seat?: SeatId, selectedModel?: string) {
  const profile = seat && llm.profiles?.[seat];
  const model = selectedModel ?? profile?.model ?? llm.model;
  const modelRoute = llm.routes && Object.hasOwn(llm.routes, model) ? llm.routes[model] : undefined;
  const layers = [llm.defaults, modelRoute, profile];
  const configured = parseConfig(format, profile?.api_format ?? modelRoute?.api_format ?? llm.apiFormat, "api_format");
  let url: URL;
  try { url = new URL(llm.baseUrl); } catch { return invalidConfig("base_url"); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) invalidConfig("base_url");
  const base = url.href.replace(/\/+$/, "");
  const suffix = base.endsWith("/responses") ? "responses" : base.endsWith("/chat/completions") ? "chat_completions" : undefined;
  const apiFormat = configured === "auto"
    ? suffix ?? (/^(?:gpt-|o[134](?:-|$)|codex)/i.test(model) ? "responses" : "chat_completions")
    : configured;
  if (suffix && suffix !== apiFormat) invalidConfig("base_url/api_format");
  const responses = apiFormat === "responses";
  const endpoint = suffix ? base : `${base.endsWith("/v1") ? base : base + "/v1"}/${responses ? "responses" : "chat/completions"}`;
  const merged: z.infer<typeof generation> = {};
  for (const entry of layers) {
    if (!entry?.generation) continue;
    const values = parseConfig(generation, entry.generation, "generation");
    const keys = limits.filter(key => values[key] !== undefined);
    if (keys.length > 1) invalidConfig("generation 中只能指定一个输出额度字段");
    if (keys.length) for (const key of limits) delete merged[key];
    Object.assign(merged, values);
  }
  const { temperature, top_p, reasoning_effort, thinking, json_mode } = merged;
  const contextWindow = modelRoute?.context_window ?? llm.defaults?.context_window;
  const limit = limits.find(key => merged[key] != null);
  if (limit && contextWindow && merged[limit]! > contextWindow) invalidConfig("generation 与 context_window");
  if (responses && thinking) invalidConfig("Responses 不支持 thinking，请配置 reasoning_effort");
  const parameters: Record<string, unknown> = {};
  if (limit) {
    const field = responses ? "max_output_tokens" : limit === "max_tokens" ? "max_tokens" : "max_completion_tokens";
    parameters[field] = merged[limit];
  }
  if (temperature != null) parameters.temperature = temperature;
  if (top_p != null) parameters.top_p = top_p;
  if (thinking) parameters.thinking = thinking;
  if (reasoning_effort) {
    if (responses) parameters.reasoning = { effort: reasoning_effort };
    else parameters.reasoning_effort = reasoning_effort;
  }
  if (json_mode) {
    if (responses) parameters.text = { format: { type: "json_object" } };
    else parameters.response_format = { type: "json_object" };
  }
  const timeoutMs = profile?.timeout_ms ?? modelRoute?.timeout_ms ?? llm.defaults?.timeout_ms ?? 60_000;
  return { model, apiFormat, endpoint, contextWindow, parameters, timeoutMs };
}
