import type { SeatId } from "../model/types.js";
import { withFormationIndex } from '../formations/validate.js';
import { isSeatId, seatSide } from "../model/types.js";
import { buildSeatBriefing } from "./briefing.js";
import { canReadCommandIntent, canSubmitCommandIntent } from "./command-intent-access.js";
import { loadCommandIntent, normalizeCandidateInput } from "./command-intent.js";
import { buildOrderCandidate, buildReconCandidate, requireRoundPhase } from "./intake-build.js";
import { loadOfficialState, type RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { loadStateForRoundTime } from "./intel-state.js";
import { queryFormation, queryRules, type QuerySeatScope } from "./query-projections.js";
import type { Actor } from "../orders/types.js";
import type { IntakeRecord, IntakeStage } from "./types.js";
import type { RoundWorkFile } from "./work-types.js";

export function prefetchCommandContextFor(
  ctx: RunContext,
  round: RoundWorkFile | null,
  seat: SeatId,
  stage: IntakeStage,
  intentId?: string,
) {
  const { deps, auth, campaign } = ctx;
  const context: Record<string, unknown> = { seat, stage };
  if (auth.has("context.read", { seat })) {
    const officialHour = loadOfficialState(deps.saveDir).hour;
    const state = round
      ? loadStateForRoundTime({ saveDir: deps.saveDir, store: deps.store }, round, round.openingHour)
      : loadOfficialState(deps.saveDir);
    const briefing = buildSeatBriefing(
      ctx,
      round,
      officialHour,
      seat,
      { stage, ...(round ? { openingHour: round.openingHour } : {}) },
      [],
    );
    context.briefing = {
      seat: briefing.seat,
      side: briefing.side,
      region: briefing.region,
      stage: briefing.stage,
      atHour: briefing.atHour,
      responsibilities: briefing.responsibilities,
      commandableUnits: briefing.commandableUnits.map((unit) => ({
        id: unit.id,
        name: unit.name,
        side: unit.side,
        formationNodeId: unit.formationNodeId,
        location: unit.location,
        personnel: unit.personnel,
      })),
      airbases: briefing.airbases,
      intelligence: briefing.intelligence,
    };
    const scope: QuerySeatScope = { seat, full: false, side: seatSide(seat) };
    context.rules = queryRules(state, round, scope, deps.saveDir);
    const formation = withFormationIndex(state.formations, () => queryFormation(state, round, scope, {}));
    const formationNodes = (formation as { nodes?: Array<{ id: string }> }).nodes ?? [];
    context.formations = "nodes" in formation
      ? {
          nodes: formationNodes.filter((node) =>
            briefing.commandableUnits.some((unit) => unit.formationNodeId === node.id),
          ),
        }
      : formation;
    context.places = [
      ...briefing.airbases
        .filter((base) => base.location)
        .map((base) => ({ name: base.name, point: base.location, source: "airbase" })),
      ...briefing.commandableUnits.map((unit) => ({
        name: unit.name,
        point: unit.location,
        source: "unit",
      })),
    ].slice(0, 60);
  } else {
    context.unavailable = { briefing: "PERMISSION_DENIED", rules: "PERMISSION_DENIED" };
  }
  if (intentId && round) {
    try {
      const intent = loadCommandIntent(round, intentId);
      if (canReadCommandIntent(auth, intent.seat)) {
        const current = intent.versions.find((item) => item.version === intent.currentVersion);
        context.currentIntent = {
          intentId: intent.intentId,
          version: intent.currentVersion,
          status: intent.status,
          originalText: intent.originalText,
          candidate: intent.candidate,
          openQuestions: intent.openQuestions,
          ...(current ? { contentDigest: current.contentDigest } : {}),
        };
      }
    } catch {
      // 预取上下文只补充存在的命令意图。
    }
  }
  return context;
}


export interface CandidateValidationResult {
  valid: boolean;
  stage: IntakeStage;
  seat: SeatId;
  candidate?: Record<string, unknown>;
  errorCode?: string;
  message?: string;
  errors: Array<{ code: string; message: string }>;
  counts: { valid: number; errors: number; officialStateChanged: 0 };
}

export function validateCandidateWithoutWrite(params: {
  ctx: RunContext;
  round: RoundWorkFile;
  seat: SeatId;
  stage: IntakeStage;
  candidate: unknown;
  existingIntake?: IntakeRecord;
}): CandidateValidationResult {
  const { ctx, round, seat, stage, existingIntake } = params;
  const base = { stage, seat, counts: { valid: 0, errors: 1, officialStateChanged: 0 as const } };
  let candidate: Record<string, unknown> | undefined;
  try {
    candidate = normalizeCandidateInput(params.candidate);
    if (!candidate) throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少命令候选");
    requireRoundPhase(round, stage);
    const version = existingIntake ? existingIntake.currentVersion + 1 : 1;
    let actor: Actor;
    if (canSubmitCommandIntent(ctx.auth, seat)) {
      actor = { id: ctx.auth.participant.id, role: ctx.auth.dmSeats.has(seat) ? "dm" : "ga", seat };
    } else {
      actor = { id: ctx.auth.participant.id, role: "ga", seat };
    }
    const normalized =
      stage === "orders"
        ? (buildOrderCandidate(
            ctx,
            round,
            seat,
            existingIntake,
            candidate as never,
            actor,
            version,
          ) as unknown as Record<string, unknown>)
        : buildReconCandidate(ctx, round, seat, existingIntake, candidate as never, actor, version);
    return {
      valid: true,
      stage,
      seat,
      candidate: structuredClone(normalized),
      errors: [],
      counts: { valid: 1, errors: 0, officialStateChanged: 0 },
    };
  } catch (error) {
    const runtime = toRuntimeError(error, "INVALID_RUNTIME_INPUT");
    return {
      ...base,
      valid: false,
      errorCode: runtime.code,
      message: runtime.message,
      errors: [{ code: runtime.code, message: runtime.message }],
    };
  }
}
