import { checkExternalStage } from './external-review.js';
import type { Principal } from "./types.js";
import { RuntimeError } from "./errors.js";
import {
  requireOperationId,
  inputDigest,
  replayReceipt,
  makeReceipt,
} from "./core.js";
import { loadPublishedCampaign } from "../storage/campaign-store.js";
import { performance } from "node:perf_hooks";
import {
  recordIntakeAction,
  confirmIntakeAction,
  returnIntakeAction,
  withdrawIntakeAction,
  type ActionRecordInput,
  type ActionConfirmInput,
  type ActionReturnInput,
  type ActionWithdrawInput,
} from "./intake.js";
import {
  freezeReconRound,
  publishReconRound,
  freezeOrdersRound,
  type FreezeReconInput,
  type PublishReconInput,
  type FreezeOrdersInput,
} from "./workflow.js";
import type { RoundWorkFile } from "./work-types.js";
import type { SeatId as ModelSeatId } from "../model/types.js";
import {
  DecisionRuntimeServiceBase,
  type OpenRoundInput,
} from "./service-base.js";

export class DecisionRuntimeRoundsService extends DecisionRuntimeServiceBase {
  openRound(principal: Principal, input: OpenRoundInput) {
    const started = performance.now();
    const operationId = requireOperationId(input);
    const requestDigest = inputDigest("round_open", input);
    const campaign = this.store.readCampaign();
    if (!campaign) {
      throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    }
    const auth = this.ordinaryAuth(campaign, principal);
    auth.require("round.control");
    const state = loadPublishedCampaign(this.deps.saveDir, { log: false }).state;
    if (campaign.campaignId !== state.campaignId) {
      throw new RuntimeError("CAMPAIGN_MISMATCH", "工作存档与正式战局不一致");
    }
    type OpenOutcome = {
      campaignId: string;
      openingHour: number;
      targetHour: number;
      phase: RoundWorkFile["phase"];
      version: number;
      counts: { seats: number };
    };
    for (const hour of this.store.listRoundHours().reverse()) {
      const candidate = this.store.readRound(hour);
      if (!candidate) continue;
      const replayed = replayReceipt<OpenOutcome>(
        this.deps,candidate.receipts,
        operationId,
        "round_open",
        auth.participant.id,
        requestDigest,
      );
      if (replayed !== undefined) {
        this.deps.logger?.info("runtime.round_open", {
          operation: "runtime",
          result: "duplicate",
          campaignId: campaign.campaignId,
          gameHour: candidate.openingHour,
          durationMs: performance.now() - started,
          counts: { replayed: 1, officialStateChanged: false },
        });
        return replayed;
      }
    }
    if(state.victory) throw new RuntimeError('INVALID_ROUND_STATE','战役已终局，请查正式历史与战报');
    const openingHour = input.openingHour ?? state.hour;
    if (openingHour !== state.hour) {
      throw new RuntimeError("STALE_OPENING", "开启回合的时钟与正式期初不一致", {
        openingHour,
        officialHour: state.hour,
      });
    }
    const existing = this.store.readRound(openingHour);
    if (existing) {
      const replayed = replayReceipt<OpenOutcome>(
        this.deps,existing.receipts,
        operationId,
        "round_open",
        auth.participant.id,
        requestDigest,
      );
      if (replayed !== undefined) {
        this.deps.logger?.info("runtime.round_open", {
          operation: "runtime",
          result: "duplicate",
          campaignId: campaign.campaignId,
          gameHour: openingHour,
          durationMs: performance.now() - started,
          counts: { replayed: 1, officialStateChanged: false },
        });
        return replayed;
      }
      throw new RuntimeError("ROUND_ALREADY_OPEN", "该回合工作记录已开启", {
        openingHour,
        phase: existing.phase,
      });
    }
    const deadlineHour = input.reconDeadlineHour ?? openingHour + 1;
    if (
      !Number.isFinite(deadlineHour) ||
      deadlineHour < openingHour ||
      deadlineHour > openingHour + 4
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "侦察截止时刻必须在本轮四小时内");
    }
    const now = this.deps.now();
    const round: RoundWorkFile = {
      schemaVersion: 1,
      campaignId: campaign.campaignId,
      openingHour,
      targetHour: openingHour + 4,
      phase: "recon_intake",
      version: 1,
      createdAt: now,
      updatedAt: now,
      reconConfig: {
        ...(input.reconRules ? { rules: structuredClone(input.reconRules) } : {}),
        deadlineHour,
        ...(input.availableSorties ? { availableSorties: input.availableSorties } : {}),
      },
      intake: {},
      commandInterpretations: {},
      commandAssessments: {},
      inquiries: [],
      responses: [],
      escalations: [],
      disclosures: [],
      tasks: [],
      drafts: [],
      trials: [],
      reportDeliveries: [],
      deliberations: [],
      deliberationControl: {},
      letters: [],
      nextSequence: 0,
      receipts: {},
    };
    const result: OpenOutcome = {
      campaignId: campaign.campaignId,
      openingHour,
      targetHour: openingHour + 4,
      phase: round.phase,
      version: round.version,
      counts: { seats: auth.roster.length },
    };
    round.receipts[operationId] = makeReceipt(
      this.deps,
      "round_open",
      operationId,
      auth.participant.id,
      campaign.campaignId,
      requestDigest,
      result,
      openingHour,
    );
    this.store.writeRound(round);
    this.deps.logger?.info("runtime.round_open", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: openingHour,
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }

  actionRecord(principal: Principal, input: ActionRecordInput) {
    return this.roundOp(principal, this.roundFor(input), "action_record", input, (ctx) =>
      recordIntakeAction(ctx, input, ctx.round),
    );
  }

  actionConfirm(principal: Principal, input: ActionConfirmInput) {
    return this.roundOp(principal, this.roundFor(input), 'action_confirm', input, ctx => {
      if(ctx.campaign.externalCommand) throw new RuntimeError('PERMISSION_DENIED','请用 command_intent_confirm 确认审核后的版本与摘要');
      return confirmIntakeAction(ctx,input,ctx.round);
    });
  }

  actionReturn(principal: Principal, input: ActionReturnInput) {
    return this.roundOp(principal, this.roundFor(input), "action_return", input, (ctx) =>
      returnIntakeAction(ctx, input, ctx.round),
    );
  }

  actionWithdraw(principal: Principal, input: ActionWithdrawInput) {
    return this.roundOp(principal, this.roundFor(input), "action_withdraw", input, (ctx) =>
      withdrawIntakeAction(ctx, input, ctx.round),
    );
  }

  actionGet(
    principal: Principal,
    input: { intakeId: string; openingHour?: number },
  ) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    const round = this.store.readRound(this.roundFor(input));
    if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    const record = round.intake[input.intakeId];
    if (!record) throw new RuntimeError("UNKNOWN_INTAKE", "行动记录不存在");
    if (!auth.has("context.read", { seat: record.seat })) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该行动记录");
    }
    const current = record.versions.find((item) => item.version === record.currentVersion);
    return {
      ...structuredClone(record),
      currentCandidate: current ? structuredClone(current.candidate) : undefined,
      counts: { versions: record.versions.length },
    };
  }

  protected jointReview(principal:Principal,round:RoundWorkFile,stage:'recon'|'orders'):string {
    throw new RuntimeError('INVALID_ROUND_STATE','请连接具备联合预演的共享服务');
  }

  private checkFreeze(ctx:import('./core.js').RunContext & {round:RoundWorkFile}, principal:Principal, stage:'recon'|'orders') {
    if(!ctx.campaign.externalCommand) return;
    if(!ctx.auth.host) throw new RuntimeError('PERMISSION_DENIED','需要主推权限');
    checkExternalStage(ctx,ctx.round,stage);
    (ctx.round.jointReviews??={})[stage]=this.jointReview(principal,ctx.round,stage);
  }

  freezeRecon(principal: Principal, input: FreezeReconInput) {
    return this.roundOp(principal, this.roundFor(input), 'recon_freeze', input, ctx=>{
      this.checkFreeze(ctx,principal,'recon');
      return freezeReconRound(ctx,input,ctx.round);
    });
  }

  publishRecon(principal: Principal, input: PublishReconInput) {
    return this.roundOp(principal, this.roundFor(input), "recon_publish", input, (ctx) =>
      publishReconRound(ctx, input, ctx.round),
    );
  }

  freezeOrders(principal: Principal, input: FreezeOrdersInput) {
    return this.roundOp(principal, this.roundFor(input), 'round_freeze', input, ctx=>{
      this.checkFreeze(ctx,principal,'orders');
      return freezeOrdersRound(ctx,input,ctx.round);
    });
  }


}
