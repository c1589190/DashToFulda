import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import type { SeatId } from "../model/types.js";
import { PUBLIC_INTENTS } from "./types.js";
import { isSeatId, SEAT_IDS, seatRegion, seatSide } from "../model/types.js";
import type { CommandAssignments } from "../formations/assignment.js";
import { canCommand } from "../formations/assignment.js";
import type { FormationTree } from "../formations/tree.js";
import { validateFormationTree } from "../formations/tree.js";
import { digestOf } from "../storage/digest.js";
import {
  OrderError,
  type FrozenOrders,
  type FrozenSeatDecision,
  type OrderCandidate,
  type OrderConfirmation,
} from "./types.js";

export interface FreezeInput {
  campaignId: string;
  /** 本轮期初正式时钟，用于拒绝过期命令。 */
  turn: number;
  candidates: OrderCandidate[];
  confirmations: OrderConfirmation[];
  tree: FormationTree;
  assignments: CommandAssignments;
  /** 正式命令绑定已发布的前置侦察版本。 */
  reconDigest?: string;
}

function validateCandidateBase(candidate: OrderCandidate, input: FreezeInput): void {
  if (!candidate.id || candidate.campaignId !== input.campaignId) {
    throw new OrderError("CAMPAIGN_MISMATCH", "候选命令不属于当前战局", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (candidate.turn !== input.turn) {
    throw new OrderError("STALE_ROUND", "候选命令不是本轮命令", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (candidate.expiresAtHour !== undefined && candidate.expiresAtHour <= input.turn) {
    throw new OrderError("ORDER_EXPIRED", "命令已过期", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (!["command", "request", "hold", "transfer"].includes(candidate.kind)) {
    throw new OrderError("INVALID_ORDER", "未知命令类型", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
  if (!isSeatId(candidate.seat)) {
    throw new OrderError("INVALID_ORDER", "命令席位无效", {
      candidateId: candidate.id,
    });
  }
  if (candidate.kind === "hold" && candidate.units.length > 0) {
    throw new OrderError("HOLD_WITH_UNITS", "维持现状不能附带受令单位", {
      candidateId: candidate.id,
      seat: candidate.seat,
    });
  }
}

function validateAuthority(decision: FrozenSeatDecision, input: FreezeInput, nodes: Map<string, unknown>): void {
  if (decision.kind === "hold") return;
  if (decision.units.length === 0 && decision.kind !== "transfer") {
    throw new OrderError("INVALID_ORDER", "命令缺少受令单位", {
      seat: decision.seat,
      candidateId: decision.candidateId,
    });
  }
  for (const unit of decision.units) {
    if (!nodes.has(unit)) {
      throw new OrderError("UNKNOWN_UNIT", `命令引用未知单位：${unit}`, {
        seat: decision.seat,
        candidateId: decision.candidateId,
      });
    }
    if (!canCommand(input.tree, input.assignments, decision.seat, unit)) {
      throw new OrderError("ORDER_UNAUTHORIZED", "该席位无权指挥目标单位", {
        seat: decision.seat,
        candidateId: decision.candidateId,
      });
    }
  }
  if (decision.kind === "transfer") {
    if (seatRegion(decision.seat) !== "hq") {
      throw new OrderError("TRANSFER_FORBIDDEN", "只有总部席可以下达临时调拨", {
        seat: decision.seat,
        candidateId: decision.candidateId,
      });
    }
    const transfer = decision.transfer;
    if (!transfer || !nodes.has(transfer.nodeId)) {
      throw new OrderError("TRANSFER_FORBIDDEN", "调拨目标节点不存在", {
        seat: decision.seat,
        candidateId: decision.candidateId,
      });
    }
    if (!isSeatId(transfer.toSeat) || seatSide(transfer.toSeat) !== seatSide(decision.seat)) {
      throw new OrderError("TRANSFER_FORBIDDEN", "调拨只能在同阵营指挥席之间进行", {
        seat: decision.seat,
        candidateId: decision.candidateId,
      });
    }
  }
}

function rejectWithLog(error: OrderError, input: FreezeInput, logger: Logger | undefined, started: number): never {
  logger?.warn("orders.freeze_rejected", {
    operation: "orders",
    result: "rejected",
    campaignId: input.campaignId,
    gameHour: input.turn,
    durationMs: performance.now() - started,
    errorCode: error.code,
    counts: {
      seatsRequired: SEAT_IDS.length,
      officialStateChanged: false,
    },
  });
  throw error;
}

export function freezeOrders(input: FreezeInput, logger?: Logger): FrozenOrders {
  const started = performance.now();
  try {
    if (!input.campaignId || !Number.isFinite(input.turn)) {
      throw new OrderError("INVALID_ORDER", "冻结输入缺少战局号或时钟");
    }
    const nodes = validateFormationTree(input.tree);
    const candidateById = new Map<string, OrderCandidate>();
    for (const candidate of input.candidates) {
      if (candidateById.has(candidate.id)) {
        throw new OrderError("DUPLICATE_CANDIDATE", "候选编号重复", {
          candidateId: candidate.id,
        });
      }
      validateCandidateBase(candidate, input);
      candidateById.set(candidate.id, candidate);
    }

    const confirmedBySeat = new Map<SeatId, FrozenSeatDecision>();
    for (const confirmation of input.confirmations) {
      const candidate = candidateById.get(confirmation.candidateId);
      if (!candidate) {
        throw new OrderError("UNKNOWN_CANDIDATE", "确认记录引用未知候选", {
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
      if (actor.role !== "dm" || !actor.seat || actor.seat !== candidate.seat || !isSeatId(actor.seat)) {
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
      if (confirmedBySeat.has(candidate.seat)) {
        throw new OrderError("MULTIPLE_CONFIRMED_ORDERS", "同一席位存在多张已确认命令", {
          seat: candidate.seat,
        });
      }
      const decision: FrozenSeatDecision = {
        seat: candidate.seat,
        candidateId: candidate.id,
        kind: candidate.kind,
        ...(candidate.kind === "command" &&
        candidate.publicIntent &&
        PUBLIC_INTENTS.includes(candidate.publicIntent)
          ? { publicIntent: candidate.publicIntent }
          : {}),
        units: [...candidate.units],
        confirmedBy: { id: actor.id, role: "dm", seat: actor.seat },
        ...(candidate.text !== undefined ? { text: candidate.text } : {}),
        ...(candidate.transfer ? { transfer: { ...candidate.transfer } } : {}),
      };
      validateAuthority(decision, input, nodes);
      confirmedBySeat.set(candidate.seat, decision);
    }

    const missing: SeatId[] = [];
    const unconfirmed: SeatId[] = [];
    for (const seat of SEAT_IDS) {
      if (confirmedBySeat.has(seat)) continue;
      const hasCandidate = input.candidates.some((candidate) => candidate.seat === seat);
      (hasCandidate ? unconfirmed : missing).push(seat);
    }
    if (unconfirmed.length > 0) {
      throw new OrderError("SEAT_UNCONFIRMED", "存在只有 GA 候选或尚未获 DM 确认的席位", {
        seat: unconfirmed[0],
      });
    }
    if (missing.length > 0) {
      throw new OrderError("MISSING_SEAT_DECISION", "存在尚未提交的指挥席", {
        seat: missing[0],
      });
    }

    const decisions = {} as Record<SeatId, FrozenSeatDecision>;
    for (const seat of SEAT_IDS) {
      const decision = confirmedBySeat.get(seat);
      if (!decision) {
        throw new OrderError("MISSING_SEAT_DECISION", "冻结时缺少席位决定", { seat });
      }
      decisions[seat] = decision;
    }
    const payload = {
      campaignId: input.campaignId,
      turn: input.turn,
      decisions,
      ...(input.reconDigest ? { reconDigest: input.reconDigest } : {}),
    };
    const frozen: FrozenOrders = { ...payload, digest: digestOf(payload) };
    deepFreeze(frozen);
    const counts: Record<string, number> = { seats: SEAT_IDS.length, hold: 0, command: 0 };
    for (const decision of Object.values(decisions)) {
      counts[decision.kind] = (counts[decision.kind] ?? 0) + 1;
    }
    logger?.info("orders.frozen", {
      operation: "orders",
      result: "ok",
      campaignId: input.campaignId,
      gameHour: input.turn,
      durationMs: performance.now() - started,
      counts,
    });
    return frozen;
  } catch (error) {
    if (error instanceof OrderError) {
      return rejectWithLog(error, input, logger, started);
    }
    const safe = new OrderError("INVALID_ORDER", "冻结输入无效");
    return rejectWithLog(safe, input, logger, started);
  }
}

export function verifyFrozenOrders(frozen: FrozenOrders): void {
  const payload = {
    campaignId: frozen.campaignId,
    turn: frozen.turn,
    decisions: frozen.decisions,
    ...(frozen.reconDigest ? { reconDigest: frozen.reconDigest } : {}),
  };
  if (digestOf(payload) !== frozen.digest) {
    throw new OrderError("FROZEN_ORDERS_MODIFIED", "冻结原令摘要不一致");
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}
