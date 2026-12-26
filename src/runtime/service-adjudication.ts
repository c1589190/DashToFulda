import { configureDice,diceChoice,diceProjection } from './dice-session.js';
import { performance } from "node:perf_hooks";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { readCurrentPointer } from "../storage/campaign-store.js";
import type { Principal } from "./types.js";
import type { SeatId as ModelSeatId } from "../model/types.js";
import {
  queryIntelligenceForSeat,
  recordInquiry,
  escalateInquiry,
  recordResponseDraft,
  deliverResponse,
  type InquiryRecordInput,
  type InquiryEscalateInput,
  type ResponseRecordInput,
  type ResponseDeliverInput,
} from "./communications.js";
import {
  assignAdjudicationTask,
  saveAdjudicationDraft,
  runRoundTrial,
  signRoundTrial,
  updateAdjudicationTask,
  type TaskAssignInput,
  type DraftSaveInput,
  type TrialRunInput,
  type TrialSignInput,
  type TaskUpdateInput,
} from "./adjudication.js";
import {
  publishRound,
  deliverReport,
  seatReport,
  type PublishRoundInput,
  type ReportDeliverInput,
} from "./publication.js";
import { runR2Review, type R2ReviewInput } from "./r2-review.js";
import { diffTrialResults, trialSummary, buildReviewSummary } from "./trial-diff.js";
import type { RoundWorkFile } from "./work-types.js";
import { DecisionRuntimeCommandPreviewGroupService } from "./service-command-preview-group.js";

export class DecisionRuntimeAdjudicationService extends DecisionRuntimeCommandPreviewGroupService {
  queryIntelligence(principal: Principal, input: { seat: ModelSeatId; atHour: number }) {
    const started = performance.now();
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    try {
      const auth = this.ordinaryAuth(campaign, principal);
      const result = queryIntelligenceForSeat({ auth, deps: this.deps }, input);
      this.deps.logger?.info("runtime.intelligence_query", {
        operation: "runtime",
        result: "ok",
        campaignId: campaign.campaignId,
        gameHour: input.atHour,
        durationMs: performance.now() - started,
        counts: {
          units: result.units.length,
          reports: result.reports.length,
          deliveries: result.deliveries.length,
        },
      });
      return result;
    } catch (error) {
      const runtime = toRuntimeError(error);
      this.deps.logger?.warn("runtime.intelligence_query", {
        operation: "runtime",
        result: "rejected",
        campaignId: campaign.campaignId,
        gameHour: input.atHour,
        durationMs: performance.now() - started,
        errorCode: runtime.code,
        counts: { officialStateChanged: false },
      });
      throw runtime;
    }
  }

  recordInquiry(principal: Principal, input: InquiryRecordInput) {
    return this.roundOp(principal, this.roundFor(input), "inquiry_record", input, (ctx) =>
      recordInquiry(ctx, input, ctx.round),
    );
  }

  escalateInquiry(principal: Principal, input: InquiryEscalateInput) {
    return this.roundOp(principal, this.roundFor(input), "inquiry_escalate", input, (ctx) =>
      escalateInquiry(ctx, input, ctx.round),
    );
  }

  recordResponse(principal: Principal, input: ResponseRecordInput) {
    return this.roundOp(principal, this.roundFor(input), "response_record", input, (ctx) =>
      recordResponseDraft(ctx, input, ctx.round),
    );
  }

  deliverResponse(principal: Principal, input: ResponseDeliverInput) {
    return this.roundOp(principal, this.roundFor(input), "response_deliver", input, (ctx) =>
      deliverResponse(ctx, input, ctx.round),
    );
  }

  assignTask(principal: Principal, input: TaskAssignInput) {
    return this.roundOp(principal, this.roundFor(input), "task_assign", input, (ctx) =>
      assignAdjudicationTask(ctx, input, ctx.round),
    );
  }

  updateTask(principal: Principal, input: TaskUpdateInput) {
    return this.roundOp(principal, this.roundFor(input), "task_update", input, (ctx) =>
      updateAdjudicationTask(ctx, input, ctx.round),
    );
  }

  saveAdjudicationDraft(principal: Principal, input: DraftSaveInput) {
    return this.roundOp(
      principal,
      this.roundFor(input),
      "adjudication_save_draft",
      input,
      (ctx) => saveAdjudicationDraft(ctx, input, ctx.round),
    );
  }

  runR2Adjudication(principal: Principal, input: R2ReviewInput) {
    const hour = this.roundFor(input);
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    if (!auth.gm || this.store.readRound(hour)?.review?.judgeId !== auth.participant.id) {
      throw new RuntimeError("PERMISSION_DENIED", "仅本轮在任主裁可提交 R2 重裁");
    }
    return this.roundOp(principal, hour, "r2_adjudication_trial", input, ctx => runR2Review(ctx, input, ctx.round));
  }

  diceStatus(principal:Principal,openingHour:number) {
    const campaign=this.store.readCampaign();
    if(!campaign || !this.ordinaryAuth(campaign,principal).host) throw new RuntimeError('PERMISSION_DENIED','仅主持可查看骰点');
    return diceProjection(this.store.readRound(openingHour));
  }

  setInteractiveDice(principal:Principal,input:{openingHour:number;operationId:string;enabled:boolean}) {
    return this.roundOp(principal,input.openingHour,'dice_configure',input,ctx=>configureDice(ctx,ctx.round,input.enabled));
  }

  submitDice(principal:Principal,input:{openingHour:number;operationId:string;choice:unknown}) {
    return this.roundOp(principal,input.openingHour,'dice_submit',input,ctx=>{
      if(!ctx.auth.host)throw new RuntimeError('PERMISSION_DENIED','仅主持可提交骰点');
      const parsed=diceChoice.safeParse(input.choice);
      if(!parsed.success)throw new RuntimeError('INVALID_RUNTIME_INPUT','请提交 1–100 的整数或选择自动掷骰');
      const session=ctx.round.interactiveDice;
      if(!session?.resume || session.pending?.eventId!==parsed.data.eventId)throw new RuntimeError('VERSION_CONFLICT','该事件已处理或已过期');
      return runRoundTrial(ctx,session.resume,ctx.round,parsed.data);
    });
  }

  runTrial(principal: Principal, input: TrialRunInput) {
    return this.roundOp(principal, this.roundFor(input), "trial_run", input, (ctx) =>
      runRoundTrial(ctx, input, ctx.round),
    );
  }

  trialDiff(
    principal: Principal,
    input: { openingHour?: number; trialId?: string; previousTrialId?: string } = {},
  ) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    auth.require("trial.run");
    const round = this.store.readRound(this.roundFor(input));
    if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    const completed = round.trials.filter(
      (item) => item.status === "completed" && item.resultDigest,
    );
    const current = input.trialId
      ? completed.find((item) => item.trialId === input.trialId)
      : completed[completed.length - 1];
    if (!current) throw new RuntimeError("TRIAL_NOT_COMPLETED", "没有可对比的已完成试算");
    let previous = input.previousTrialId
      ? completed.find((item) => item.trialId === input.previousTrialId)
      : undefined;
    if (input.previousTrialId && !previous) {
      throw new RuntimeError("UNKNOWN_TRIAL", "对比基准试算不存在");
    }
    if (!input.previousTrialId) {
      const index = completed.findIndex((item) => item.trialId === current.trialId);
      previous = index > 0 ? completed[index - 1] : undefined;
    }
    let diff: ReturnType<typeof diffTrialResults> | undefined;
    if (previous) {
      const currentFile = this.store.readTrial(round.openingHour, current.trialId);
      const previousFile = this.store.readTrial(round.openingHour, previous.trialId);
      if (!currentFile || !previousFile) {
        throw new RuntimeError("TRIAL_NOT_COMPLETED", "试算结果文件缺失");
      }
      diff = diffTrialResults(
        { trialId: previous.trialId, result: previousFile.result },
        { trialId: current.trialId, result: currentFile.result },
      );
    }
    const currentFile = this.store.readTrial(round.openingHour, current.trialId);
    if (!currentFile) throw new RuntimeError("TRIAL_NOT_COMPLETED", "试算结果文件缺失");
    let review = buildReviewSummary(round);
    if (!auth.host && auth.roles.has("gm")) {
      const visibleIds = new Set(
        round.tasks
          .filter((task) => task.assignedToParticipantId === auth.participant.id)
          .map((task) => task.taskId),
      );
      review = {
        ...review,
        openTasks: review.openTasks.filter((task) => visibleIds.has(task.taskId)),
        openQuestions: review.openQuestions.filter((item) => visibleIds.has(item.taskId)),
      };
    }
    return {
      currentTrialId: current.trialId,
      ...(previous ? { previousTrialId: previous.trialId } : {}),
      currentSummary: trialSummary(currentFile.result),
      ...(diff ? { diff } : {}),
      review,
      counts: { trials: completed.length },
    };
  }

  signTrial(principal: Principal, input: TrialSignInput) {
    return this.roundOp(principal, this.roundFor(input), "trial_sign", input, (ctx) =>
      signRoundTrial(ctx, input, ctx.round),
    );
  }

  publishRound(principal: Principal, input: PublishRoundInput) {
    let hour = this.roundFor(input);
    if (input.openingHour === undefined && !this.store.readRound(hour)?.receipts[input.operationId]) {
      // 正式指针先于工作收据落盘。中断后按签署摘要定位到原轮，由 commitTrial 核对并去重。
      const last = readCurrentPointer(this.deps.saveDir).lastCommit;
      if (last) {
        const previous = this.store.readRound(last.openingHour);
        if (previous?.phase === "signed" && previous.signed?.digest === last.digest) {
          hour = last.openingHour;
        }
      }
    }
    return this.roundOp(principal, hour, "round_publish", input, (ctx) =>
      publishRound(ctx, input, ctx.round),
    );
  }

  private reportRoundHour(input: ReportDeliverInput): number {
    if (input.openingHour !== undefined) return input.openingHour;
    for (const hour of this.store.listRoundHours().reverse()) {
      const round = this.store.readRound(hour);
      if (round?.receipts[input.operationId]) return hour;
    }
    const officialHour = this.officialHour();
    const current = this.store.readRound(officialHour);
    if (current?.phase === "published") return officialHour;
    const published = this.store
      .listRoundHours()
      .reverse()
      .map((hour) => this.store.readRound(hour))
      .find((round) => round?.phase === "published" && round.targetHour === officialHour);
    return published ? published.openingHour : officialHour;
  }

  exportReportBatch(principal: Principal, input: { openingHour: number; seats: ModelSeatId[] }) {
    if (!input.seats.length || new Set(input.seats).size !== input.seats.length) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "须指定非空且不重复的席位列表");
    }
    const reports = input.seats.map(seat => this.exportReport(principal, { openingHour: input.openingHour, seat }));
    return { reports, counts: { seats: reports.length } };
  }

  deliverReportBatch(principal: Principal, input: {
    operationId: string; openingHour: number; expectedVersion?: number;
    deliveries: Pick<ReportDeliverInput, "seat" | "reportId" | "recipientParticipantId" | "channel">[];
  }) {
    return this.roundOp(principal, input.openingHour, "report_deliver_batch", input, ctx => {
      if (!input.deliveries.length) throw new RuntimeError("INVALID_RUNTIME_INPUT", "须指定送达记录");
      const deliveries = input.deliveries.map(item => deliverReport(ctx, {
        ...item, operationId: input.operationId, expectedVersion: input.expectedVersion,
      }, ctx.round));
      return { deliveries, counts: { deliveries: deliveries.length } };
    });
  }

  deliverReport(principal: Principal, input: ReportDeliverInput) {
    return this.roundOp(principal, this.reportRoundHour(input), "report_deliver", input, (ctx) =>
      deliverReport(ctx, input, ctx.round),
    );
  }

  exportReport(principal: Principal, input: { openingHour?: number; seat: ModelSeatId; expectedDigest?: string }) {
    const started = performance.now();
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    const result = seatReport({ auth, deps: this.deps }, input);
    this.deps.logger?.info("runtime.report_export", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: this.officialHour(),
      durationMs: performance.now() - started,
      counts: result.counts,
    });
    return result;
  }


}
