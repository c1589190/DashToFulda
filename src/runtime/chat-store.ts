import { closeSync, existsSync, mkdirSync, openSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fencedWrite } from './agent-job-fence.js';
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { ordinaryAuth, inputDigest, makeReceipt, replayReceipt, requireOperationId } from "./core.js";
import type { RunContext, ServiceDeps } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import type { Principal } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import { resolveChatWriteScope } from "./chat-access.js";
import type { ChatSendInput, ChatChannelId, ChatChannelState, ChatRoundFile } from "./chat-types.js";

function emptyChannel(channelId: ChatChannelId): ChatChannelState {
  return { channelId, nextSequence: 0, messages: [] };
}

export function emptyChatRound(
  campaignId: string,
  openingHour: number,
  updatedAt: string,
): ChatRoundFile {
  return {
    schemaVersion: 1,
    campaignId,
    openingHour,
    channels: { red: emptyChannel("red"), blue: emptyChannel("blue") },
    cursors: [],
    receipts: {},
    updatedAt,
  };
}

export function chatPath(store: { rootDir: string }, openingHour: number): string {
  return join(store.rootDir, "chat", `H${String(openingHour).padStart(3, "0")}.json`);
}

function normalizeChannel(
  channelId: ChatChannelId,
  raw: unknown,
): ChatChannelState {
  const value = raw as Partial<ChatChannelState> | undefined;
  const messages = Array.isArray(value?.messages) ? value.messages : [];
  const nextSequence =
    typeof value?.nextSequence === "number" && Number.isSafeInteger(value.nextSequence)
      ? value.nextSequence
      : messages.reduce((max, item) => Math.max(max, Number(item?.sequence ?? 0)), 0);
  return { channelId, nextSequence, messages: messages as ChatChannelState["messages"] };
}

export function readChatRound(
  store: { rootDir: string },
  campaignId: string,
  openingHour: number,
  now: string,
): ChatRoundFile {
  const path = chatPath(store, openingHour);
  if (!existsSync(path)) return emptyChatRound(campaignId, openingHour, now);
  let raw: Partial<ChatRoundFile>;
  try {
    raw = readJsonFile<Partial<ChatRoundFile>>(path);
  } catch {
    throw new RuntimeError("WORK_STORAGE_ERROR", "群聊工作存档无法解析");
  }
  if (
    !raw ||
    raw.schemaVersion !== 1 ||
    raw.campaignId !== campaignId ||
    raw.openingHour !== openingHour ||
    !raw.channels ||
    typeof raw.channels !== "object"
  ) {
    throw new RuntimeError("WORK_STORAGE_ERROR", "群聊工作存档字段无效");
  }
  const channels: Record<string, ChatChannelState> = {};
  for (const channelId of ["red", "blue"] as const) {
    channels[channelId] = normalizeChannel(channelId, raw.channels[channelId]);
  }
  if (!Array.isArray(raw.cursors)) raw.cursors = [];
  if (!raw.receipts || typeof raw.receipts !== "object") raw.receipts = {};
  return {
    schemaVersion: 1,
    campaignId,
    openingHour,
    channels,
    cursors: raw.cursors,
    receipts: raw.receipts,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
}

export function writeChatRound(store: { rootDir: string }, file: ChatRoundFile): void {
  const path = chatPath(store, file.openingHour);
  mkdirSync(dirname(path), { recursive: true });
  writeJsonAtomic(path, file);
}

export function listChatHours(store: { rootDir: string }): number[] {
  const dir = join(store.rootDir, "chat");
  if (!existsSync(dir)) return [];
  const hours: number[] = [];
  for (const entry of readdirSync(dir)) {
    const match = /^H(\d{3,})\.json$/.exec(entry);
    if (match) hours.push(Number(match[1]));
  }
  return hours.sort((a, b) => a - b);
}

export interface ChatRunContext extends RunContext {
  round: RoundWorkFile;
  chat: ChatRoundFile;
}

export function executeChatOp<T>(
  deps: ServiceDeps,
  principal: Principal,
  openingHour: number,
  method: string,
  input: Pick<ChatSendInput, "operationId" | "seat" | "channelId">,
  handler: (ctx: ChatRunContext) => T,
): T {
  const started = performance.now();
  const operationId = requireOperationId(input);
  const requestDigest = inputDigest(method, input);
  const lock = `${chatPath(deps.store, openingHour)}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  let fd: number;
  try {
    fd = openSync(lock, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new RuntimeError("VERSION_CONFLICT", "群聊正在写入，请稍后重试");
    }
    throw error;
  }
  let officialStateChanged = false;
  try {
    const campaign = deps.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    let auth;
    try {
      auth = ordinaryAuth(deps, campaign, principal);
    } catch (error) {
      const runtime = toRuntimeError(error);
      deps.logger?.warn(`runtime.${method}`, {
        operation: "runtime",
        result: "rejected",
        campaignId: campaign.campaignId,
        gameHour: openingHour,
        errorCode: runtime.code,
        counts: { officialStateChanged: false },
      });
      throw runtime;
    }
    const scope = resolveChatWriteScope(auth, input.channelId, input.seat);
    const round = deps.store.readRound(openingHour);
    if (!round || round.campaignId !== campaign.campaignId) {
      throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    }
    if (round.phase !== "recon_intake" && round.phase !== "orders_intake") {
      throw new RuntimeError("CHAT_READ_ONLY", "当前阶段群聊只读", { phase: round.phase });
    }
    const chat = readChatRound(deps.store, campaign.campaignId, openingHour, deps.now());
    const replayed = replayReceipt<T>(
      deps,chat.receipts,
      operationId,
      method,
      auth.participant.id,
      requestDigest,
    );
    if (replayed !== undefined) {
      const previous = replayed as { fromAppointmentId?: string; appointmentId?: string };
      if ((previous.fromAppointmentId ?? previous.appointmentId) !== scope.appointmentId) {
        throw new RuntimeError("OPERATION_CONFLICT", "群聊操作属于另一任职");
      }
      deps.logger?.info(`runtime.${method}`, {
        operation: "runtime",
        result: "duplicate",
        campaignId: campaign.campaignId,
        gameHour: openingHour,
        durationMs: performance.now() - started,
        counts: { replayed: 1, officialStateChanged: false },
      });
      return replayed;
    }
    const result = handler({ deps, auth, campaign, round, chat });
    chat.updatedAt = deps.now();
    chat.receipts[operationId] = makeReceipt(
      deps,
      method,
      operationId,
      auth.participant.id,
      campaign.campaignId,
      requestDigest,
      result,
      openingHour,
    );
    fencedWrite(operationId,requestDigest,true,()=>writeChatRound(deps.store, chat));
    const rawCounts =
      result && typeof result === "object"
        ? (result as { counts?: Record<string, unknown> }).counts
        : undefined;
    const counts: Record<string, number | boolean> = { officialStateChanged: false };
    if (rawCounts && typeof rawCounts === "object") {
      for (const [key, value] of Object.entries(rawCounts)) {
        if (typeof value === "number" || typeof value === "boolean") counts[key] = value;
      }
    }
    deps.logger?.info(`runtime.${method}`, {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: openingHour,
      ...(round.version !== undefined ? { phase: round.phase } : {}),
      durationMs: performance.now() - started,
      counts,
    });
    return result;
  } catch (error) {
    const runtime = officialStateChanged
      ? new RuntimeError("WORK_STORAGE_ERROR", "正式回合已提交，工作收据保存失败", {
          officialStateChanged,
        })
      : toRuntimeError(error);
    if (runtime.code !== "WORK_NOT_INITIALIZED" && runtime.code !== "INVALID_ROUND_STATE") {
      deps.logger?.warn(`runtime.${method}`, {
        operation: "runtime",
        result: officialStateChanged ? "failed" : "rejected",
        gameHour: openingHour,
        durationMs: performance.now() - started,
        errorCode: runtime.code,
        counts: { officialStateChanged },
      });
    }
    throw runtime;
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
