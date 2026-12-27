import { toolScope } from "./auth.js";
import { seatSummary } from "./context-helpers.js";
import { isSeatId } from "../model/types.js";
import { minimalCommandIntentReceipt } from "./command-intent-request.js";
import type { CommandIntentResult } from "./command-intent-model.js";
import { preflight, prepareWorksheet } from "./gm-worksheet.js";
import { RuntimeError } from "./errors.js";
import { checkReceiptLine, receiptAccess, resolveAuth } from "./core.js";
import type { Principal } from "./types.js";
import { buildRoundStatus, buildWorkContext } from "./context.js";
import { reviewAct, reviewGet, type ReviewInput } from "./review.js";
import type { RoundWorkFile } from "./work-types.js";
import type { OperationReceipt } from "./types.js";
import type { SeatId as ModelSeatId } from "../model/types.js";
import { DecisionRuntimeHostingService } from './service-hosting.js';
import { objective } from './hosting.js';
import { loadOfficialState } from './core.js';
import {
  type DecisionRuntimeOptions,
  type BootstrapHostInput,
  type OpenRoundInput,
  DecisionRuntimeServiceBase,
} from "./service-base.js";

export type { DecisionRuntimeOptions, BootstrapHostInput, OpenRoundInput } from "./service-base.js";

function validateReviewHour(hour: number | undefined) {
  if (hour !== undefined && (!Number.isSafeInteger(hour) || hour < 0)) {
    throw new RuntimeError('INVALID_RUNTIME_INPUT', '审核回合须为非负整数');
  }
}

export class DecisionRuntimeService extends DecisionRuntimeHostingService {
  reviewGet(principal: Principal, input: { openingHour?: number } = {}) {
    validateReviewHour(input.openingHour);
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = resolveAuth(this.deps, campaign, principal);
    const round = this.store.readRound(this.roundFor({openingHour:input.openingHour}));
    if (!round || round.campaignId !== campaign.campaignId) {
      throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    }
    return reviewGet({ campaign, auth, deps: this.deps }, round);
  }

  reviewAct(principal: Principal, input: ReviewInput) {
    validateReviewHour(input.openingHour);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      throw new RuntimeError('INVALID_RUNTIME_INPUT', '请提供审核页显示的回合版本 expectedVersion');
    }
    return this.roundOp(principal, this.roundFor(input), "review_act", input, ctx =>
      reviewAct(ctx, input, ctx.round),
    );
  }

  private gmRound(principal: Principal, openingHour?: number) {
    const { campaign, auth, officialHour } = this.seatContext(principal);
    auth.require("action.return");
    const round = this.store.readRound(openingHour ?? officialHour);
    if (!round) throw new RuntimeError("ROUND_NOT_OPEN", "回合尚未开启");
    return { ctx: { campaign, auth, deps: this.deps }, round };
  }

  preflightOrders(principal: Principal, input: { openingHour?: number } = {}) {
    const { ctx, round } = this.gmRound(principal, input.openingHour);
    return preflight(ctx, round);
  }

  prepareAdjudication(principal: Principal, input: { openingHour?: number } = {}) {
    const { ctx, round } = this.gmRound(principal, input.openingHour);
    return prepareWorksheet(ctx, round);
  }

  getWorkContext(principal: Principal, input: { openingHour?: number } = {}): import('./work-types.js').WorkContext & ReturnType<typeof objective> {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    auth.require("context.read");
    const officialHour = this.officialHour();
    const round = this.resolveVisibleRound(input.openingHour ?? officialHour, officialHour);
    const context = buildWorkContext(campaign, auth, officialHour, round);
    const outcome=objective(loadOfficialState(this.store.saveDir));
    if(outcome.ended) context.todos=[];
    const scope = toolScope(principal);
    if (scope) {
      const seats = [...scope].filter(seat => auth.canReadSeat(seat));
      if (!seats.length) throw new RuntimeError("PERMISSION_DENIED", "当前任务没有可读取的席位");
      return {
        campaignId: context.campaignId,
        ...outcome,officialHour,
        round: round ? { openingHour: round.openingHour, targetHour: round.targetHour, phase: round.phase } : null,
        counts: { visibleSeats: seats.length },
        todos: context.todos.filter(todo => todo.seat && seats.includes(todo.seat)),
        viewer: { ...context.viewer, seats },
        seats: seats.map(seat => seatSummary(round, seat)),
      };
    }
    const extraSeats = new Set<ModelSeatId>();
    for (const delegation of auth.delegations) {
      if (delegation.permissions.includes("context.read")) {
        for (const seat of delegation.seats) extraSeats.add(seat);
      }
    }
    context.viewer.seats = [...new Set([...context.viewer.seats, ...extraSeats])].sort();
    this.deps.logger?.info("runtime.get_work_context", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: officialHour,
      counts: {
        seats: context.seats.length,
        todos: context.todos.length,
        phaseSet: context.round ? 1 : 0,
      },
    });
    return {...context,...outcome};
  }

  getRoundStatus(principal: Principal, input: { openingHour?: number } = {}) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    auth.require("context.read");
    const officialHour = this.officialHour();
    const round = this.resolveVisibleRound(input.openingHour ?? officialHour, officialHour);
    const status = buildRoundStatus(campaign, auth, officialHour, round);
    this.deps.logger?.info("runtime.round_status", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: officialHour,
      counts: { blockers: status.blockers.length, todos: status.todos.length },
    });
    const outcome=objective(loadOfficialState(this.store.saveDir));
    return {...status,...outcome,...(outcome.ended ? {todos:[],blockers:[]}:{})};
  }

  private resolveVisibleRound(openingHour: number, officialHour: number): RoundWorkFile | null {
    const exact = this.store.readRound(openingHour);
    if (exact) return exact;
    if (openingHour !== officialHour) return null;
    const hours = this.store.listRoundHours().reverse();
    for (const hour of hours) {
      const round = this.store.readRound(hour);
      if (round && round.phase === "published" && round.targetHour === officialHour) {
        return round;
      }
    }
    return null;
  }

  getOperationReceipt(
    principal: Principal,
    input: { operationId: string; openingHour?: number },
  ) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = resolveAuth(this.deps, campaign, principal);
    const findIn = (receipts: Record<string, OperationReceipt>): OperationReceipt | undefined =>
      receipts[input.operationId];
    let receipt = findIn(campaign.receipts);
    if (!receipt) {
      const hours =
        input.openingHour !== undefined ? [input.openingHour] : this.store.listRoundHours().reverse();
      for (const hour of hours) {
        const round = this.store.readRound(hour);
        if (!round) continue;
        receipt = findIn(round.receipts);
        if (receipt) break;
      }
    }
    if (receipt?.method !== 'review_act') this.ordinaryAuth(campaign, principal);
    if (!receipt) throw new RuntimeError("UNKNOWN_RECEIPT", "操作收据不存在");
    checkReceiptLine(this.deps,receipt);
    if (!auth.host && receipt.accessScope && receiptAccess(auth)!==receipt.accessScope) throw new RuntimeError('PERMISSION_DENIED','原收据对应任职已变化');
    if (receipt.actorParticipantId !== auth.participant.id && (!auth.host || receipt.method === "review_act")) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该操作收据");
    }
    if (!auth.host && (receipt.method.startsWith("command_intent_") || receipt.method.startsWith("action_"))) {
      const result = receipt.result as { intentId?: string; seat?: string };
      const seat = result.seat ?? (result.intentId && receipt.openingHour !== undefined
        ? this.store.readRound(receipt.openingHour)?.commandInterpretations?.[result.intentId]?.seat
        : undefined);
      if (!seat || !isSeatId(seat) || !auth.canReadSeat(seat)) {
        if (seat && isSeatId(seat) && auth.has("action.record", { seat }) &&
            (receipt.method === "command_intent_submit" || receipt.method === "command_intent_update")) {
          return structuredClone({ ...receipt, result: minimalCommandIntentReceipt(result as CommandIntentResult) });
        }
        throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该席位操作收据");
      }
    }
    return structuredClone(receipt);
  }
}

export function openDecisionRuntime(options: DecisionRuntimeOptions): DecisionRuntimeService {
  return new DecisionRuntimeService(options);
}

export function ensureDecisionRuntimeHost(
  options: DecisionRuntimeOptions & { hostId?: string; hostName?: string; hostToken: string },
): DecisionRuntimeService {
  const service = new DecisionRuntimeService(options);
  if (!service.store.exists()) {
    service.bootstrapHost({
      ...(options.hostId ? { id: options.hostId } : {}),
      ...(options.hostName ? { displayName: options.hostName } : {}),
      credential: options.hostToken,
    });
  } else {
    const detail = service.authenticateDetail(options.hostToken);
    if (!detail.auth.host) {
      throw new RuntimeError("PERMISSION_DENIED", "启动凭据不是在任主推");
    }
  }
  return service;
}
