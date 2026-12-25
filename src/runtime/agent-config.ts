import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { agentPrompt } from './agent-library.js';
import { isSeatId, type SeatId } from "../model/types.js";
import type { SeatModel, SeatModelContext, SeatModelReply } from "./agent-model.js";
import { createLlmClient } from "./llm-client.js";
import {
  endpointSchema, invalidConfig, parseConfig, resolveLlmSettings, seatSchema, type LlmEndpointConfig,
} from "./llm-settings.js";

export { createLlmClient, resolveLlmSettings, type LlmEndpointConfig };

export interface SeatAgentConfig {
  seat: SeatId;
  participantId?: string;
  displayName?: string;
  token: string;
  model?: string;
  modelAdapter?: SeatModel;
}

export interface LoadedSeatConfigs {
  seats: SeatAgentConfig[];
  llm?: LlmEndpointConfig;
}

function readJson(path: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  } catch { /* 不回显文件路径和原文。 */ }
  return invalidConfig("JSON 文件或读取权限");
}

function secret(baseDir: string, field: string, inline?: string, file?: string, env?: string): string {
  if ([inline, file, env].filter(Boolean).length !== 1) invalidConfig(field);
  try {
    const value = file ? readFileSync(resolve(baseDir, file), "utf8") : env ? process.env[env] : inline;
    if (value?.trim()) return value.trim();
  } catch { /* 统一凭据读取失败信息。 */ }
  return invalidConfig(field);
}

export function loadSeatAgentConfigs(options: {
  profilesFile?: string;
  llmFile?: string;
  seatFilter?: SeatId[];
  modelAdapter?: SeatModel;
}): LoadedSeatConfigs {
  let profilesFile = options.profilesFile;
  const profiles: NonNullable<LlmEndpointConfig["profiles"]> = {};
  let llm: LlmEndpointConfig | undefined;
  if (options.llmFile) {
    const dir = dirname(resolve(options.llmFile));
    const raw = parseConfig(endpointSchema, readJson(options.llmFile), "llm.json");
    if (!profilesFile && raw.profiles_file) profilesFile = resolve(dir, raw.profiles_file);
    llm = {
      baseUrl: raw.base_url,
      apiFormat: raw.api_format ?? "auto",
      model: raw.model,
      apiKey: secret(dir, "api_key", raw.api_key, raw.api_key_file, raw.api_key_env),
      concurrency: (raw.model_concurrency ?? []).map(group => ({
        models: group.models, maxInFlight: group.max_in_flight,
      })),
      defaults: { generation: raw.generation, timeout_ms: raw.timeout_ms, context_window: raw.context_window },
      routes: raw.model_routes,
      profiles,
    };
  }
  if (!profilesFile) return invalidConfig("profiles_file");
  const baseDir = dirname(resolve(profilesFile));
  const seats: SeatAgentConfig[] = [];
  for (const [seat, value] of Object.entries(readJson(profilesFile))) {
    if (!isSeatId(seat) || (options.seatFilter && !options.seatFilter.includes(seat))) continue;
    const { participantId, displayName, token_file, token, ...settings } = parseConfig(seatSchema, value, seat);
    profiles[seat] = settings;
    if (llm) resolveLlmSettings(llm, seat);
    seats.push({
      seat,
      ...(participantId ? { participantId } : {}),
      ...(displayName ? { displayName } : {}),
      token: secret(baseDir, "token_file", token, token_file),
      ...(settings.model ? { model: settings.model } : {}),
      ...(options.modelAdapter ? { modelAdapter: options.modelAdapter } : {}),
    });
  }
  if (!seats.length) return invalidConfig("profiles_file 中的席位");
  return { seats, ...(llm ? { llm } : {}) };
}

export function createOpenAiCompatibleModel(
  llm: LlmEndpointConfig,
  options: { timeoutMs?: number; modelName?: string } = {},
): SeatModel {
  const request = createLlmClient(llm);
  return {
    name: `http:${options.modelName ?? llm.model}`,
    async generate(context: SeatModelContext): Promise<SeatModelReply> {
      const { seat, mode, stage, openingHour, briefing, activity, inbox, sent, chat, memory } = context;
      const visible = { seat, mode, stage, openingHour, briefing, activity, inbox, sent, chat, memory };
      const { value, tokens } = await request({
        seat,
        model: options.modelName ?? context.modelName,
        timeoutMs: options.timeoutMs,
        signal: context.signal,
        messages: [
          {
            role: "system",
            content: agentPrompt(seat,context.campaignId,stage,'protocol').text,
          },
          { role: "user", content: JSON.stringify(visible) },
        ],
      });
      if (typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens >= 0) context.onUsage?.(tokens);
      return value as SeatModelReply;
    },
  };
}
