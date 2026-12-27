import type { CommandToolBudget } from "./agent-tool-executor.js";
import { performance } from "node:perf_hooks";
import { fencedWrite } from './agent-job-fence.js';
import type { Logger } from "../logging/logger.js";
import { activeSeats, isSeatId, type SeatId } from "../model/types.js";
import type { CampaignState } from "../model/campaign.js";
import { loadPublishedCampaign, readCurrentPointer } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { buildAuthContext, toolScope, type AuthContext } from "./auth.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import type { WorkStore } from "./store.js";
import type {
  CampaignWorkFile,
  OperationReceipt,
  Principal,
  RuntimePermission,
} from "./types.js";
import type { RoundWorkFile } from "./work-types.js";

export interface ServiceDeps {
  saveDir: string;
  store: WorkStore;
  logger?: Logger;
  now: () => string;
  translationModel?: import("./command-translation.js").CommandTranslationModel;
  assessmentModel?: import("./command-assessment.js").CommandAssessmentModel;
  commandToolBudget?: Partial<CommandToolBudget>;
  timelineFaultInjector?: import("../timeline/types.js").TimelineFaultInjector;
  commitFaultInjector?: (stage: import("../storage/commit.js").CommitFaultStage) => void;
}

export function loadOfficialState(saveDir: string): CampaignState {
  return loadPublishedCampaign(saveDir, { log: false }).state;
}

export function inputDigest(method: string, input: unknown): string {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const { operationId: _operationId, ...rest } = raw;
  return digestOf({ method, input: rest });
}

export function lineStamp(saveDir:string) {
  const p=readCurrentPointer(saveDir),dir=statSync(saveDir);
  return digestOf([realpathSync(saveDir),dir.dev,dir.ino,dir.birthtimeMs,p.formalBranchId,p.activeWorkspace,p.lastActivation?.operationId]);
}
export function checkReceiptLine(deps:ServiceDeps,receipt:OperationReceipt){
  if(receipt.instanceLine && receipt.instanceLine!==lineStamp(deps.saveDir))
    throw new RuntimeError('VERSION_CONFLICT','原操作属于其他实例或正式线，请重新核对');
}
export function receiptAccess(auth:AuthContext) {
  return digestOf([auth.participant.id,auth.appointments.map(a=>a.appointmentId),auth.delegations.map(d=>d.delegationId)]);
}

export function replayReceipt<T>(
  deps:ServiceDeps,
  receipts: Record<string, OperationReceipt>,
  operationId: string,
  method: string,
  actorParticipantId: string,
  requestDigest: string,
): T | undefined {
  const existing = receipts[operationId];
  if (!existing) return undefined;
  checkReceiptLine(deps,existing);
  if (
    existing.method !== method ||
    existing.actorParticipantId !== actorParticipantId ||
    existing.requestDigest !== requestDigest
  ) {
    throw new RuntimeError("OPERATION_CONFLICT", "操作编号已用于不同的请求", {
      operationId,
      method: existing.method,
    });
  }
  return structuredClone(existing.result) as T;
}

export function makeReceipt<T>(
  deps: ServiceDeps,
  method: string,
  operationId: string,
  actorParticipantId: string,
  campaignId: string,
  requestDigest: string,
  result: T,
  openingHour?: number,
): OperationReceipt<T> {
  return {
    operationId,
    method,
    actorParticipantId,
    campaignId,
    ...(openingHour !== undefined ? { openingHour } : {}),
    ...(method.startsWith('gm_seat_') || deps.store.readCampaign()?.externalCommand ? {instanceLine:lineStamp(deps.saveDir)} : {}),
    requestDigest,
    createdAt: deps.now(),
    result,
  };
}

function safeCounts(result: unknown): Record<string, number | boolean | string> | undefined {
  if (!result || typeof result !== "object") return undefined;
  const counts = (result as { counts?: unknown }).counts;
  if (!counts || typeof counts !== "object") return undefined;
  const output: Record<string, number | boolean | string> = {};
  for (const [key, value] of Object.entries(counts as Record<string, unknown>)) {
    if (typeof value === "number" || typeof value === "boolean") output[key] = value;
  }
  return Object.keys(output).length > 0 ? output : undefined;
}

export function requireOperationId(input: object): string {
  const value = (input as { operationId?: unknown }).operationId;
  if (typeof value !== "string" || !value.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "写请求必须携带操作编号");
  }
  return value.trim();
}

// The command roster is fixed for the life of this save. Do not reload the full
// formation tree on every authentication or seat-letter poll.
const rosterByService = new WeakMap<ServiceDeps, readonly SeatId[]>();

export function resolveAuth(
  deps: ServiceDeps,
  campaign: CampaignWorkFile,
  principal: Principal,
): AuthContext {
  let roster = rosterByService.get(deps);
  if (!roster) {
    roster = activeSeats(loadOfficialState(deps.saveDir).formations);
    rosterByService.set(deps, roster);
  }
  return buildAuthContext(campaign, principal.participantId, roster, toolScope(principal));
}

export function ordinaryAuth(deps: ServiceDeps, campaign: CampaignWorkFile, principal: Principal) {
  const auth = resolveAuth(deps, campaign, principal);
  if (!auth.host && auth.gm) {
    const current = deps.store.readRound(readCurrentPointer(deps.saveDir).hour);
    if (current?.review?.reviewerId === principal.participantId && current.phase !== 'published') {
      throw new RuntimeError('PERMISSION_DENIED','本轮独审员请通过 review_get 读取获准的审核材料');
    }
  }
  return auth;
}

export function authenticateToken(
  deps: ServiceDeps,
  token: string,
): { principal: Principal; auth: AuthContext; campaign: CampaignWorkFile } {
  if (!token || !token.trim()) {
    throw new RuntimeError("AUTH_REQUIRED", "缺少连接身份凭据");
  }
  const campaign = deps.store.readCampaign();
  if (!campaign) {
    throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  }
  const hash = digestOf({ token });
  const participant = Object.values(campaign.participants).find(
    (item) => item.credentialHash === hash,
  );
  if (!participant) {
    throw new RuntimeError("INVALID_CREDENTIAL", "连接身份凭据无效");
  }
  const principal = { participantId: participant.id };
  return { principal, auth: resolveAuth(deps, campaign, principal), campaign };
}

export interface RunContext {
  deps: ServiceDeps;
  auth: AuthContext;
  campaign: CampaignWorkFile;
}

export function executeCampaignOp<T>(
  deps: ServiceDeps,
  principal: Principal,
  method: string,
  input: object,
  handler: (ctx: RunContext) => T,
  options: { skipEntityVersion?: boolean } = {},
): T {
  const started = performance.now();
  const operationId = requireOperationId(input);
  const requestDigest = inputDigest(method, input);
  const campaign = deps.store.readCampaign();
  if (!campaign) {
    throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  }
  let auth: AuthContext;
  try {
    auth = resolveAuth(deps, campaign, principal);
  } catch (error) {
    const runtime = toRuntimeError(error);
    deps.logger?.warn(`runtime.${method}`, {
      operation: "runtime",
      result: "rejected",
      campaignId: campaign.campaignId,
      errorCode: runtime.code,
      counts: { officialStateChanged: false },
    });
    throw runtime;
  }
  try {
    const replayed = replayReceipt<T>(
      deps,campaign.receipts,
      operationId,
      method,
      auth.participant.id,
      requestDigest,
    );
    if (replayed !== undefined) {
      deps.logger?.info(`runtime.${method}`, {
        operation: "runtime",
        result: "duplicate",
        campaignId: campaign.campaignId,
        durationMs: performance.now() - started,
        counts: { replayed: 1, officialStateChanged: false },
      });
      return replayed;
    }
    const expectedVersion = (input as { expectedVersion?: unknown }).expectedVersion;
    if (
      !options.skipEntityVersion &&
      expectedVersion !== undefined &&
      expectedVersion !== campaign.version
    ) {
      throw new RuntimeError("VERSION_CONFLICT", "工作存档版本已改变", {
        expectedVersion,
        currentVersion: campaign.version,
      });
    }
    const result = handler({ deps, auth, campaign });
    const updated: CampaignWorkFile = {
      ...campaign,
      version: campaign.version + 1,
      updatedAt: deps.now(),
    };
    updated.receipts = {
      ...campaign.receipts,
      [operationId]: makeReceipt(
        deps,
        method,
        operationId,
        auth.participant.id,
        campaign.campaignId,
        requestDigest,
        result,
      ),
    };
    deps.store.writeCampaign(updated);
    const counts = safeCounts(result);
    deps.logger?.info(`runtime.${method}`, {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      durationMs: performance.now() - started,
      ...(counts ? { counts } : {}),
    });
    return result;
  } catch (error) {
    const runtime = toRuntimeError(error);
    deps.logger?.warn(`runtime.${method}`, {
      operation: "runtime",
      result: "rejected",
      campaignId: campaign.campaignId,
      durationMs: performance.now() - started,
      errorCode: runtime.code,
      counts: { officialStateChanged: false },
    });
    throw runtime;
  }
}

import { openSync, closeSync, unlinkSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export function executeRoundOp<T>(
  deps: ServiceDeps,
  principal: Principal,
  openingHour: number,
  method: string,
  input: object,
  handler: (ctx: RunContext & { round: RoundWorkFile }) => T,
): T {
  // Both the viewer and MCP can mutate this round in separate processes.
  const lock = deps.store.roundPath(openingHour)+'.lock';
  mkdirSync(dirname(lock),{recursive:true});
  let fd: number;
  try { fd=openSync(lock,'wx'); }
  catch(error) {
    if ((error as NodeJS.ErrnoException).code==='EEXIST')
      throw new RuntimeError('VERSION_CONFLICT','本轮正在写入，请刷新后重试');
    throw error;
  }
  try { return runLockedRoundOp(deps,principal,openingHour,method,input,handler); }
  finally { closeSync(fd); unlinkSync(lock); }
}

function runLockedRoundOp<T>(
  deps: ServiceDeps,
  principal: Principal,
  openingHour: number,
  method: string,
  input: object,
  handler: (ctx: RunContext & { round: RoundWorkFile }) => T,
): T {
  const started = performance.now();
  const operationId = requireOperationId(input);
  const requestDigest = inputDigest(method, input);
  const campaign = deps.store.readCampaign();
  if (!campaign) {
    throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  }
  let auth: AuthContext;
  try {
    auth = resolveAuth(deps, campaign, principal);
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
  let officialStateChanged = false;
  try {
    const round = deps.store.readRound(openingHour);
    if (!round || round.campaignId !== campaign.campaignId) {
      throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    }
    const accessScope=round.receipts[operationId]?.accessScope;
    if(accessScope && accessScope!==receiptAccess(auth)) throw new RuntimeError('PERMISSION_DENIED','原收据对应的任职或委托已变化');
    const replayed = replayReceipt<T>(
      deps,round.receipts,
      operationId,
      method,
      auth.participant.id,
      requestDigest,
    );
    if (replayed !== undefined) {
      deps.logger?.info(`runtime.${method}`, {
        operation: "runtime",
        result: "duplicate",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        durationMs: performance.now() - started,
        counts: { replayed: 1, officialStateChanged: false },
      });
      return replayed;
    }
    if(round.supplements?.some(e=>e.status==='pending') && ['trial_run','trial_sign','round_publish'].includes(method)) {
      throw new RuntimeError('INVALID_ROUND_STATE','冻结后追加决定尚待主推裁定');
    }
    if(campaign.externalCommand && /^(action_(record|confirm|withdraw|return)|command_intent_(submit|update|confirm|adopt|return)|command_assessment_submit|recon_freeze|round_freeze)$/.test(method)) {
      const pointer=readCurrentPointer(deps.saveDir);
      if(pointer.hour!==round.openingHour || round.phase==='published') throw new RuntimeError('INVALID_ROUND_STATE','仅当前正式收单阶段可写入');
    }
    const result = handler({ deps, auth, campaign, round });
    officialStateChanged = method === "round_publish" && round.published?.clockAdvanced === true;
    const updatedRound: RoundWorkFile = {
      ...round,
      version: round.version + 1,
      updatedAt: deps.now(),
    };
    updatedRound.receipts = {
      ...round.receipts,
      [operationId]: makeReceipt(
        deps,
        method,
        operationId,
        auth.participant.id,
        campaign.campaignId,
        requestDigest,
        result,
        round.openingHour,
      ),
    };
    if((campaign.externalCommand && !auth.host) || method.startsWith('gm_seat_') || method==='command_assessment_submit' ||
      (method==='inquiry_record' && (input as {target?:string}).target==='gm')) updatedRound.receipts[operationId]!.accessScope=receiptAccess(auth);
    fencedWrite(operationId,requestDigest,false,()=>deps.store.writeRound(updatedRound));
    const counts = safeCounts(result);
    deps.logger?.info(`runtime.${method}`, {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: round.openingHour,
      durationMs: performance.now() - started,
      ...(counts ? { counts } : {}),
    });
    return result;
  } catch (error) {
    const runtime = officialStateChanged
      ? new RuntimeError("WORK_STORAGE_ERROR", "正式回合已提交，工作收据保存失败，请使用原操作编号重试", { officialStateChanged })
      : toRuntimeError(error);
    deps.logger?.warn(`runtime.${method}`, {
      operation: "runtime",
      result: officialStateChanged ? "failed" : "rejected",
      campaignId: campaign.campaignId,
      gameHour: openingHour,
      durationMs: performance.now() - started,
      errorCode: runtime.code,
      counts: { officialStateChanged },
    });
    throw runtime;
  }
}

export function isOwnerOrHost(auth: AuthContext, seat: string | undefined): boolean {
  if (auth.host) return true;
  if (!seat) return false;
  return auth.dmSeats.has(seat as never);
}

export function requireSeatId(seat: unknown, roster?: readonly SeatId[]): SeatId {
  if (typeof seat !== "string" || !isSeatId(seat) || (roster && !roster.includes(seat))) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  }
  return seat;
}
