import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { activeSeats, isSeatId, seatSide, type SeatId, type Side } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { reconCandidateContentDigest } from "./digest.js";
import { resolveReconRules } from "./request.js";
import { commitmentsFromItems } from "./resources.js";
import {
  freezeFail,
  ongoingOccupancy,
  resolveApproval,
  validateCandidate,
  type FreezeReconInput,
} from "./freeze-helpers.js";
import {
  ReconError,
  type FrozenReconItem,
  type FrozenReconOrders,
  type FrozenSeatReconDecision,
  type ReconConfirmation,
  type ReconRequestCandidate,
  type ReconSupportApproval,
  type ReconRules,
} from "./types.js";

export type { FreezeReconInput } from "./freeze-helpers.js";

export function freezeReconOrders(
  input: FreezeReconInput,
  logger?: Logger,
): FrozenReconOrders {
  const started = performance.now();
  try {
    if (!input.campaignId || !Number.isFinite(input.turn)) {
      throw new ReconError("INVALID_RECON_REQUEST", "冻结输入缺少战局号或时钟");
    }
    if (
      !Number.isFinite(input.deadlineHour) ||
      input.deadlineHour < input.turn ||
      input.deadlineHour > input.turn + 4
    ) {
      throw new ReconError("MISSING_RECON_RULES", "侦察截止时刻必须在本轮四小时内明确");
    }
    const rules = resolveReconRules(input.rules);
    const candidateById = new Map<string, ReconRequestCandidate>();
    for (const candidate of input.candidates) {
      if (candidateById.has(candidate.id)) {
        throw new ReconError("DUPLICATE_CANDIDATE", "侦察候选编号重复", {
          candidateId: candidate.id,
        });
      }
      validateCandidate(candidate, input, rules);
      candidateById.set(candidate.id, candidate);
    }
    const confirmed = new Map<string, { candidate: ReconRequestCandidate; confirmedBy: { id: string; role: "dm"; seat: SeatId } }>();
    for (const confirmation of input.confirmations) {
      const candidate = candidateById.get(confirmation.candidateId);
      if (!candidate) {
        throw new ReconError("UNKNOWN_CANDIDATE", "确认引用未知侦察候选", {
          candidateId: confirmation.candidateId,
        });
      }
      if (confirmed.has(candidate.id)) {
        throw new ReconError("INVALID_RECON_REQUEST", "同一侦察候选被重复确认", {
          candidateId: candidate.id,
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
        throw new ReconError("UNAUTHORIZED_CONFIRMATION", "只有本席 DM 可以确认侦察事项", {
          seat: candidate.seat,
          candidateId: candidate.id,
        });
      }
      if (
        confirmation.candidateVersion !== undefined &&
        confirmation.candidateVersion !== candidate.version
      ) {
        throw new ReconError("STALE_CONFIRMATION", "确认引用的侦察候选版本已过期", {
          seat: candidate.seat,
          candidateId: candidate.id,
        });
      }
      if (
        confirmation.contentDigest !== undefined &&
        confirmation.contentDigest !== reconCandidateContentDigest(candidate)
      ) {
        throw new ReconError("STALE_CONFIRMATION", "确认绑定的侦察内容已改变", {
          seat: candidate.seat,
          candidateId: candidate.id,
        });
      }
      confirmed.set(candidate.id, {
        candidate,
        confirmedBy: { id: actor.id, role: "dm", seat: actor.seat },
      });
    }
    const bySeat = new Map<SeatId, ReconRequestCandidate[]>();
    for (const item of confirmed.values()) {
      const list = bySeat.get(item.candidate.seat) ?? [];
      list.push(item.candidate);
      bySeat.set(item.candidate.seat, list);
    }
    const seats = activeSeats(input.state.formations);
    for (const seat of seats) {
      if (!bySeat.has(seat)) {
        const hasCandidate = input.candidates.some((item) => item.seat === seat);
        throw new ReconError(
          hasCandidate ? "SEAT_UNCONFIRMED" : "MISSING_SEAT_DECISION",
          hasCandidate ? "存在只有 GA 候选或尚未确认的侦察席位" : "存在尚未提交侦察决定的指挥席",
          { seat },
        );
      }
      const items = bySeat.get(seat)!;
      const hasNone = items.some((item) => item.kind === "none");
      const hasRecon = items.some((item) => item.kind === "recon");
      if (hasNone && (hasRecon || items.length > 1)) {
        throw new ReconError("CONFLICTING_SEAT_DECISION", "同一席位不能同时声明不侦察和其他事项", {
          seat,
        });
      }
    }
    const frozenItems: Record<string, FrozenReconItem> = {};
    const decisions = {} as Record<SeatId, FrozenSeatReconDecision>;
    for (const seat of seats) {
      const candidates = bySeat.get(seat)!;
      const itemIds: string[] = [];
      for (const candidate of candidates) {
        const approval = resolveApproval(candidate, input.supportApprovals ?? []);
        const force = candidate.force
          ? {
              unitIds: [...candidate.force.unitIds],
              air: candidate.force.air.map((item) => ({ ...item })),
              ...(candidate.force.supportFromSeat
                ? { supportFromSeat: candidate.force.supportFromSeat }
                : {}),
              supportApproved: approval.approved,
              ...(approval.approvedBy ? { approvedBy: approval.approvedBy } : {}),
              ...(candidate.force.capability ? { capability: candidate.force.capability } : {}),
              ...(candidate.force.note ? { note: candidate.force.note } : {}),
            }
          : { unitIds: [], air: [], supportApproved: false };
        const constraints =
          candidate.constraints ?? {
            startHour: input.turn,
            endHour: input.turn + 4,
            returnRequired: false,
            allowCrossDeadline: false,
            allowCrossRound: false,
          };
        const item: FrozenReconItem = {
          id: candidate.id,
          seat,
          side: seatSide(seat),
          kind: candidate.kind,
          ...(candidate.purpose ? { purpose: candidate.purpose } : {}),
          ...(candidate.area ? { area: structuredClone(candidate.area) } : {}),
          ...(candidate.intelReference
            ? { intelReference: structuredClone(candidate.intelReference) }
            : {}),
          ...(candidate.method ? { method: candidate.method } : {}),
          force,
          ...(candidate.priority !== undefined ? { priority: candidate.priority } : {}),
          constraints: { ...constraints },
          feedbackScope: [...candidate.feedbackScope],
        };
        frozenItems[item.id] = item;
        itemIds.push(item.id);
      }
      const first = candidates[0]!;
      decisions[seat] = {
        seat,
        kind: first.kind,
        itemIds,
        confirmedBy: confirmed.get(first.id)!.confirmedBy,
      };
    }
    commitmentsFromItems(input.state, Object.values(frozenItems), {
      ...(input.availableSorties ? { availableSorties: input.availableSorties } : {}),
      existingOccupancy: ongoingOccupancy(input.state, input.turn),
    });
    const payload = { campaignId: input.campaignId, turn: input.turn, decisions, items: frozenItems };
    const frozen: FrozenReconOrders = { ...payload, digest: digestOf(payload) };
    deepFreeze(frozen);
    const counts = { seats: seats.length, decisions: 0, none: 0, supportPending: 0 };
    counts.decisions = Object.values(frozenItems).filter((item) => item.kind === "recon").length;
    counts.none = Object.values(frozenItems).filter((item) => item.kind === "none").length;
    counts.supportPending = Object.values(frozenItems).filter(
      (item) => item.force.supportFromSeat && !item.force.supportApproved,
    ).length;
    logger?.info("recon.frozen", {
      operation: "recon",
      result: "ok",
      campaignId: input.campaignId,
      gameHour: input.turn,
      phase: "recon",
      durationMs: performance.now() - started,
      counts,
    });
    return frozen;
  } catch (error) {
    const safe =
      error instanceof ReconError
        ? error
        : new ReconError("INVALID_RECON_REQUEST", "冻结输入无效");
    return freezeFail(safe, input, logger, started);
  }
}

export function verifyFrozenReconOrders(frozen: FrozenReconOrders): void {
  const payload = {
    campaignId: frozen.campaignId,
    turn: frozen.turn,
    decisions: frozen.decisions,
    items: frozen.items,
  };
  if (digestOf(payload) !== frozen.digest) {
    throw new ReconError("FROZEN_RECON_MODIFIED", "冻结侦察原令摘要不一致");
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
