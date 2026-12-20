import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireRoundPhase } from "./intake-build.js";
import { requireSeatControl } from "./agent-seat-guard.js";
import {
  canConfirmCommandIntent,
  canReadCommandIntent,
} from "./command-intent-access.js";
import { loadCommandIntent } from "./command-intent.js";
import { assessmentsForVersion } from "./command-assessment.js";
import { inspectIntentIntakeLink } from "./command-intent-link.js";
import {
  confirmCommandIntent,
  returnCommandIntent,
  type CommandIntentConfirmInput,
  type CommandIntentReturnInput,
} from "./command-intent-confirm.js";
import type { RunContext } from "./core.js";
import type { RoundWorkFile } from "./work-types.js";
import { DecisionRuntimeRoundsService } from "./service-rounds.js";
import { commandContextFor, replayCommandIntent } from "./service-command-shared.js";

export interface CommandIntentGetInput {
  intentId: string;
  openingHour?: number;
  version?: number;
}

export class DecisionRuntimeCommandActionService extends DecisionRuntimeRoundsService {
  confirmCommandIntent(
    principal: Principal,
    input: CommandIntentConfirmInput,
  ): ReturnType<typeof confirmCommandIntent> {
    const started = performance.now();
    let enteredRoundOp = false;
    try {
      const authorizeReplay = (run: RunContext, round: import("./work-types.js").RoundWorkFile) => {
        const intent = loadCommandIntent(round, input.intentId);
        const seat = intent.seat;
        if (!canConfirmCommandIntent(run.auth, seat)) {
          if (
            run.auth.roles.has("ga") ||
            run.auth.delegationFor("action.record", seat) !== undefined
          ) {
            throw new RuntimeError("GA_CANNOT_CONFIRM", "GA 无权确认玩家命令意图");
          }
          throw new RuntimeError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以确认命令意图");
        }
        requireRoundPhase(round, intent.stage);
        requireSeatControl(run, round, intent.stage, seat);
      };
      const replayed = replayCommandIntent<ReturnType<typeof confirmCommandIntent>>(
        this.deps,
        principal,
        "command_intent_confirm",
        input,
        started,
        authorizeReplay,
      );
      if (replayed !== undefined) return replayed;
      enteredRoundOp = true;
      return this.roundOp(
        principal,
        this.roundFor(input),
        "command_intent_confirm",
        input,
        (ctx) => confirmCommandIntent(ctx, input, ctx.round),
      );
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_confirm", {
          operation: "runtime",
          result: "rejected",
          ...(input.openingHour !== undefined ? { gameHour: input.openingHour } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }


  returnCommandIntent(
    principal: Principal,
    input: CommandIntentReturnInput,
  ): ReturnType<typeof returnCommandIntent> {
    const started = performance.now();
    let enteredRoundOp = false;
    try {
      const authorizeReplay = (run: RunContext, round: import("./work-types.js").RoundWorkFile) => {
        const intent = loadCommandIntent(round, input.intentId);
        run.auth.require("action.return", { seat: intent.seat });
        requireRoundPhase(round, intent.stage);
        requireSeatControl(run, round, intent.stage, intent.seat);
      };
      const replayed = replayCommandIntent<ReturnType<typeof returnCommandIntent>>(
        this.deps,
        principal,
        "command_intent_return",
        input,
        started,
        authorizeReplay,
      );
      if (replayed !== undefined) return replayed;
      enteredRoundOp = true;
      return this.roundOp(
        principal,
        this.roundFor(input),
        "command_intent_return",
        input,
        (ctx) => returnCommandIntent(ctx, input, ctx.round),
      );
    } catch (error) {
      const runtime = toRuntimeError(error);
      if (!enteredRoundOp) {
        this.deps.logger?.warn("runtime.command_intent_return", {
          operation: "runtime",
          result: "rejected",
          ...(input.openingHour !== undefined ? { gameHour: input.openingHour } : {}),
          durationMs: performance.now() - started,
          errorCode: runtime.code,
          counts: { officialStateChanged: false },
        });
      }
      throw runtime;
    }
  }


  getCommandIntent(principal: Principal, input: CommandIntentGetInput) {
    const started = performance.now();
    let campaignId: string | undefined;
    try {
      const { campaign, auth } = commandContextFor(this.deps, principal);
      campaignId = campaign.campaignId;
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const intent = loadCommandIntent(round, input.intentId);
      if (!canReadCommandIntent(auth, intent.seat)) {
        throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该命令意图", {
          intentId: intent.intentId,
        });
      }
      const current = intent.versions.find((item) => item.version === intent.currentVersion);
      const requested =
        input.version === undefined
          ? current
          : intent.versions.find((item) => item.version === input.version);
      if (!requested) {
        throw new RuntimeError("UNKNOWN_INTENT", "命令意图版本不存在", {
          intentId: intent.intentId,
          version: input.version,
        });
      }
      this.deps.logger?.info("runtime.command_intent_get", {
        operation: "runtime",
        result: "ok",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        durationMs: performance.now() - started,
        counts: { versions: intent.versions.length, selectedVersion: requested.version },
      });
      const link = inspectIntentIntakeLink(round, intent);
      return {
        ...structuredClone(intent),
        currentCandidate: current?.candidate ? structuredClone(current.candidate) : null,
        selectedVersion: structuredClone(requested),
        assessments: assessmentsForVersion(round, intent.intentId, requested.version),
        intakeLinkState: link.state,
        ...(link.reason ? { intakeLinkConflict: link.reason } : {}),
        counts: { versions: intent.versions.length },
      };
    } catch (error) {
      const runtime = toRuntimeError(error);
      this.deps.logger?.warn("runtime.command_intent_get", {
        operation: "runtime",
        result: "rejected",
        ...(campaignId ? { campaignId } : {}),
        durationMs: performance.now() - started,
        errorCode: runtime.code,
        counts: { officialStateChanged: false },
      });
      throw runtime;
    }
  }
}
