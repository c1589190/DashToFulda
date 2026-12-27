import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import type { SeatId } from "../model/types.js";
import { requireOperationId, requireSeatId } from "./core.js";
import type { RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireRoundPhase } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import {
  canReadCommandIntent,
  canSubmitCommandIntent,
  resolveCommandIntentSubmitter,
  stageForCommandIntent,
} from "./command-intent-access.js";
import {
  inferInputKind,
  loadCommandIntent,
  normalizeCandidateInput,
  normalizeOriginalText,
  normalizeQuestions,
  persistCommandIntent,
  type CommandIntentResult,
  type CommandIntentSubmitInput,
  type CommandIntentUpdateInput,
  type CommandTranslationPrepared,
} from "./command-intent.js";
import type { CommandIntentStatus } from "./command-intent-types.js";
import type { IntakeStage } from "./types.js";
import { DecisionRuntimeCommandActionService } from "./service-command-confirm.js";
import type { DecisionRuntimeService } from "./service.js";
import { commandContextFor, replayCommandIntent } from "./service-command-shared.js";
import {
  minimalCommandIntentReceipt,
  prepareIntentTranslation,
  validateClearCandidate,
} from "./command-intent-request.js";

export type { CommandIntentGetInput } from "./service-command-confirm.js";

export class DecisionRuntimeCommandService extends DecisionRuntimeCommandActionService {
  private redactResult(
    auth: RunContext["auth"],
    result: CommandIntentResult,
  ): CommandIntentResult {
    return canReadCommandIntent(auth, result.seat) ? result : minimalCommandIntentReceipt(result);
  }

  async submitCommandIntent(
    principal: Principal,
    input: CommandIntentSubmitInput,
  ): Promise<CommandIntentResult> {
    const started = performance.now();
    let enteredRoundOp = false;
    let campaignId: string | undefined;
    try {
      requireOperationId(input);
      const { auth, ctx, campaign } = commandContextFor(this.deps, principal);
      campaignId = campaign.campaignId;
      const seat = requireSeatId(input.seat, auth.roster);
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const stage = stageForCommandIntent(round, input.stage);
      const authorize = (run: RunContext, targetRound: typeof round) => {
        if (!canSubmitCommandIntent(run.auth, seat)) {
          throw new RuntimeError("PERMISSION_DENIED", "当前身份无权为该席位提交命令意图", { seat });
        }
        requireRoundPhase(targetRound, stage);
        requireSeatControl(run, targetRound, stage, seat);
      };
      authorize(ctx, round);
      const replayed = replayCommandIntent<CommandIntentResult>(
        this.deps,
        principal,
        "command_intent_submit",
        input,
        started,
        authorize,
      );
      if (replayed !== undefined) return this.redactResult(auth, replayed);

      const originalText = normalizeOriginalText(input.originalText);
      const candidateInput = normalizeCandidateInput(input.candidate);
      if (!originalText && !candidateInput) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令意图必须包含非空原话或对象候选");
      }
      const explicitQuestions = normalizeQuestions(input.openQuestions, "PROVIDED_QUESTION");
      // 模型调用前再次确认授权，避免只读用户触发任何翻译。
      authorize(ctx, round);
      resolveCommandIntentSubmitter(ctx, seat);
      let prepared: CommandTranslationPrepared;
      if (candidateInput) {
        prepared = {
          candidate: structuredClone(candidateInput),
          inputCandidate: structuredClone(candidateInput),
          candidateSource: "submitted",
          openQuestions: explicitQuestions,
          translation: { status: "skipped" },
        };
      } else if(campaign.externalCommand) {
        prepared={openQuestions:explicitQuestions,translation:{status:'skipped'}};
      } else {
        prepared = await prepareIntentTranslation({
          model: this.getCommandTranslationModel(),
          logger: this.deps.logger,
          ctx,
          openingHour: round.openingHour,
          seat,
          stage,
          originalText: originalText!,
          explicitQuestions,
          principal,
          service: this as unknown as DecisionRuntimeService,
          round,
          ...(this.deps.commandToolBudget ? { toolBudget: this.deps.commandToolBudget } : {}),
        });
      }
      const inputKind = inferInputKind(originalText, candidateInput);
      enteredRoundOp = true;
      const written = this.roundOp(principal, round.openingHour, "command_intent_submit", input, (run) =>
        persistCommandIntent(run, run.round, {
          stage,
          seat,
          originalText,
          inputKind,
          prepared,
        }),
      );
      const current = commandContextFor(this.deps, principal);
      return this.redactResult(current.auth, written);
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_submit", {
          operation: "runtime",
          result: "rejected",
          ...(campaignId ? { campaignId } : {}),
          ...(input.openingHour !== undefined ? { gameHour: input.openingHour } : {}),
          ...(input.stage ? { phase: input.stage } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }

  async updateCommandIntent(
    principal: Principal,
    input: CommandIntentUpdateInput,
  ): Promise<CommandIntentResult> {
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
      const existing = loadCommandIntent(round, input.intentId);
      phase = existing.stage;
      const seat = requireSeatId(existing.seat, auth.roster);
      const authorize = (run: RunContext, targetRound: typeof round) => {
        const target = loadCommandIntent(targetRound, input.intentId);
        if (!canSubmitCommandIntent(run.auth, seat)) {
          throw new RuntimeError("PERMISSION_DENIED", "当前身份无权修订该命令意图", { seat });
        }
        requireRoundPhase(targetRound, target.stage);
        requireSeatControl(run, targetRound, target.stage, seat);
      };
      authorize(ctx, round);
      const replayed = replayCommandIntent<CommandIntentResult>(
        this.deps,
        principal,
        "command_intent_update",
        input,
        started,
        authorize,
      );
      if (replayed !== undefined) return this.redactResult(auth, replayed);

      if (typeof input.expectedVersion !== "number") {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "修改命令意图必须提供预期版本");
      }
      if (input.expectedVersion !== existing.currentVersion) {
        throw new RuntimeError("VERSION_CONFLICT", "命令意图版本已改变", {
          expectedVersion: input.expectedVersion,
          currentVersion: existing.currentVersion,
        });
      }
      const hasText = input.originalText !== undefined;
      const textPatch = hasText ? normalizeOriginalText(input.originalText) : undefined;
      const candidateInput = normalizeCandidateInput(input.candidate);
      const questionsProvided = input.openQuestions !== undefined;
      const explicitQuestions = questionsProvided
        ? normalizeQuestions(input.openQuestions, "PROVIDED_QUESTION")
        : undefined;
      if (!hasText && !candidateInput && !questionsProvided) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "修订必须至少包含原话、候选或未决问题");
      }
      if (textPatch === null && !candidateInput) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "清除原话必须同时提供有效候选");
      }
      const effectiveText =
        textPatch !== undefined ? textPatch : (existing.originalText ?? null);
      let prepared: CommandTranslationPrepared;
      let inputKind: import("./command-intent-types.js").CommandIntentInputKind;
      if (candidateInput) {
        if (textPatch === null) {
          validateClearCandidate({
            ctx,
            round,
            existing,
            existingIntake: existing.intakeId
              ? round.intake[existing.intakeId]
              : undefined,
            candidate: candidateInput,
          });
        }
        prepared = {
          candidate: structuredClone(candidateInput),
          inputCandidate: structuredClone(candidateInput),
          candidateSource: "manual_revision",
          openQuestions: explicitQuestions ?? [],
          translation: { status: "skipped" },
        };
        inputKind = inferInputKind(effectiveText, candidateInput);
      } else if (textPatch !== undefined && textPatch !== null) {
        authorize(ctx, round);
        resolveCommandIntentSubmitter(ctx, seat);
        prepared = campaign.externalCommand ? {openQuestions:explicitQuestions??[],translation:{status:'skipped'}} : await prepareIntentTranslation({
          model: this.getCommandTranslationModel(),
          logger: this.deps.logger,
          ctx,
          openingHour: round.openingHour,
          seat,
          stage: existing.stage,
          originalText: textPatch,
          explicitQuestions: explicitQuestions ?? [],
          principal,
          service: this as unknown as DecisionRuntimeService,
          round,
          intentId: existing.intentId,
          ...(existing.intakeId && round.intake[existing.intakeId]
            ? { existingIntake: round.intake[existing.intakeId] }
            : {}),
          ...(this.deps.commandToolBudget ? { toolBudget: this.deps.commandToolBudget } : {}),
        });
        inputKind = "natural";
      } else {
        const existingCandidate = existing.candidate
          ? structuredClone(existing.candidate)
          : undefined;
        prepared = {
          ...(existingCandidate ? { candidate: existingCandidate } : {}),
          ...(existing.inputCandidate
            ? { inputCandidate: structuredClone(existing.inputCandidate) }
            : {}),
          ...(existing.candidateSource ? { candidateSource: existing.candidateSource } : {}),
          openQuestions: explicitQuestions ?? [],
          translation: { status: "skipped" },
        };
        inputKind =
          existing.inputKind === "legacy"
            ? inferInputKind(effectiveText, existing.candidate)
            : existing.inputKind;
      }
      enteredRoundOp = true;
      const written = this.roundOp(
        principal,
        round.openingHour,
        "command_intent_update",
        input,
        (run) =>
          persistCommandIntent(run, run.round, {
            intentId: existing.intentId,
            expectedVersion: input.expectedVersion,
            stage: existing.stage,
            seat: existing.seat,
            originalText: effectiveText,
            inputKind,
            prepared,
          }),
      );
      const current = commandContextFor(this.deps, principal);
      return this.redactResult(current.auth, written);
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_update", {
          operation: "runtime",
          result: "rejected",
          ...(campaignId ? { campaignId } : {}),
          ...(input.openingHour !== undefined ? { gameHour: input.openingHour } : {}),
          ...(phase ? { phase } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }
}
