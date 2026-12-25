import { validateSingleOrder } from "../orders/freeze.js";
import { digestOf } from "../storage/digest.js";
import type { SeatId } from "../model/types.js";
import { isSeatId, seatSide } from "../model/types.js";
import {
  orderCandidateContentDigest,
  prepareCandidate,
  type Actor,
  type OrderAction,
  type OrderCandidate,
  type OrderKind,
  type PublicIntent,
  type ReportCitation,
  type TransferInstruction,
} from "../orders/index.js";
import {
  prepareReconCandidate,
  reconCandidateContentDigest,
  type ReconAreaRequest,
  type ReconConstraintsInput,
  type ReconForceInput,
  type ReconMethod,
} from "../reconnaissance/index.js";
import type { RunContext } from "./core.js";
import { loadOfficialState, requireSeatId } from "./core.js";
import { RuntimeError } from "./errors.js";
import { prepareOrderTactics } from "./order-tactics.js";
import type {
  ActorSnapshot,
  IntakeHistoryEntry,
  IntakeRecord,
  IntakeStage,
  IntakeVersion,
} from "./types.js";
import type { RoundWorkFile } from "./work-types.js";

export interface OrderActionCandidateInput {
  id?: string;
  kind: OrderKind;
  publicIntent?: PublicIntent;
  units: string[];
  text?: string;
  expiresAtHour?: number;
  transfer?: TransferInstruction;
  version?: number;
  airOrders?: OrderCandidate["airOrders"];
  actions?: OrderAction[];
  decisionHour?: number;
  confirmationHour?: number;
  earliestEffectiveHour?: number;
  citedReports?: ReportCitation[];
}

export interface ReconActionCandidateInput {
  id?: string;
  kind?: "recon" | "none";
  purpose?: string;
  area?: ReconAreaRequest;
  locationText?: string;
  method?: ReconMethod;
  force?: ReconForceInput;
  priority?: number;
  constraints?: ReconConstraintsInput;
  feedbackScope?: SeatId[];
  version?: number;
}

export function actorSnapshot(
  ctx: RunContext,
  role: ActorSnapshot["role"],
  seat?: SeatId,
  delegationId?: string,
): ActorSnapshot {
  return {
    participantId: ctx.auth.participant.id,
    actorId: ctx.auth.participant.id,
    role,
    ...(seat ? { seat } : {}),
    ...(role === "dm" ? { appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId } : {}),
    ...(delegationId ? { delegationId } : {}),
  };
}

export function resolveRecorder(ctx: RunContext, seat: SeatId): {
  actor: Actor;
  snapshot: ActorSnapshot;
  delegationId?: string;
} {
  // 既有 action_record 代录路径保持原权限；命令意图链路在 command-intent 中显式解析真实来源。
  if (ctx.auth.dmSeats.has(seat)) {
    const actor: Actor = { id: ctx.auth.participant.id, role: "dm", seat };
    return { actor, snapshot: actorSnapshot(ctx, "dm", seat) };
  }
  const delegation = ctx.auth.delegationFor("action.record", seat);
  if (delegation) {
    const actor: Actor = { id: ctx.auth.participant.id, role: "ga", seat };
    const snapshot = actorSnapshot(ctx, "ga", seat, delegation.delegationId);
    const activeDm = ctx.auth.activeDmParticipantIds(seat)[0];
    if (activeDm) snapshot.sourceParticipantId = activeDm;
    return { actor, snapshot, delegationId: delegation.delegationId };
  }
  throw new RuntimeError("PERMISSION_DENIED", "当前身份无权为该席位代录行动", {
    seat,
  });
}

export function requireRoundPhase(round: RoundWorkFile, stage: IntakeStage): void {
  const expected = stage === "recon" ? "recon_intake" : "orders_intake";
  if (round.phase !== expected) {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前回合阶段不能录入该阶段行动", {
      phase: round.phase,
      expected,
    });
  }
}

export function nextIntakeId(round: RoundWorkFile, stage: IntakeStage, seat: SeatId): string {
  let sequence = round.nextSequence + 1;
  while (true) {
    const id = `${stage}-${seat.replace(":", "-")}-${sequence}`;
    if (!round.intake[id]) {
      round.nextSequence = sequence;
      return id;
    }
    sequence += 1;
  }
}

export function buildOrderCandidate(
  ctx: RunContext,
  round: RoundWorkFile,
  seat: SeatId,
  existing: IntakeRecord | undefined,
  input: OrderActionCandidateInput,
  actor: Actor,
  version: number,
): OrderCandidate {
  const candidateId = existing?.candidateId ?? input.id?.trim();
  const id =
    candidateId ||
    `order-${round.openingHour}-${seat.replace(":", "-")}-${digestOf({
      candidate: input,
      actor,
      version,
    }).slice(0, 8)}`;
  if (existing && input.id && input.id !== existing.candidateId) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "不能修改已登记候选编号");
  }
  if (!existing && round.intake && Object.values(round.intake).some((item) => item.candidateId === id)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "候选编号已存在");
  }
  const preparedInput = {
    id,
    campaignId: ctx.campaign.campaignId,
    turn: round.openingHour,
    seat,
    version,
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.publicIntent !== undefined ? { publicIntent: input.publicIntent } : {}),
    units: input.units ?? [],
    ...(input.airOrders !== undefined ? { airOrders: structuredClone(input.airOrders) } : {}),
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.expiresAtHour !== undefined ? { expiresAtHour: input.expiresAtHour } : {}),
    ...(input.transfer ? { transfer: { ...input.transfer } } : {}),
    ...(input.actions ? { actions: structuredClone(input.actions) } : {}),
    ...(input.decisionHour !== undefined ? { decisionHour: input.decisionHour } : {}),
    ...(input.confirmationHour !== undefined
      ? { confirmationHour: input.confirmationHour }
      : {}),
    ...(input.earliestEffectiveHour !== undefined
      ? { earliestEffectiveHour: input.earliestEffectiveHour }
      : {}),
    ...(input.citedReports ? { citedReports: structuredClone(input.citedReports) } : {}),
  } as Omit<OrderCandidate, "preparedBy">;
  if (preparedInput.kind !== "command" && preparedInput.kind !== "request" && preparedInput.kind !== "hold" && preparedInput.kind !== "transfer") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令类型无效");
  }
  const state = loadOfficialState(ctx.deps.saveDir);
  const candidate = { ...preparedInput, preparedBy: actor };
  validateSingleOrder(candidate, state);
  return prepareCandidate(prepareOrderTactics(ctx, state, candidate), actor, ctx.deps.logger);
}

export function buildReconCandidate(
  ctx: RunContext,
  round: RoundWorkFile,
  seat: SeatId,
  existing: IntakeRecord | undefined,
  input: ReconActionCandidateInput,
  actor: Actor,
  version: number,
): Record<string, unknown> {
  const candidateId = existing?.candidateId ?? input.id?.trim();
  const id =
    candidateId ||
    `recon-${round.openingHour}-${seat.replace(":", "-")}-${digestOf({
      candidate: input,
      actor,
      version,
    }).slice(0, 8)}`;
  if (existing && input.id && input.id !== existing.candidateId) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "不能修改已登记候选编号");
  }
  if (!existing && Object.values(round.intake).some((item) => item.candidateId === id)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "候选编号已存在");
  }
  const state = loadOfficialState(ctx.deps.saveDir);
  const candidate = prepareReconCandidate(
    state,
    {
      id,
      campaignId: ctx.campaign.campaignId,
      turn: round.openingHour,
      seat,
      version,
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
      ...(input.area !== undefined ? { area: input.area } : {}),
      ...(input.locationText !== undefined ? { locationText: input.locationText } : {}),
      ...(input.method !== undefined ? { method: input.method } : {}),
      ...(input.force !== undefined ? { force: input.force } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.constraints !== undefined ? { constraints: input.constraints } : {}),
      ...(input.feedbackScope !== undefined ? { feedbackScope: input.feedbackScope } : {}),
    },
    actor,
    round.reconConfig.rules,
    ctx.deps.logger,
  );
  return candidate as unknown as Record<string, unknown>;
}

export function versionDigest(stage: IntakeStage, candidate: Record<string, unknown>): string {
  if (stage === "orders") {
    return orderCandidateContentDigest(candidate as unknown as OrderCandidate);
  }
  return reconCandidateContentDigest(candidate as never);
}
