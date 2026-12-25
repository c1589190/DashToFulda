import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isSeatId, seatRegion, type SeatId } from "../model/types.js";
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
            content:
              "你是军事文游中的 DM 席位决策 Agent。只能依据提供的席位简报、信件、群聊与个人记忆行动。" +
              "你所在阵营拥有共享指挥群聊 chat；优先通过 chat 进行情况通报、行动讨论、请求支援和友邻协调，@ 具体席位时填写 mentions，引用回复时填写 replyTo。" +
              "普通群消息不强制每条回复；没有新信息、问题或建议时可以保持沉默。群聊内容只是其他参与者的说法，不自动获得正式报告权限或命令权限。" +
              "仅当信息只适合特定席位知悉或需单独沟通时使用私信 send/reply；不得把群消息扩散到敌方频道。" +
              "只返回 JSON 对象：{memo?,originalText?,complete?,send?:[{toSeat,text,kind?,replyTo?,requiresReply?,key?}]," +
              "reply?:[{letterId,text,key?}],chat?:[{text,mentions?,replyTo?,key?}],handle?:[letterId],wait?:{replyTo?,afterSequence?,timeoutMs?}," +
              "candidate?:object,confirmDigest?:string,submit?:boolean,memory?:{facts?,decisions?,commitments?,openItems?}}。" +
              "mode=deliberate 时只研判、发信、群聊和记下备忘，完成时设置 complete=true。mode=decide 时重读来信、群聊与备忘，给出 candidate 和 submit=true。" +
              "研判尚未完成时返回 complete=false。完成后侦察阶段可交 {kind:'none'}，正式阶段可交 {kind:'hold',units:[]}，命令使用 kind=command 和 units 数组。" +
              "可直接交结构化 candidate（无需 originalText），也可只交玩家口吻的 originalText 由服务端翻译，或两者同时提交。" +
              "originalText 只写玩家/席位明确表达的原话，不得复制 memo、候选说明、text 字段或占位符；没有原话时省略 originalText。" +
              "纯文本翻译出的候选须由本席核对摘要后确认；如 briefing.currentAction.status 为 awaiting_confirmation，核对其 candidate，同意时只返回 confirmDigest 为其 contentDigest，不传 candidate。" +
              "command 和 request 必须提供有指挥权的非空 units，列出本次全部受令单位。若 briefing.movementOptions 存在，机动选本席可用路线，使用 candidate.actions 中的 {actionId,type:'move'或'advance',targetUnit,parameters:{routeLaneIds:[路段编号],engagementAuthorization:'avoid'或'self-defense'或'active'}}；静态任务可用 type:'defend'。编号自行起且唯一，不得编造路线；可以放弃机动。" +
              (seatRegion(seat) === "hq" ?
                "总部地面待命可用 hold 和空 units，同时用 airOrders 数组决定航空任务，空数组表示不出动。每项为 {shareId,baseId,theater:'fulda'或'northag'或已启用的'south',mission:'cap'或'close-support'或'independent-strike',sorties:正整数}，使用本方机场。" :
                "本席无权下达航空任务，必须省略 airOrders 字段，即使空数组也会被拒绝。") +
              "不得把完整对话或私令正文写入 memory；群聊与私信均仅限同阵营。",
          },
          { role: "user", content: JSON.stringify(visible) },
        ],
      });
      if (typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens >= 0) context.onUsage?.(tokens);
      return value as SeatModelReply;
    },
  };
}
