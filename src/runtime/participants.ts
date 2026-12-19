import type { SeatId } from "../model/types.js";
import { isSeatId } from "../model/types.js";
import { generateCredential, credentialHash } from "./credentials.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { RuntimeError } from "./errors.js";
import { GA_DELEGABLE_PERMISSIONS, DEFAULT_GA_DELEGATION_PERMISSIONS } from "./types.js";
import type {
  Appointment,
  Delegation,
  Participant,
  RuntimePermission,
  RuntimeRole,
} from "./types.js";

function nextId(ctx: RunContext, prefix: string): { id: string; sequence: number } {
  const sequence = ctx.campaign.nextSequence + 1;
  return { id: `${prefix}-${sequence}`, sequence };
}

export interface AssignParticipantInput {
  operationId: string;
  expectedVersion?: number;
  participantId?: string;
  displayName: string;
  kind: "human" | "agent";
  role: RuntimeRole;
  seat?: SeatId;
  credential?: string;
  rotateCredential?: boolean;
  note?: string;
  delegation?: {
    seats?: SeatId[];
    permissions?: RuntimePermission[];
    note?: string;
  };
}

export function participantAssign(ctx: RunContext, input: AssignParticipantInput) {
  ctx.auth.require("participants.manage");
  if (input.role !== "host" && input.role !== "gm" && input.role !== "ga" && input.role !== "dm") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "任职角色无效");
  }
  if (input.role === "dm") {
    if (!input.seat || !isSeatId(input.seat) || !ctx.auth.roster.includes(input.seat)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "DM 任职必须指定有效席位");
    }
  } else if (input.seat !== undefined) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "除 DM 外任职不能绑定玩家席位");
  }
  if (typeof input.displayName !== "string" || !input.displayName.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "参与者缺少显示名称");
  }
  if (input.kind !== "human" && input.kind !== "agent") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "参与者类型无效");
  }
  const now = ctx.deps.now();
  const campaign = ctx.campaign;
  let sequence = campaign.nextSequence;
  let participantId = input.participantId?.trim();
  if (!participantId) {
    const generated = nextId(ctx, "participant");
    participantId = generated.id;
    sequence = generated.sequence;
  }
  const existing = campaign.participants[participantId];
  let participant: Participant;
  let credential: string | undefined;
  if (!existing) {
    credential = input.credential?.trim() || generateCredential();
    if (credential.length < 8) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "连接凭据长度不足");
    }
    participant = {
      id: participantId,
      displayName: input.displayName.trim(),
      kind: input.kind,
      status: "active",
      credentialHash: credentialHash(credential),
      credentialIssuedAt: now,
      createdAt: now,
    };
    campaign.participants[participantId] = participant;
  } else {
    if (existing.status !== "active") {
      throw new RuntimeError("PARTICIPANT_REVOKED", "参与者已被撤权，不能直接重新任职");
    }
    participant = {
      ...existing,
      displayName: input.displayName.trim(),
      kind: input.kind,
    };
    if (input.rotateCredential) {
      credential = input.credential?.trim() || generateCredential();
      if (credential.length < 8) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "连接凭据长度不足");
      }
      participant.credentialHash = credentialHash(credential);
      participant.credentialIssuedAt = now;
    }
    campaign.participants[participantId] = participant;
  }

  if (credential && Object.values(campaign.participants).some(
    (other) => other.id !== participantId && other.credentialHash === participant.credentialHash,
  )) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "连接凭据已绑定其他参与者");
  }
  const appointmentSequence = sequence + 1;
  sequence = appointmentSequence;
  const appointmentId = `appointment-${appointmentSequence}`;
  let replacedAppointmentId: string | undefined;
  if (input.role === "dm" && input.seat) {
    const seat = input.seat;
    for (let i = 0; i < campaign.appointments.length; i += 1) {
      const item = campaign.appointments[i]!;
      if (item.role === "dm" && item.seat === seat && item.status === "active") {
        campaign.appointments[i] = {
          ...item,
          status: "revoked",
          revokedAt: now,
          revokedBy: ctx.auth.participant.id,
          replacedAppointmentId: appointmentId,
          revokeReason: "被新的任职替换",
        };
        replacedAppointmentId = item.appointmentId;
      }
    }
  }
  const appointment: Appointment = {
    appointmentId,
    participantId,
    role: input.role,
    ...(input.seat ? { seat: input.seat } : {}),
    status: "active",
    assignedAt: now,
    assignedBy: ctx.auth.participant.id,
    ...(input.note ? { note: input.note } : {}),
  };
  campaign.appointments.push(appointment);

  let delegation: Delegation | undefined;
  if (input.delegation) {
    if (input.role !== "ga") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "只有 GA 任职可附带委托");
    }
    const seats = (input.delegation.seats ?? []).map((item) => requireSeatId(item, ctx.auth.roster));
    if (seats.length === 0) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "GA 委托必须指定服务席位");
    }
    const requested = input.delegation.permissions ?? [...DEFAULT_GA_DELEGATION_PERMISSIONS];
    for (const permission of requested) {
      if (!GA_DELEGABLE_PERMISSIONS.includes(permission)) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "该权限不能委托给 GA", {
          permission,
        });
      }
    }
    const delegationSequence = sequence + 1;
    sequence = delegationSequence;
    delegation = {
      delegationId: `delegation-${delegationSequence}`,
      delegateParticipantId: participantId,
      grantedBy: ctx.auth.participant.id,
      seats,
      permissions: [...new Set(requested)],
      status: "active",
      createdAt: now,
      ...(input.delegation.note ? { note: input.delegation.note } : {}),
    };
    campaign.delegations.push(delegation);
  }
  campaign.nextSequence = sequence;

  return {
    participant: {
      id: participant.id,
      displayName: participant.displayName,
      kind: participant.kind,
      status: participant.status,
    },
    appointment,
    ...(replacedAppointmentId ? { replacedAppointmentId } : {}),
    ...(delegation ? { delegation } : {}),
    ...(credential ? { credential } : {}),
    counts: { participants: Object.keys(campaign.participants).length, appointments: campaign.appointments.length },
  };
}

export interface RevokeParticipantInput {
  operationId: string;
  expectedVersion?: number;
  participantId: string;
  appointmentId?: string;
  delegationId?: string;
  reason?: string;
}

export function participantRevoke(ctx: RunContext, input: RevokeParticipantInput) {
  ctx.auth.require("participants.manage");
  const now = ctx.deps.now();
  const campaign = ctx.campaign;
  if (input.delegationId) {
    const delegation = campaign.delegations.find((item) => item.delegationId === input.delegationId);
    if (!delegation || delegation.delegateParticipantId !== input.participantId) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "委托记录不存在");
    }
    if (delegation.status === "active") {
      delegation.status = "revoked";
      delegation.revokedAt = now;
      delegation.revokedBy = ctx.auth.participant.id;
      if (input.reason) delegation.revokeReason = input.reason;
    }
    return {
      participantId: input.participantId,
      delegationId: delegation.delegationId,
      revoked: true,
      counts: { delegationsRevoked: 1 },
    };
  }
  if (input.appointmentId) {
    const appointment = campaign.appointments.find(
      (item) => item.appointmentId === input.appointmentId && item.participantId === input.participantId,
    );
    if (!appointment) throw new RuntimeError("INVALID_RUNTIME_INPUT", "任职记录不存在");
    if (appointment.status === "active") {
      appointment.status = "revoked";
      appointment.revokedAt = now;
      appointment.revokedBy = ctx.auth.participant.id;
      if (input.reason) appointment.revokeReason = input.reason;
    }
    return {
      participantId: input.participantId,
      appointmentId: appointment.appointmentId,
      revoked: true,
      counts: { appointmentsRevoked: 1 },
    };
  }
  const participant = campaign.participants[input.participantId];
  if (!participant) throw new RuntimeError("INVALID_RUNTIME_INPUT", "参与者不存在");
  if (participant.status !== "revoked") {
    participant.status = "revoked";
    participant.revokedAt = now;
    participant.credentialHash = "";
  }
  let appointmentsRevoked = 0;
  for (const appointment of campaign.appointments) {
    if (appointment.participantId === input.participantId && appointment.status === "active") {
      appointment.status = "revoked";
      appointment.revokedAt = now;
      appointment.revokedBy = ctx.auth.participant.id;
      if (input.reason) appointment.revokeReason = input.reason;
      appointmentsRevoked += 1;
    }
  }
  let delegationsRevoked = 0;
  for (const delegation of campaign.delegations) {
    if (delegation.delegateParticipantId === input.participantId && delegation.status === "active") {
      delegation.status = "revoked";
      delegation.revokedAt = now;
      delegation.revokedBy = ctx.auth.participant.id;
      if (input.reason) delegation.revokeReason = input.reason;
      delegationsRevoked += 1;
    }
  }
  return {
    participantId: participant.id,
    revoked: true,
    counts: { participantsRevoked: 1, appointmentsRevoked, delegationsRevoked },
  };
}
