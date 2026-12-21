import type { IncomingMessage, ServerResponse } from "node:http";
import type { DecisionRuntimeService } from "./service.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { isSeatId } from "../model/types.js";
import type { Principal } from "./types.js";
import type { SeatId } from "../model/types.js";

const METHOD_MAP: Record<string, keyof DecisionRuntimeService> = {
  get_work_context: "getWorkContext",
  round_status: "getRoundStatus",
  participant_assign: "assignParticipant",
  participant_revoke: "revokeParticipant",
  delegation_grant: "grantDelegation",
  delegation_revoke: "revokeDelegation",
  round_open: "openRound",
  intelligence_query: "queryIntelligence",
  inquiry_record: "recordInquiry",
  inquiry_escalate: "escalateInquiry",
  response_record: "recordResponse",
  response_deliver: "deliverResponse",
  action_record: "actionRecord",
  recon_request: "actionRecord",
  action_get: "actionGet",
  action_confirm: "actionConfirm",
  action_return: "actionReturn",
  action_withdraw: "actionWithdraw",
  recon_freeze: "freezeRecon",
  recon_publish: "publishRecon",
  round_freeze: "freezeOrders",
  review_get: "reviewGet",
  review_act: "reviewAct",
  round_preflight: "preflightOrders",
  adjudication_prepare: "prepareAdjudication",
  task_assign: "assignTask",
  task_update: "updateTask",
  adjudication_save_draft: "saveAdjudicationDraft",
  adjudication_create_draft: "saveAdjudicationDraft",
  trial_run: "runTrial",
  trial_diff: "trialDiff",
  trial_sign: "signTrial",
  round_publish: "publishRound",
  report_export: "exportReport",
  report_deliver: "deliverReport",
  seat_briefing: "getSeatBriefing",
  recon_receipt: "getReconReceipt",
  activity_status: "getActivityStatus",
  activity_complete: "completeActivity",
  activity_control: "controlActivity",
  communication_contacts: "communicationContacts",
  communication_send: "communicationSend",
  communication_reply: "communicationReply",
  communication_handle: "communicationHandle",
  communication_inbox: "communicationInbox",
  communication_wait: "communicationWait",
  chat_channels: "chatChannels",
  chat_read: "chatRead",
  chat_send: "chatSend",
  chat_wait: "chatWait",
  chat_mark_read: "chatMarkRead",
  chat_history: "chatHistory",
  decision_memory_get: "getDecisionMemory",
  decision_memory_update: "updateDecisionMemory",
  operation_receipt: "getOperationReceipt",
  command_intent_submit: "submitCommandIntent",
  command_intent_update: "updateCommandIntent",
  command_intent_get: "getCommandIntent",
  command_intent_confirm: "confirmCommandIntent",
  command_intent_return: "returnCommandIntent",
  command_intent_review: "reviewCommandIntents",
  command_preview: "previewCommand",
  command_preview_group: "previewCommandGroup",
  command_intent_assess: "assessCommandIntent",
  command_intent_adopt: "adoptCommandIntent",
};

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim() || undefined;
  }
  const alternate = req.headers["x-dash-to-fulda-token"];
  return typeof alternate === "string" && alternate.trim() ? alternate.trim() : undefined;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new RuntimeError("BODY_TOO_LARGE", "请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolvePromise({});
        return;
      }
      try {
        resolvePromise(JSON.parse(text));
      } catch {
        reject(new RuntimeError("INVALID_JSON", "请求体不是有效 JSON"));
      }
    });
    req.on("error", (error) => reject(error));
  });
}

function statusFor(error: RuntimeError): number {
  if (
    error.code === "AUTH_REQUIRED" ||
    error.code === "INVALID_CREDENTIAL" ||
    error.code === "PARTICIPANT_REVOKED" ||
    error.code === "NO_ACTIVE_APPOINTMENT"
  ) {
    return 401;
  }
  if (
    error.code === "PERMISSION_DENIED" ||
    error.code === "TASK_NOT_ASSIGNED" ||
    error.code === "GA_CANNOT_CONFIRM" ||
    error.code === "UNAUTHORIZED_CONFIRMATION" ||
    error.code === "UNAUTHORIZED_RECIPIENT" ||
    error.code === "CROSS_SIDE_COMMUNICATION_DENIED"
  ) {
    return 403;
  }
  if (
    error.code.startsWith("UNKNOWN_") ||
    error.code === "ROUND_NOT_PUBLISHED" ||
    error.code === "RECON_NOT_PUBLISHED" ||
    error.code === "TRIAL_NOT_COMPLETED"
  ) {
    return 404;
  }
  if (
    error.code === "VERSION_CONFLICT" ||
    error.code === "OPERATION_CONFLICT" ||
    error.code === "STALE_CONFIRMATION" ||
    error.code === "STALE_PREVIEW_VERSION" ||
    error.code === "PREVIEW_BASELINE_MISMATCH" ||
    error.code === "PREVIEW_RULES_MISMATCH" ||
    error.code === "STALE_ASSESSMENT" ||
    error.code === "STALE_PREVIEW_SELECTION" ||
    error.code === "PREVIEW_BASELINE_UNAVAILABLE" ||
    error.code === "ASSESSMENT_NOT_COMPLETED" ||
    error.code === "ASSESSMENT_NO_SUGGESTION" ||
    error.code === "INVALID_INTENT_STATE" ||
    error.code === "ROUND_ALREADY_OPEN" ||
    error.code === "ROUND_ALREADY_PUBLISHED" ||
    error.code === "DELIBERATION_PAUSED" ||
    error.code === "DELIBERATION_ALREADY_COMPLETED" ||
    error.code === "DELIBERATION_TIMED_OUT" ||
    error.code === "CHAT_READ_ONLY" ||
    error.code === "INVALID_LETTER_STATE"
  ) {
    return 409;
  }
  if (error.code === "BODY_TOO_LARGE") return 413;
  return 400;
}

function queryNumber(url: URL, key: string, required = false): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw.trim() === "") {
    if (!required) return undefined;
    throw new RuntimeError("INVALID_RUNTIME_INPUT", `缺少参数 ${key}`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", `参数 ${key} 无效`);
  }
  return value;
}

export async function handleRuntimeApi(
  req: IncomingMessage,
  res: ServerResponse,
  service: DecisionRuntimeService,
  trustedViewerPrincipal?: () => Principal | undefined,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/runtime/")) return false;
  try {
    const method = req.method ?? "GET";
    const reviewPath =
      url.pathname === "/api/runtime/commands" ||
      url.pathname === "/api/runtime/command-preview" ||
      url.pathname === "/api/runtime/command-preview-group";
    const token = bearerToken(req);
    const explicit = req.headers.authorization !== undefined || req.headers['x-dash-to-fulda-token'] !== undefined;
    const principal = token ? service.authenticate(token)
      : !explicit && method === 'GET' && reviewPath ? trustedViewerPrincipal?.() : undefined;
    if (!principal) throw new RuntimeError('AUTH_REQUIRED', '缺少有效 Bearer 连接凭据');
    if (method === "GET") {
      if (url.pathname === "/api/runtime/context") {
        const openingHour = queryNumber(url, "openingHour");
        const result = service.getWorkContext(principal, {
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/status") {
        const openingHour = queryNumber(url, "openingHour");
        const result = service.getRoundStatus(principal, {
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/receipt") {
        const operationId = url.searchParams.get("operationId") ?? "";
        const openingHour = queryNumber(url, "openingHour");
        const result = service.getOperationReceipt(principal, {
          operationId,
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/report") {
        const seat = url.searchParams.get("seat") ?? "";
        if (!isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const openingHour = queryNumber(url, "openingHour");
        const result = service.exportReport(principal, {
          seat,
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/intelligence") {
        const seat = url.searchParams.get("seat") ?? "";
        if (!isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const atHour = queryNumber(url, "atHour", true)!;
        const result = service.queryIntelligence(principal, { seat, atHour });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/briefing") {
        const seatRaw = url.searchParams.get("seat");
        const seat = seatRaw ? seatRaw : undefined;
        if (seat && !isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const openingHour = queryNumber(url, "openingHour");
        const atHour = queryNumber(url, "atHour");
        const result = service.getSeatBriefing(principal, {
          ...(seat ? { seat: seat as SeatId } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(atHour !== undefined ? { atHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/recon-receipt") {
        const seatRaw = url.searchParams.get("seat");
        const seat = seatRaw ? seatRaw : undefined;
        if (seat && !isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const openingHour = queryNumber(url, "openingHour");
        const atHour = queryNumber(url, "atHour");
        const result = service.getReconReceipt(principal, {
          ...(seat ? { seat: seat as SeatId } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(atHour !== undefined ? { atHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/activity") {
        const seatRaw = url.searchParams.get("seat");
        const seat = seatRaw ? seatRaw : undefined;
        if (seat && !isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const openingHour = queryNumber(url, "openingHour");
        const stageRaw = url.searchParams.get("stage");
        const stage = stageRaw === "recon" || stageRaw === "orders" ? stageRaw : undefined;
        const result = service.getActivityStatus(principal, {
          ...(seat ? { seat: seat as SeatId } : {}),
          ...(stage ? { stage } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/commands") {
        const openingHour = queryNumber(url, "openingHour");
        const seatRaw = url.searchParams.get("seat");
        const seat = seatRaw ? seatRaw : undefined;
        if (seat && !isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const stageRaw = url.searchParams.get("stage");
        const stage =
          stageRaw === "recon" || stageRaw === "orders"
            ? stageRaw
            : stageRaw
              ? (() => {
                  throw new RuntimeError("INVALID_RUNTIME_INPUT", "阶段无效");
                })()
              : undefined;
        const includePreviewRaw = url.searchParams.get("includePreview");
        const includePreview = !(includePreviewRaw === "0" || includePreviewRaw === "false");
        const result = service.reviewCommandIntents(principal, {
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(seat ? { seat: seat as SeatId } : {}),
          ...(stage ? { stage } : {}),
          includePreview,
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/command") {
        const intentId = url.searchParams.get("intentId") ?? "";
        const version = queryNumber(url, "version");
        const openingHour = queryNumber(url, "openingHour");
        const result = service.getCommandIntent(principal, {
          intentId,
          ...(version !== undefined ? { version } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/command-preview") {
        const intentId = url.searchParams.get("intentId") ?? "";
        const intentVersion = queryNumber(url, "intentVersion");
        const openingHour = queryNumber(url, "openingHour");
        const baselineDigest = url.searchParams.get("baselineDigest") ?? undefined;
        const rulesVersion = url.searchParams.get("rulesVersion") ?? undefined;
        const result = service.previewCommand(principal, {
          intentId,
          ...(intentVersion !== undefined ? { intentVersion } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(baselineDigest ? { baselineDigest } : {}),
          ...(rulesVersion ? { rulesVersion } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/command-preview-group") {
        const openingHour = queryNumber(url, "openingHour");
        const stageRaw = url.searchParams.get("stage");
        const stage =
          stageRaw === "recon" || stageRaw === "orders"
            ? stageRaw
            : stageRaw
              ? (() => {
                  throw new RuntimeError("INVALID_RUNTIME_INPUT", "阶段无效");
                })()
              : undefined;
        const scopeRaw = url.searchParams.get("scope");
        const scope =
          scopeRaw === "seat" || scopeRaw === "side" || scopeRaw === "campaign"
            ? scopeRaw
            : scopeRaw
              ? (() => {
                  throw new RuntimeError("INVALID_RUNTIME_INPUT", "预演范围无效");
                })()
              : undefined;
        const seatRaw = url.searchParams.get("seat");
        if (seatRaw && !isSeatId(seatRaw)) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        }
        const sideRaw = url.searchParams.get("side");
        if (sideRaw && sideRaw !== "red" && sideRaw !== "blue") {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "阵营无效");
        }
        const selectionDigest = url.searchParams.get("selectionDigest") ?? undefined;
        const result = service.previewCommandGroup(principal, {
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(stage ? { stage } : {}),
          ...(scope ? { scope } : {}),
          ...(seatRaw ? { seat: seatRaw as SeatId } : {}),
          ...(sideRaw ? { side: sideRaw as "red" | "blue" } : {}),
          ...(selectionDigest ? { selectionDigest } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/chat/channels") {
        const seatRaw = url.searchParams.get("seat");
        if (seatRaw && !isSeatId(seatRaw)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const openingHour = queryNumber(url, "openingHour");
        const result = service.chatChannels(principal, {
          ...(seatRaw ? { seat: seatRaw as SeatId } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/chat" || url.pathname === "/api/runtime/chat/messages") {
        const seatRaw = url.searchParams.get("seat");
        if (seatRaw && !isSeatId(seatRaw)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const channelRaw = url.searchParams.get("channelId");
        if (channelRaw && channelRaw !== "red" && channelRaw !== "blue") {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "频道无效");
        }
        const openingHour = queryNumber(url, "openingHour");
        const afterSequence = queryNumber(url, "afterSequence");
        const limit = queryNumber(url, "limit");
        const unreadOnly = ["1", "true"].includes(url.searchParams.get("unreadOnly") ?? "");
        const result = service.chatRead(principal, {
          ...(seatRaw ? { seat: seatRaw as SeatId } : {}),
          ...(channelRaw ? { channelId: channelRaw as "red" | "blue" } : {}),
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(afterSequence !== undefined ? { afterSequence } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(unreadOnly ? { unreadOnly } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/chat/history") {
        const seatRaw = url.searchParams.get("seat");
        if (seatRaw && !isSeatId(seatRaw)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const channelRaw = url.searchParams.get("channelId");
        if (channelRaw && channelRaw !== "red" && channelRaw !== "blue") {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "频道无效");
        }
        const limitPerRound = queryNumber(url, "limitPerRound");
        const openingHour = queryNumber(url, "openingHour");
        const result = service.chatHistory(principal, {
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(seatRaw ? { seat: seatRaw as SeatId } : {}),
          ...(channelRaw ? { channelId: channelRaw as "red" | "blue" } : {}),
          ...(limitPerRound !== undefined ? { limitPerRound } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/memory") {
        const seatRaw = url.searchParams.get("seat");
        const seat = seatRaw ? seatRaw : undefined;
        if (seat && !isSeatId(seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
        const result = service.getDecisionMemory(principal, {
          ...(seat ? { seat: seat as SeatId } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      sendJson(res, 404, { ok: false, errorCode: "UNKNOWN_PATH", message: "未知工作台路径" });
      return true;
    }
    if (method === "POST" && url.pathname === "/api/runtime/call") {
      const body = (await readBody(req)) as { method?: unknown; input?: unknown };
      if (!body || typeof body.method !== "string" || !body.method.trim()) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少调用的方法名");
      }
      const key = Object.hasOwn(METHOD_MAP, body.method) ? METHOD_MAP[body.method] : undefined;
      if (!key) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "工作台不允许调用该方法");
      }
      if (body.input !== undefined && (!body.input || typeof body.input !== 'object' || Array.isArray(body.input))) {
        throw new RuntimeError('INVALID_RUNTIME_INPUT', '工作台参数须为对象');
      }
      const input = body.input ?? {};
      const target = service[key] as unknown as (
        principal: Principal,
        input?: unknown,
      ) => unknown;
      const result = await target.call(service, principal, input);
      sendJson(res, 200, { ok: true, result });
      return true;
    }
    res.setHeader("Allow", "GET, POST");
    sendJson(res, 405, { ok: false, errorCode: "METHOD_NOT_ALLOWED", message: "仅支持 GET 与 POST" });
    return true;
  } catch (error) {
    const runtime = toRuntimeError(error, "WORKBENCH_ERROR");
    sendJson(res, statusFor(runtime), {
      ok: false,
      errorCode: runtime.code,
      message: runtime.message,
      ...(runtime.details ? { details: runtime.details } : {}),
    });
    return true;
  }
}
