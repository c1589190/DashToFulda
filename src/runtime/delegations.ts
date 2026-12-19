import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { Delegation, RuntimePermission } from "./types.js";
import { GA_DELEGABLE_PERMISSIONS, DEFAULT_GA_DELEGATION_PERMISSIONS } from "./types.js";

export interface GrantDelegationInput {
  operationId: string;
  expectedVersion?: number;
  delegateParticipantId: string;
  seats: SeatId[];
  permissions?: RuntimePermission[];
  taskIds?: string[];
  note?: string;
}

export function grantDelegation(ctx: RunContext, input: GrantDelegationInput) {
  ctx.auth.require("delegation.manage");
  const campaign = ctx.campaign;
  const delegate = campaign.participants[input.delegateParticipantId];
  if (!delegate || delegate.status !== "active") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "委托对象不存在或已撤权");
  }
  const hasGaOrGm = campaign.appointments.some(
    (item) =>
      item.participantId === input.delegateParticipantId &&
      item.status === "active" &&
      (item.role === "ga" || item.role === "gm"),
  );
  if (!hasGaOrGm) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "只能向在任 GA 或 GM 授予委托");
  }
  const seats = [...new Set(input.seats.map((seat) => requireSeatId(seat, ctx.auth.roster)))];
  if (seats.length === 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "委托必须指定席位范围");
  }
  const permissions = [...new Set(input.permissions ?? DEFAULT_GA_DELEGATION_PERMISSIONS)];
  for (const permission of permissions) {
    if (!GA_DELEGABLE_PERMISSIONS.includes(permission)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "该权限不能委托", { permission });
    }
  }
  const now = ctx.deps.now();
  const sequence = campaign.nextSequence + 1;
  campaign.nextSequence = sequence;
  const delegation: Delegation = {
    delegationId: `delegation-${sequence}`,
    delegateParticipantId: input.delegateParticipantId,
    grantedBy: ctx.auth.participant.id,
    seats,
    permissions,
    ...(input.taskIds ? { taskIds: [...new Set(input.taskIds)] } : {}),
    status: "active",
    createdAt: now,
    ...(input.note ? { note: input.note } : {}),
  };
  campaign.delegations.push(delegation);
  return {
    delegation,
    counts: { delegations: campaign.delegations.length, seats: seats.length },
  };
}

export function revokeDelegation(
  ctx: RunContext,
  input: { operationId: string; expectedVersion?: number; delegationId: string; reason?: string },
) {
  ctx.auth.require("delegation.manage");
  const delegation = ctx.campaign.delegations.find(
    (item) => item.delegationId === input.delegationId,
  );
  if (!delegation) throw new RuntimeError("INVALID_RUNTIME_INPUT", "委托记录不存在");
  if (delegation.status === "active") {
    delegation.status = "revoked";
    delegation.revokedAt = ctx.deps.now();
    delegation.revokedBy = ctx.auth.participant.id;
    if (input.reason) delegation.revokeReason = input.reason;
  }
  return {
    delegationId: delegation.delegationId,
    revoked: true,
    counts: { delegationsRevoked: 1 },
  };
}
