import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import type { SeatId, Side } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import { ordinaryAuth, loadOfficialState, type RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { requireSeatInput, DecisionRuntimeBriefingService } from "./service-briefing.js";
import {
  queryFormation,
  queryPlace,
  queryRules,
  type QuerySeatScope,
} from "./query-projections.js";
import { loadStateForRoundTime } from "./intel-state.js";
import { prefetchCommandContextFor, validateCandidateWithoutWrite } from "./command-query-helpers.js";
import { canReadCommandIntent, canSubmitCommandIntent, stageForCommandIntent } from "./command-intent-access.js";
import { loadCommandIntent, normalizeCandidateInput } from "./command-intent.js";
import { buildOrderCandidate, buildReconCandidate, requireRoundPhase } from "./intake-build.js";
import { buildSeatBriefing } from "./briefing.js";
import type { IntakeStage, IntakeRecord } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";
import type { Actor } from "../orders/types.js";

function queryScope(
  auth: Parameters<typeof canReadCommandIntent>[0],
  requested?: SeatId,
): QuerySeatScope {
  if (requested !== undefined) {
    const seat = requireSeatInput(requested);
    if (!auth.has("context.read", { seat })) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权查询该席位", { seat });
    }
    return { seat, full: false, side: seatSide(seat) };
  }
  if (auth.host || auth.roles.has("gm")) return { full: true };
  if (auth.dmSeats.size === 1) {
    const seat = [...auth.dmSeats][0]!;
    return { seat, full: false, side: seatSide(seat) };
  }
  const delegated = auth.roster.filter((seat) =>
    auth.delegationFor("context.read", seat) !== undefined,
  );
  if (delegated.length === 1) {
    const seat = delegated[0]!;
    return { seat, full: false, side: seatSide(seat) };
  }
  if (delegated.length > 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "查询多个委托席位时必须指定席位");
  }
  throw new RuntimeError("INVALID_RUNTIME_INPUT", "查询席位资料必须指定席位");
}

function prepareQueryContext(
  service: DecisionRuntimeBriefingService,
  principal: Principal,
  input: { openingHour?: number; seat?: SeatId },
) {
  const campaign = service.store.readCampaign();
  if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  const auth = ordinaryAuth(service.deps, campaign, principal);
  const officialHour = loadOfficialState(service.deps.saveDir).hour;
  const round = input.openingHour !== undefined
    ? service.store.readRound(input.openingHour)
    : service.store.readRound(officialHour);
  const scope = queryScope(auth, input.seat);
  const state = round
    ? loadStateForRoundTime({ saveDir: service.deps.saveDir, store: service.store }, round, round.openingHour)
    : loadOfficialState(service.deps.saveDir);
  return { campaign, auth, officialHour, round, scope, state };
}

export class DecisionRuntimeQueryService extends DecisionRuntimeBriefingService {
  queryFormation(
    principal: Principal,
    input: { seat?: SeatId; nodeId?: string; query?: string; openingHour?: number; includeSubtree?: boolean } = {},
  ) {
    const started = performance.now();
    const { campaign, round, scope, state } = prepareQueryContext(this, principal, input);
    if (input.seat !== undefined) {
      authRequireSeat(this, principal, input.seat);
    }
    const result = queryFormation(state, round, scope, input);
    this.deps.logger?.info("runtime.formation_query", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: round?.openingHour ?? state.hour,
      durationMs: performance.now() - started,
      counts: {
        nodes: "resolvedNodeId" in result ? 1 : (result.nodes?.length ?? 0),
        available: "resolvedNodeId" in result ? ((result.children?.length ?? 0) + 1) : (result.count ?? 0),
        officialStateChanged: 0,
      },
    });
    return result;
  }

  queryPlace(
    principal: Principal,
    input: { seat?: SeatId; query?: string; lon?: number; lat?: number; openingHour?: number } = {},
  ) {
    const started = performance.now();
    const { campaign, round, scope, state } = prepareQueryContext(this, principal, input);
    if (input.seat !== undefined) authRequireSeat(this, principal, input.seat);
    const result = queryPlace(state, round, scope, input);
    this.deps.logger?.info("runtime.place_query", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: round?.openingHour ?? state.hour,
      durationMs: performance.now() - started,
      counts: { matches: result.count, officialStateChanged: 0 },
    });
    return result;
  }

  queryRules(
    principal: Principal,
    input: { seat?: SeatId; openingHour?: number } = {},
  ) {
    const started = performance.now();
    const { campaign, round, scope, state } = prepareQueryContext(this, principal, input);
    if (input.seat !== undefined) authRequireSeat(this, principal, input.seat);
    const result = queryRules(state, round, scope, this.deps.saveDir);
    this.deps.logger?.info("runtime.rules_query", {
      operation: "runtime",
      result: "ok",
      campaignId: campaign.campaignId,
      gameHour: round?.openingHour ?? state.hour,
      durationMs: performance.now() - started,
      counts: { ...result.counts, officialStateChanged: 0 },
    });
    return result;
  }

  validateCommandCandidate(
    principal: Principal,
    input: {
      seat: SeatId;
      candidate?: Record<string, unknown>;
      stage?: IntakeStage;
      openingHour?: number;
      intentId?: string;
      intakeId?: string;
    },
  ) {
    const started = performance.now();
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = ordinaryAuth(this.deps, campaign, principal);
    const seat = requireSeatInput(input.seat);
    if (!auth.has("context.read", { seat }) && !canSubmitCommandIntent(auth, seat)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权校验该席位候选", { seat });
    }
    const round = this.store.readRound(this.roundFor(input));
    if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
    const stage = input.stage ?? stageForCommandIntent(round, undefined);
    if (stage !== "recon" && stage !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令阶段无效");
    }
    const ctx: RunContext = { deps: this.deps, auth, campaign };
    let existingIntake: IntakeRecord | undefined;
    if (input.intentId && input.intakeId) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "只能指定一种候选关联");
    }
    if (input.intentId) {
      const intent = loadCommandIntent(round, input.intentId);
      if (intent.seat !== seat || intent.stage !== stage || !canReadCommandIntent(auth, seat)) {
        throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该命令意图", {
          intentId: intent.intentId,
        });
      }
      existingIntake = intent.intakeId ? round.intake[intent.intakeId] : undefined;
    } else if (input.intakeId) {
      existingIntake = round.intake[input.intakeId];
      if (!existingIntake || !canReadCommandIntent(auth, seat)) {
        throw new RuntimeError("PERMISSION_DENIED", "无法读取关联行动");
      }
    }
    if (existingIntake && (existingIntake.seat !== seat || existingIntake.stage !== stage)) {
      throw new RuntimeError("PERMISSION_DENIED", "关联行动不属于当前席位和阶段");
    }
    const result = validateCandidateWithoutWrite({
      ctx,
      round,
      seat,
      stage,
      candidate: input.candidate,
      ...(existingIntake ? { existingIntake } : {}),
    });
    this.deps.logger?.info("runtime.command_candidate_validate", {
      operation: "runtime",
      result: result.valid ? "ok" : "rejected",
      campaignId: campaign.campaignId,
      gameHour: round.openingHour,
      durationMs: performance.now() - started,
      counts: { valid: result.valid ? 1 : 0, errors: result.errors.length, officialStateChanged: 0 },
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    });
    return result;
  }

  prefetchCommandContext(
    principal: Principal,
    input: { seat: SeatId; stage: IntakeStage; openingHour?: number; intentId?: string },
  ) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = ordinaryAuth(this.deps, campaign, principal);
    const round = this.store.readRound(this.roundFor(input));
    return prefetchCommandContextFor(
      { deps: this.deps, auth, campaign },
      round,
      requireSeatInput(input.seat),
      input.stage,
      input.intentId,
    );
  }
}




function authRequireSeat(
  service: DecisionRuntimeBriefingService,
  principal: Principal,
  seat: SeatId,
) {
  const campaign = service.store.readCampaign();
  if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  const auth = ordinaryAuth(service.deps, campaign, principal);
  if (!isSeatId(seat) || !auth.has("context.read", { seat })) {
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权查询该席位", { seat });
  }
}
