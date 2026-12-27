import { submitAssessment, type ExternalAssessment } from './external-review.js';
import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireOperationId, type RunContext } from "./core.js";
import { requireRoundPhase } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import {
  canReadCommandIntent,
  canSubmitCommandIntent,
} from "./command-intent-access.js";
import {
  inferInputKind,
  loadCommandIntent,
  persistCommandIntent,
} from "./command-intent.js";
import { prefetchCommandContextFor, validateCandidateWithoutWrite } from "./command-query-helpers.js";
import {
  createOfflineCommandAssessmentModel,
  persistCommandAssessment,
  prepareAssessment,
  type CommandIntentAssessInput,
} from "./command-assessment.js";
import { canonicalJson } from "../storage/digest.js";
import { DecisionRuntimeCommandReviewService } from "./service-command-review.js";
import { commandContextFor, replayCommandIntent } from "./service-command-shared.js";
import type { RoundWorkFile } from "./work-types.js";

export type { CommandIntentAssessInput } from "./command-assessment.js";

export interface CommandIntentAdoptInput {
  operationId: string;
  openingHour?: number;
  intentId: string;
  expectedVersion: number;
  contentDigest: string;
  assessmentId: string;
}

function stripCandidateMeta(candidate: Record<string, unknown> | null): unknown {
  if (!candidate) return null;
  const copy = structuredClone(candidate) as Record<string, unknown>;
  delete copy.preparedBy;
  delete copy.version;
  return copy;
}

export class DecisionRuntimeCommandAssessService extends DecisionRuntimeCommandReviewService {
  submitCommandAssessment(principal:Principal,input:ExternalAssessment) {
    return this.roundOp(principal,this.roundFor(input),'command_assessment_submit',input,
      ctx=>submitAssessment(ctx,ctx.round,input));
  }
  async assessCommandIntent(
    principal: Principal,
    input: CommandIntentAssessInput,
  ) {
    if(this.store.readCampaign()?.externalCommand) throw new RuntimeError('PERMISSION_DENIED','外部指挥档须由受托 GA 提交审核');
    const started = performance.now();
    let enteredRoundOp = false;
    let campaignId: string | undefined;
    let phase: string | undefined;
    try {
      requireOperationId(input);
      const { auth, ctx, campaign } = commandContextFor(this.deps, principal);
      campaignId = campaign.campaignId;
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const initial = loadCommandIntent(round, input.intentId);
      phase = initial.stage;
      const authorize = (run: RunContext, targetRound: RoundWorkFile) => {
        const intent = loadCommandIntent(targetRound, input.intentId);
        if (
          !canReadCommandIntent(run.auth, intent.seat) ||
          !canSubmitCommandIntent(run.auth, intent.seat)
        ) {
          throw new RuntimeError(
            "PERMISSION_DENIED",
            "语义审核需要该席位的读取与代录授权",
            { seat: intent.seat },
          );
        }
      };
      authorize(ctx, round);
      const replayed = replayCommandIntent<Awaited<ReturnType<typeof persistCommandAssessment>>>(
        this.deps,
        principal,
        "command_intent_assess",
        input,
        started,
        authorize,
      );
      if (replayed !== undefined) return replayed;
      if (typeof input.expectedVersion !== "number") {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "语义审核必须提供预期版本");
      }
      const current = initial.versions.find((item) => item.version === initial.currentVersion);
      if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "命令意图当前版本缺失");
      if (input.expectedVersion !== initial.currentVersion) {
        throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
          expectedVersion: input.expectedVersion,
          currentVersion: initial.currentVersion,
        });
      }
      if (input.contentDigest !== current.contentDigest) {
        throw new RuntimeError("STALE_ASSESSMENT", "审核绑定的命令摘要不一致");
      }
      let authorizedContext: Record<string, unknown> | undefined;
      try {
        authorizedContext = prefetchCommandContextFor(
          ctx,
          round,
          initial.seat,
          initial.stage,
          initial.intentId,
        );
      } catch {
        authorizedContext = undefined;
      }
      const configuredAssessment = this.getCommandAssessmentModel();
      const translationModel = this.getCommandTranslationModel();
      const fallbackAssessment =
        typeof translationModel?.assess === "function"
          ? translationModel.assess.bind(translationModel)
          : undefined;
      const model = configuredAssessment ?? (
        fallbackAssessment
          ? {
              name: translationModel?.name,
              assess: fallbackAssessment,
            }
          : createOfflineCommandAssessmentModel()
      );
      const prepared = await prepareAssessment({
        model,
        intentId: initial.intentId,
        version: initial.currentVersion,
        contentDigest: current.contentDigest,
        originalText: initial.originalText,
        candidate: initial.candidate,
        openQuestions: initial.openQuestions,
        context: {
          campaignId: campaign.campaignId,
          openingHour: round.openingHour,
          stage: initial.stage,
          seat: initial.seat,
          ...(authorizedContext ? { authorizedContext } : {}),
        },
      });
      enteredRoundOp = true;
      const result = this.roundOp(
        principal,
        round.openingHour,
        "command_intent_assess",
        input,
        (run) => persistCommandAssessment(run, run.round, input, prepared),
      );
      this.deps.logger?.info("runtime.command_intent_assess", {
        operation: "runtime",
        result: prepared.status === "completed" ? "ok" : "failed",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        phase: phase,
        durationMs: performance.now() - started,
        ...(prepared.errorCode ? { errorCode: prepared.errorCode } : {}),
        counts: {
          findings: result.findings.length,
          suggested: result.suggestedCandidate ? 1 : 0,
          officialStateChanged: false,
        },
      });
      return result;
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_assess", {
          operation: "runtime",
          result: "rejected",
          ...(campaignId ? { campaignId } : {}),
          ...(phase ? { phase } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }

  adoptCommandIntent(principal: Principal, input: CommandIntentAdoptInput) {
    const started = performance.now();
    let enteredRoundOp = false;
    let campaignId: string | undefined;
    let phase: string | undefined;
    try {
      requireOperationId(input);
      const { auth, ctx, campaign } = commandContextFor(this.deps, principal);
      campaignId = campaign.campaignId;
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const initial = loadCommandIntent(round, input.intentId);
      phase = initial.stage;
      const authorize = (run: RunContext, targetRound: RoundWorkFile) => {
        const intent = loadCommandIntent(targetRound, input.intentId);
        if (!canReadCommandIntent(run.auth, intent.seat) || !canSubmitCommandIntent(run.auth, intent.seat)) {
          throw new RuntimeError("PERMISSION_DENIED", "当前身份无权采纳该命令意图建议", {
            seat: intent.seat,
          });
        }
        requireRoundPhase(targetRound, intent.stage);
        requireSeatControl(run, targetRound, intent.stage, intent.seat);
      };
      authorize(ctx, round);
      const replayed = replayCommandIntent<Record<string, unknown>>(
        this.deps,
        principal,
        "command_intent_adopt",
        input,
        started,
        authorize,
      );
      if (replayed !== undefined) return replayed;
      enteredRoundOp = true;
      const result = this.roundOp(
        principal,
        round.openingHour,
        "command_intent_adopt",
        input,
        (run) => this.adoptCore(run, run.round, input),
      );
      this.deps.logger?.info("runtime.command_intent_adopt", {
        operation: "runtime",
        result: "ok",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        phase: phase,
        durationMs: performance.now() - started,
        counts: {
          adopted: result.adopted ? 1 : 0,
          changed: result.changed ? 1 : 0,
          versions: Number((result.counts as Record<string, unknown> | undefined)?.versions ?? 0),
          officialStateChanged: false,
        },
      });
      return result;
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_adopt", {
          operation: "runtime",
          result: "rejected",
          ...(campaignId ? { campaignId } : {}),
          ...(phase ? { phase } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }

  private adoptCore(
    ctx: RunContext,
    round: RoundWorkFile,
    input: CommandIntentAdoptInput,
  ): Record<string, unknown> {
    const intent = loadCommandIntent(round, input.intentId);
    const seat = intent.seat;
    if (!canReadCommandIntent(ctx.auth, seat) || !canSubmitCommandIntent(ctx.auth, seat)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权采纳该命令意图建议", { seat });
    }
    requireRoundPhase(round, intent.stage);
    requireSeatControl(ctx, round, intent.stage, seat);
    if (typeof input.expectedVersion !== "number") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "采纳建议必须提供预期版本");
    }
    if (input.expectedVersion !== intent.currentVersion) {
      throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
        expectedVersion: input.expectedVersion,
        currentVersion: intent.currentVersion,
      });
    }
    const current = intent.versions.find((item) => item.version === intent.currentVersion);
    if (!current) throw new RuntimeError("WORK_STORAGE_ERROR", "命令意图当前版本缺失");
    if (input.contentDigest !== current.contentDigest) {
      throw new RuntimeError("STALE_ASSESSMENT", "采纳引用的命令摘要已过期");
    }
    if (typeof input.assessmentId !== "string" || !input.assessmentId.trim()) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "采纳建议必须提供审核意见编号");
    }
    const assessment = round.commandAssessments?.[input.assessmentId];
    if (!assessment) {
      throw new RuntimeError("UNKNOWN_ASSESSMENT", "审核意见不存在", {
        assessmentId: input.assessmentId,
      });
    }
    if (
      assessment.intentId !== intent.intentId ||
      assessment.version !== intent.currentVersion ||
      assessment.contentDigest !== current.contentDigest
    ) {
      throw new RuntimeError("STALE_ASSESSMENT", "审核意见已过期，仅供历史查看", {
        assessmentId: assessment.assessmentId,
        currentVersion: intent.currentVersion,
      });
    }
    if (assessment.status !== "completed") {
      throw new RuntimeError("ASSESSMENT_NOT_COMPLETED", "审核未成功完成，不能采纳");
    }
    if ((ctx.campaign.externalCommand || assessment.externalAppointment) && !ctx.auth.dmSeats.has(seat)) {
      throw new RuntimeError('PERMISSION_DENIED','外部建议由本席 DM 显式采纳');
    }
    const suggestion = assessment.suggestedCandidate;
    if (!suggestion || typeof suggestion !== "object" || Array.isArray(suggestion)) {
      throw new RuntimeError("ASSESSMENT_NO_SUGGESTION", "审核意见没有可采纳的候选建议");
    }
    const existingIntake = intent.intakeId ? round.intake[intent.intakeId] : undefined;
    const validation = validateCandidateWithoutWrite({
      ctx,
      round,
      seat,
      stage: intent.stage,
      candidate: suggestion,
      ...(existingIntake ? { existingIntake } : {}),
    });
    if (!validation.valid || !validation.candidate) {
      throw new RuntimeError(
        validation.errorCode ?? "INVALID_COMMAND_INTENT",
        "审核建议候选未通过命令校验，未生成新版本",
        { assessmentId: assessment.assessmentId, causeErrorCode: validation.errorCode },
      );
    }
    const normalizedSuggestion = validation.candidate;
    if (
      canonicalJson(stripCandidateMeta(normalizedSuggestion)) ===
      canonicalJson(stripCandidateMeta(current.candidate))
    ) {
      return {
        adopted: false,
        changed: false,
        intentId: intent.intentId,
        assessmentId: assessment.assessmentId,
        version: intent.currentVersion,
        status: intent.status,
        contentDigest: intent.contentDigest,
        reason: "NO_CHANGE",
        counts: { adopted: 0, changed: 0, versions: intent.versions.length, officialStateChanged: false },
      };
    }
    const persisted = persistCommandIntent(ctx, round, {
      intentId: intent.intentId,
      expectedVersion: intent.currentVersion,
      stage: intent.stage,
      seat: intent.seat,
      originalText: intent.originalText ?? null,
      inputKind: inferInputKind(intent.originalText ?? null, suggestion),
      prepared: {
        candidate: structuredClone(suggestion),
        inputCandidate: structuredClone(suggestion),
        candidateSource: "manual_revision",
        openQuestions: [],
        translation: { status: "skipped" },
      },
    });
    return {
      ...persisted,
      adopted: true,
      changed: true,
      assessmentId: assessment.assessmentId,
      previousVersion: input.expectedVersion,
      counts: {
        ...persisted.counts,
        adopted: 1,
        changed: 1,
        officialStateChanged: false,
      },
    };
  }
}
