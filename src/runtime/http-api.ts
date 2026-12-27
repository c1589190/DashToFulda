import { readFormationCombatView } from "../deployment/combat-power.js";
import { currentPowerCorrection } from "../timeline/combat-power-correction.js";
import { agentJobs } from './agent-jobs.js';
import { resolveAuth } from './core.js';
import { diagnosticReport } from '../logging/diagnostics.js';
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DecisionRuntimeService } from "./service.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { isSeatId } from "../model/types.js";
import type { Principal } from "./types.js";
import type { SeatId } from "../model/types.js";

const METHOD_MAP: Record<string, keyof DecisionRuntimeService> = {
  get_work_context: "getWorkContext",
  round_status: "getRoundStatus",
  combat_rules_get: "getCombatRules",
  combat_rules_preview: "previewCombatRules",
  seat_combat_power: "getSeatCombatPower",
  command_tactic_catalog: "getCommandTactics",
  command_tactic_preview: "previewCommandTactics",
  command_tactic_set: "setCommandTactic",
  command_tactic_set_batch: "setCommandTacticBatch",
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
  r2_adjudication_trial: "runR2Adjudication",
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
  campaign_step:'campaignStep', campaign_control:'campaignControl',
  command_assessment_submit: 'submitCommandAssessment',
  gm_seat_resolve:'gmSeatResolve', gm_seat_send:'gmSeatSend', gm_seat_reply:'gmSeatReply', gm_seat_inbox:'gmSeatInbox', gm_seat_ack:'gmSeatAck',
  command_intent_adopt: "adoptCommandIntent",
  timeline_upgrade: "upgradeTimeline",
  timeline_list_nodes: "listTimelineNodes",
  timeline_get_node: "getTimelineNode",
  timeline_preview_r2_retention: "previewTimelineR2Retention",
  timeline_fork: "forkTimelineBranch",
  timeline_preview_correction: "previewTimelineCorrection",
  timeline_apply_correction: "applyTimelineCorrection",
  timeline_start_replay: "startTimelineReplay",
  timeline_get_replay: "getTimelineReplay",
  timeline_resume_replay: "resumeTimelineReplay",
  timeline_cancel_replay: "cancelTimelineReplay",
  timeline_compare: "compareTimelineNodes",
  timeline_activate: "activateTimelineBranch",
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
    error.code === "RULES_DIGEST_MISMATCH" ||
    error.code === "RULES_NOT_READY" ||
    error.code === "RULE_RESOURCE_MISSING" ||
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
    error.code === "INVALID_LETTER_STATE" ||
    error.code === "TIMELINE_NOT_UPGRADED" ||
    error.code === "BRANCH_READ_ONLY" ||
    error.code === "BRANCH_HEAD_CONFLICT" ||
    error.code === "ALREADY_FORMAL_LINE" ||
    error.code === "ACTIVE_CANDIDATES" ||
    error.code === "TARGET_INCOMPLETE" ||
    error.code === "STALE_APPROVAL" ||
    error.code === "STALE_PREVIEW" ||
    error.code === "CORRECTION_INVALID" ||
    error.code === "CORRECTION_STALE_EXPECTED" ||
    error.code === "REPLAY_PENDING" ||
    error.code === "REPLAY_NOT_PENDING" ||
    error.code === "REPLAY_ALREADY_COMPLETED" ||
    error.code === "REPLAY_CANCELLED" ||
    error.code === "REPLAY_BLOCKED" ||
    error.code === "REPLAY_STATE_CONFLICT" ||
    error.code === "ACTIVATION_CONFLICT" ||
    error.code === "FORMAL_LINE_LOCKED" ||
    error.code === "TIMELINE_SNAPSHOT_MISSING" ||
    error.code === "TIMELINE_STORAGE_ERROR"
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
  trustedViewerPrincipal?: (hostOnly?: boolean) => Principal | undefined,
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
    const operations = url.pathname.startsWith('/api/runtime/operations/');
    const workbenchPath = operations || url.pathname.startsWith('/api/runtime/timeline/') ||
      (url.pathname === '/api/runtime/call' && method === 'POST');
    if(explicit && service.store.readCampaign()?.externalCommand && (!token || !service.authenticateDetail(token).auth.gm)) {
      throw new RuntimeError('PERMISSION_DENIED','外部席位请使用本身份的 MCP 接入');
    }
    const principal = token ? service.authenticate(token)
      : !explicit && method === 'GET' && reviewPath ? trustedViewerPrincipal?.()
      : !explicit && workbenchPath && req.headers['x-fulda-workbench'] === 'local' ? trustedViewerPrincipal?.(true) : undefined;
    if (!principal) throw new RuntimeError('AUTH_REQUIRED', '缺少有效 Bearer 连接凭据');
    if (operations) {
      const route = url.pathname.slice('/api/runtime/operations/'.length);
      const authorize = () => {
        const campaign = service.store.readCampaign();
        if (!campaign || !resolveAuth(service.deps,campaign,principal).host)
          throw new RuntimeError('PERMISSION_DENIED','仅主持人可查看运行诊断');
        return campaign.campaignId;
      };
      const campaignId=authorize();
      let result:unknown;
      if (route==='jobs' && method==='GET') result=agentJobs(service).list(principal);
      else if (route==='jobs' && method==='POST') {
        const body=await readBody(req) as {operationId:string;version:number;action:'check'|'cancel'|'retry'};
        if (!body || typeof body.operationId!=='string' || !Number.isSafeInteger(body.version))
          throw new RuntimeError('INVALID_RUNTIME_INPUT','缺少任务编号或版本');
        agentJobs(service).act(principal,body.operationId,body.version,body.action);
        result=agentJobs(service).list(principal);
      } else if ((method==='GET' && ['diagnostics','export'].includes(route)) || (method==='POST' && route==='archive')) {
        result=await diagnosticReport(service.deps.logger?.directory,campaignId,url.searchParams,
          route==='archive'?'archive':route==='export'?'export':'page');
        if (authorize()!==campaignId) throw new RuntimeError('VERSION_CONFLICT','战局已变化');
      } else throw new RuntimeError('INVALID_RUNTIME_INPUT','未知运行操作');
      sendJson(res,200,{ok:true,result});
      return true;
    }
    if (method === "GET") {
      if (url.pathname === "/api/runtime/timeline/nodes") {
        const limit = queryNumber(url, "limit");
        const kind = url.searchParams.get("kind") ?? undefined;
        if (kind && !["opening", "round", "correction"].includes(kind)) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "节点类型无效");
        }
        const result = service.listTimelineNodes(principal, {
          ...(url.searchParams.get("campaignId")
            ? { campaignId: url.searchParams.get("campaignId")! }
            : {}),
          ...(url.searchParams.get("branchId")
            ? { branchId: url.searchParams.get("branchId")! }
            : {}),
          ...(kind ? { kind: kind as "opening" | "round" | "correction" } : {}),
          ...(url.searchParams.get("cursor")
            ? { cursor: url.searchParams.get("cursor")! }
            : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname.startsWith("/api/runtime/timeline/nodes/")) {
        const nodeId = decodeURIComponent(url.pathname.slice("/api/runtime/timeline/nodes/".length));
        if (!nodeId || nodeId.includes("/")) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "节点编号无效");
        }
        const includeStateRaw = url.searchParams.get("includeState");
        const result = service.getTimelineNode(principal, {
          nodeId,
          includeState: ['1', 'true', 'editor'].includes(includeStateRaw ?? ''),
          includeR2Review: url.searchParams.get('includeR2Review') === 'true',
        });
        if (includeStateRaw === 'editor' && result.state) {
          // 编辑器只需可修改字段，省去庞大的编制树、私有目标关联和完整报告。
          const { state, ...summary } = result;
          const combatPowerId = url.searchParams.get('combatPowerId');
          if (combatPowerId !== null) {
            if (state.combatRules?.version !== 'R2' || !state.deployments?.entities.some(row => row.id === combatPowerId)) {
              throw new RuntimeError('INVALID_RUNTIME_INPUT', '指定节点没有可复核的 R2 独立部署');
            }
            try {
              const view = readFormationCombatView(service.deps.saveDir, state, combatPowerId, { scope: 'deployed' });
              sendJson(res, 200, { ok: true, result: view.powerSelection ?? { status: 'needs-ruling' } });
            } catch {
              sendJson(res, 200, { ok: true, result: { status: 'needs-ruling' } });
            }
            return true;
          }
          const deployments = state.combatRules?.version === 'R2' ? (state.deployments?.entities ?? []).map(({ id, name }) => {
            const current = currentPowerCorrection(state, { kind: 'deployment.combatPower', deploymentId: id });
            return { deploymentId: id, name, combatPower: current.ok ? current.value : null };
          }) : [];
          const units = Object.entries(state.units).map(([unitId, unit]) => ({
            unitId, name: unit.name, location: unit.location, personnel: unit.personnel,
            equipment: unit.equipment, losses: unit.losses,
            morale: (unit as { morale?: string }).morale ?? state.r1?.units?.[unitId]?.morale ?? 'high',
          }));
          const airbases = Object.entries(state.airbases).map(([airbaseId, base]) => ({
            airbaseId, name: base.name, location: base.location, status: base.status, repairHoursRemaining: base.repairHoursRemaining,
          }));
          const reports = (state.intelligence?.reports ?? []).map(({ side, reportId, status, version }) => ({ side, reportId, status, version }));
          sendJson(res, 200, { ok: true, result: { ...summary, units, airbases, reports, deployments } });
          return true;
        }
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname.startsWith("/api/runtime/timeline/replays/")) {
        const replayId = decodeURIComponent(url.pathname.slice("/api/runtime/timeline/replays/".length));
        if (!replayId || replayId.includes("/")) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "重推任务编号无效");
        }
        const result = service.getTimelineReplay(principal, { replayId });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      if (url.pathname === "/api/runtime/timeline/compare") {
        const fromNodeId = url.searchParams.get("fromNodeId");
        const toNodeId = url.searchParams.get("toNodeId");
        if (!fromNodeId || !toNodeId) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "比较需要 fromNodeId 与 toNodeId");
        }
        const limit = queryNumber(url, "limit");
        const category = url.searchParams.get("category") ?? undefined;
        if (
          category &&
          !["unit", "ledger", "facility", "event", "report", "state"].includes(category)
        ) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "比较类别无效");
        }
        const result = service.compareTimelineNodes(principal, {
          fromNodeId,
          toNodeId,
          ...(url.searchParams.get("campaignId")
            ? { campaignId: url.searchParams.get("campaignId")! }
            : {}),
          ...(category ? { category: category as never } : {}),
          ...(url.searchParams.get("objectType")
            ? { objectType: url.searchParams.get("objectType")! }
            : {}),
          ...(url.searchParams.get("objectId")
            ? { objectId: url.searchParams.get("objectId")! }
            : {}),
          ...(url.searchParams.get("field")
            ? { field: url.searchParams.get("field")! }
            : {}),
          ...(url.searchParams.get("cursor")
            ? { cursor: url.searchParams.get("cursor")! }
            : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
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
        const expectedDigest = url.searchParams.get("expectedDigest");
        const result = service.exportReport(principal, {
          seat,
          ...(openingHour !== undefined ? { openingHour } : {}),
          ...(expectedDigest !== null ? { expectedDigest } : {}),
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
    if (method === "POST" && url.pathname.startsWith("/api/runtime/timeline/")) {
      const rawBody = await readBody(req);
      if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "时间线请求体须为对象");
      }
      const input = rawBody as Record<string, unknown>;
      const path = url.pathname;
      const resumeMatch = /^\/api\/runtime\/timeline\/replays\/([^/]+)\/resume$/.exec(path);
      const cancelMatch = /^\/api\/runtime\/timeline\/replays\/([^/]+)\/cancel$/.exec(path);
      let result: unknown;
      if (path === '/api/runtime/timeline/public-round') {
        if (typeof input.nodeId !== 'string' || (input.approval !== undefined && typeof input.approval !== 'string')) {
          throw new RuntimeError('INVALID_RUNTIME_INPUT', '请核对公开简讯的节点与批准摘要');
        }
        result = service.publicR2Bulletin(principal, { nodeId: input.nodeId, approval: input.approval });
      } else if (path === "/api/runtime/timeline/upgrade") {
        result = service.upgradeTimeline(principal, input as never);
      } else if (path === "/api/runtime/timeline/fork") {
        result = service.forkTimelineBranch(principal, input as never);
      } else if (path === "/api/runtime/timeline/corrections/preview") {
        result = service.previewTimelineCorrection(principal, input as never);
      } else if (path === "/api/runtime/timeline/corrections/apply") {
        result = service.applyTimelineCorrection(principal, input as never);
      } else if (path === "/api/runtime/timeline/replays/retention-preview") {
        result = service.previewTimelineR2Retention(principal, input as never);
      } else if (path === "/api/runtime/timeline/replays/start") {
        result = service.startTimelineReplay(principal, input as never);
      } else if (resumeMatch) {
        const replayId = decodeURIComponent(resumeMatch[1]!);
        result = service.resumeTimelineReplay(principal, { ...input, replayId } as never);
      } else if (cancelMatch) {
        const replayId = decodeURIComponent(cancelMatch[1]!);
        result = service.cancelTimelineReplay(principal, { ...input, replayId } as never);
      } else if (path === "/api/runtime/timeline/activate") {
        result = service.activateTimelineBranch(principal, input as never);
      } else {
        throw new RuntimeError("UNKNOWN_PATH", "未知时间线路径");
      }
      sendJson(res, 200, { ok: true, result });
      return true;
    }
    if (method === "POST" && url.pathname === "/api/runtime/call") {
      const body = (await readBody(req)) as { method?: unknown; input?: unknown };
      if (!body || typeof body.method !== "string" || !body.method.trim()) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少调用的方法名");
      }
      if (!explicit && !['get_work_context','gm_seat_inbox','gm_seat_send','gm_seat_resolve','gm_seat_ack','response_record','response_deliver','campaign_control','campaign_step','chat_channels', 'chat_history', 'activity_status', 'review_get', 'round_status',
        'review_act', 'participant_assign', 'combat_rules_get', 'combat_rules_preview', 'r2_adjudication_trial'].includes(body.method)) {
        throw new RuntimeError('PERMISSION_DENIED', '该操作不属于本机工作台');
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
