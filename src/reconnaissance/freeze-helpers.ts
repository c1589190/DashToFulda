import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import { activeSeats, isSeatId, seatSide, type SeatId, type Side } from "../model/types.js";
import { validateAreaWithinBounds, validateReconArea } from "./geometry.js";
import {
  validateAirCommitments,
  validateForceUnits,
} from "./resources.js";
import {
  ReconError,
  type FrozenReconItem,
  type ReconConfirmation,
  type ReconRequestCandidate,
  type ReconRules,
  type ReconSupportApproval,
  type ReconUnitOccupancy,
} from "./types.js";

export interface FreezeReconInput {
  campaignId: string;
  turn: number;
  candidates: ReconRequestCandidate[];
  confirmations: ReconConfirmation[];
  state: CampaignState;
  deadlineHour: number;
  rules?: ReconRules;
  supportApprovals?: ReconSupportApproval[];
  availableSorties?: Partial<Record<Side, number>>;
}

export function freezeFail(
  error: ReconError,
  input: FreezeReconInput,
  logger: Logger | undefined,
  started: number,
): never {
  logger?.warn("recon.freeze_rejected", {
    operation: "recon",
    result: "rejected",
    campaignId: input.campaignId,
    gameHour: input.turn,
    phase: "recon",
    durationMs: performance.now() - started,
    errorCode: error.code,
    counts: { seatsRequired: activeSeats(input.state.formations).length, officialStateChanged: false },
  });
  throw error;
}

export function validateCandidate(
  candidate: ReconRequestCandidate,
  input: FreezeReconInput,
  rules: ReconRules,
): void {
  if (!candidate || !candidate.id || candidate.campaignId !== input.campaignId) {
    throw new ReconError("CAMPAIGN_MISMATCH", "侦察候选不属于当前战局", {
      candidateId: candidate?.id,
      seat: candidate?.seat,
    });
  }
  if (candidate.turn !== input.turn) {
    throw new ReconError("STALE_ROUND", "侦察候选不是本轮事项", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (!isSeatId(candidate.seat) || candidate.version < 1) {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察候选席位或版本无效", {
      candidateId: candidate.id,
    });
  }
  if (candidate.kind === "none") return;
  if (candidate.kind !== "recon") {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察候选类型无效", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (!candidate.area || !candidate.method || !candidate.force || !candidate.constraints) {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察候选缺少区域、方式、力量或时限", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  validateReconArea(candidate.area, "侦察区域");
  validateAreaWithinBounds(candidate.area, rules.bounds);
  if (!(rules.allowedMethods ?? ["point-observation", "ground-recon", "air-recon", "electronic-recon", "battle-damage", "encounter"]).includes(candidate.method)) {
    throw new ReconError("INVALID_RECON_REQUEST", "侦察方式不受剧本允许", {
      candidateId: candidate.id,
    });
  }
  const constraints = candidate.constraints;
  if (
    !Number.isFinite(constraints.startHour) ||
    !Number.isFinite(constraints.endHour) ||
    constraints.startHour < input.turn ||
    constraints.endHour <= constraints.startHour ||
    constraints.endHour > input.turn + 8
  ) {
    throw new ReconError("INVALID_TIME_WINDOW", "侦察时段超出本轮允许范围", {
      candidateId: candidate.id,
    });
  }
  if (constraints.endHour > input.turn + 4 && !constraints.allowCrossRound) {
    throw new ReconError("INVALID_TIME_WINDOW", "跨轮任务需要显式允许", {
      candidateId: candidate.id,
    });
  }
  const side = seatSide(candidate.seat);
  validateForceUnits(
    input.state,
    candidate.seat,
    side,
    candidate.force.unitIds,
    candidate.force.supportFromSeat,
  );
  validateAirCommitments(input.state, side, candidate.force.air);
  if (candidate.priority !== undefined && (!Number.isInteger(candidate.priority) || candidate.priority < 0)) {
    throw new ReconError("INVALID_RECON_REQUEST", "优先级无效", { candidateId: candidate.id });
  }
  for (const seat of candidate.feedbackScope) {
    if (!isSeatId(seat) || seatSide(seat) !== side) {
      throw new ReconError("INVALID_RECON_REQUEST", "反馈范围无效", { candidateId: candidate.id });
    }
  }
}

export function resolveApproval(
  candidate: ReconRequestCandidate,
  approvals: ReconSupportApproval[],
): { approved: boolean; approvedBy?: FrozenReconItem["force"]["approvedBy"] } {
  const supportSeat = candidate.force?.supportFromSeat;
  if (!supportSeat) return { approved: false };
  const approval = approvals.find((item) => item.requestId === candidate.id);
  if (!approval) return { approved: false };
  const actor = approval.approvedBy;
  const authorized =
    actor &&
    ((actor.role === "gm" && actor.id) ||
      (actor.role === "dm" && actor.seat === supportSeat && actor.id));
  if (!authorized) {
    throw new ReconError("ORDER_UNAUTHORIZED", "支援批准人无权分配该席位力量", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  return { approved: true, approvedBy: { ...actor } };
}

export function ongoingOccupancy(state: CampaignState, openingHour: number): ReconUnitOccupancy[] {
  const output: ReconUnitOccupancy[] = [];
  for (const task of state.recon?.ongoingTasks ?? []) {
    if (task.expiresAtHour <= openingHour) continue;
    const startHour = Math.max(openingHour, task.item.constraints.startHour);
    const endHour = task.item.constraints.endHour;
    if (endHour <= startHour) continue;
    for (const unitId of task.item.force.unitIds) {
      output.push({
        taskId: task.taskId,
        side: task.side,
        seat: task.seat,
        unitId,
        startHour,
        endHour,
      });
    }
  }
  return output;
}
