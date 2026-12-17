import type { Logger } from "../logging/logger.js";
import { isSeatId } from "../model/types.js";
import {
  OrderError,
  type Actor,
  type ConfirmedOrder,
  type OrderCandidate,
  type OrderConfirmation,
} from "./types.js";

export function prepareCandidate(
  candidate: Omit<OrderCandidate, "preparedBy">,
  actor: Actor,
  logger?: Logger,
): OrderCandidate {
  if (actor.role !== "ga" && actor.role !== "dm") {
    throw new OrderError("INVALID_ACTOR", "只有 GA 或 DM 可以准备候选");
  }
  if (!actor.seat || !isSeatId(actor.seat) || actor.seat !== candidate.seat) {
    throw new OrderError("INVALID_ACTOR", "候选准备的席位与操作者不一致", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  const prepared: OrderCandidate = { ...candidate, preparedBy: { ...actor } };
  logger?.info("orders.candidate_prepared", {
    operation: "orders",
    result: "ok",
    campaignId: candidate.campaignId,
    gameHour: candidate.turn,
    counts: { units: candidate.units.length, kind: candidate.kind },
  });
  return prepared;
}

export function confirmCandidate(
  candidate: OrderCandidate,
  confirmation: OrderConfirmation,
  logger?: Logger,
): ConfirmedOrder {
  if (confirmation.candidateId !== candidate.id) {
    throw new OrderError("UNKNOWN_CANDIDATE", "确认记录与候选编号不一致", {
      candidateId: confirmation.candidateId,
    });
  }
  const actor = confirmation.confirmedBy;
  if (actor.role === "ga") {
    throw new OrderError("GA_CANNOT_CONFIRM", "GA 无权确认命令", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  if (
    actor.role !== "dm" ||
    !actor.seat ||
    actor.seat !== candidate.seat ||
    !isSeatId(actor.seat)
  ) {
    throw new OrderError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以确认命令", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  if (confirmation.decision !== "confirm") {
    throw new OrderError("UNAUTHORIZED_CONFIRMATION", "确认记录必须为明确确认", {
      seat: candidate.seat,
      candidateId: candidate.id,
    });
  }
  logger?.info("orders.confirmed", {
    operation: "orders",
    result: "ok",
    campaignId: candidate.campaignId,
    gameHour: candidate.turn,
    counts: { seatConfirmed: 1 },
  });
  return { candidate, confirmation: { ...confirmation, confirmedBy: { ...actor } } };
}
