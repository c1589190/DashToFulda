import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import { isSeatId, seatSide } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import type { Actor } from "../orders/types.js";
import {
  resolveAreaFromInput,
  resolveConstraints,
  resolveFeedbackScope,
  resolveForce,
  resolveReconRules,
  RECON_METHODS,
} from "./request-resolve.js";
import { areaSummary, validateAreaWithinBounds } from "./geometry.js";
import {
  ReconError,
  type ReconArea,
  type ReconConfirmation,
  type ReconRequestCandidate,
  type ReconRequestInput,
  type ReconRules,
} from "./types.js";

export function prepareReconCandidate(
  state: CampaignState,
  input: ReconRequestInput,
  actor: Actor,
  rulesInput?: ReconRules,
  logger?: Logger,
): ReconRequestCandidate {
  const rules = resolveReconRules(rulesInput);
  if (actor.role !== "ga" && actor.role !== "dm") {
    throw new ReconError("INVALID_ACTOR", "只有 GA 或 DM 可以准备侦察候选");
  }
  if (!isSeatId(input.seat)) {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察席位无效");
  }
  if (!actor.seat || actor.seat !== input.seat) {
    throw new ReconError("INVALID_ACTOR", "候选准备的席位与操作者不一致", {
      seat: input.seat,
      candidateId: input.id,
    });
  }
  if (input.campaignId !== state.campaignId) {
    throw new ReconError("CAMPAIGN_MISMATCH", "侦察候选不属于当前战局");
  }
  if (input.turn !== state.hour) {
    throw new ReconError("STALE_ROUND", "侦察候选不是本轮事项");
  }
  const side = seatSide(input.seat);
  const kind = input.kind ?? "recon";
  if (kind !== "recon" && kind !== "none") {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察候选类型无效");
  }
  const id =
    input.id ??
    `recon-${input.turn}-${input.seat.replace(":", "-")}-${digestOf({ ...input, actor }).slice(0, 8)}`;
  let candidate: ReconRequestCandidate;
  if (kind === "none") {
    candidate = {
      id,
      campaignId: input.campaignId,
      turn: input.turn,
      seat: input.seat,
      kind,
      version: input.version ?? 1,
      ...(input.purpose ? { purpose: input.purpose } : {}),
      feedbackScope: [input.seat],
      preparedBy: { ...actor },
      requestedAtHour: input.turn,
    };
  } else {
    const method = input.method;
    if (!method || !(rules.allowedMethods ?? RECON_METHODS).includes(method)) {
      throw new ReconError("INVALID_RECON_REQUEST", "侦察方式不受剧本允许");
    }
    const resolvedArea = resolveAreaFromInput(state, input, input.seat, side, rules);
    validateAreaWithinBounds(resolvedArea.area, rules.bounds);
    if (
      input.priority !== undefined &&
      (!Number.isInteger(input.priority) || input.priority < 0)
    ) {
      throw new ReconError("INVALID_RECON_REQUEST", "优先级必须为非负整数");
    }
    const constraints = resolveConstraints(input, rules);
    const force = resolveForce(state, input, input.seat, side, rules);
    candidate = {
      id,
      campaignId: input.campaignId,
      turn: input.turn,
      seat: input.seat,
      kind,
      version: input.version ?? 1,
      ...(input.purpose ? { purpose: input.purpose } : {}),
      area: resolvedArea.area,
      ...(resolvedArea.reference ? { intelReference: resolvedArea.reference } : {}),
      method,
      force,
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      constraints,
      feedbackScope: resolveFeedbackScope(input, input.seat, side),
      preparedBy: { ...actor },
      requestedAtHour: input.turn,
    };
  }
  logger?.info("recon.request_prepared", {
    operation: "recon",
    result: "ok",
    campaignId: state.campaignId,
    gameHour: input.turn,
    counts: {
      reconItems: kind === "recon" ? 1 : 0,
      noneDecisions: kind === "none" ? 1 : 0,
      units: candidate.force?.unitIds.length ?? 0,
      airShares: candidate.force?.air.length ?? 0,
      feedbackSeats: candidate.feedbackScope.length,
    },
    debug: { seat: input.seat },
  });
  return candidate;
}

export function confirmReconCandidate(
  candidate: ReconRequestCandidate,
  confirmation: ReconConfirmation,
  logger?: Logger,
): { candidate: ReconRequestCandidate; confirmation: ReconConfirmation } {
  if (confirmation.candidateId !== candidate.id) {
    throw new ReconError("UNKNOWN_CANDIDATE", "侦察确认与候选编号不一致", {
      candidateId: confirmation.candidateId,
      seat: candidate.seat,
    });
  }
  const actor = confirmation.confirmedBy;
  if (actor.role === "ga") {
    throw new ReconError("GA_CANNOT_CONFIRM", "GA 无权确认侦察事项", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  if (
    actor.role !== "dm" ||
    !actor.seat ||
    actor.seat !== candidate.seat ||
    !isSeatId(actor.seat) ||
    confirmation.decision !== "confirm"
  ) {
    throw new ReconError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以明确确认侦察事项", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  logger?.info("recon.request_confirmed", {
    operation: "recon",
    result: "ok",
    campaignId: candidate.campaignId,
    gameHour: candidate.turn,
    counts: { confirmed: 1 },
    debug: { seat: candidate.seat },
  });
  return {
    candidate,
    confirmation: { ...confirmation, confirmedBy: { ...actor } },
  };
}

export { resolveReconRules, RECON_METHODS } from "./request-resolve.js";
export const reconRequest = prepareReconCandidate;

export function requestAreaSummary(area: ReconArea): Record<string, string | number> {
  return areaSummary(area);
}
