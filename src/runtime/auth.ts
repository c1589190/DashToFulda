import { activeSeats, type SeatId } from "../model/types.js";
import { RuntimeError } from "./errors.js";
import type {
  Appointment,
  CampaignWorkFile,
  Delegation,
  Participant,
  Principal,
  RuntimePermission,
  RuntimeRole,
} from "./types.js";

export interface AuthContext {
  roster: readonly SeatId[];
  campaign: CampaignWorkFile;
  participant: Participant;
  appointments: Appointment[];
  roles: Set<RuntimeRole>;
  dmSeats: Set<SeatId>;
  delegations: Delegation[];
  host: boolean;
  gm: boolean;
  has(permission: RuntimePermission, options?: { seat?: SeatId; taskId?: string }): boolean;
  require(permission: RuntimePermission, options?: { seat?: SeatId; taskId?: string }): void;
  canReadSeat(seat: SeatId): boolean;
  canQuerySeat(seat: SeatId): boolean;
  canReadTask(task: { taskId: string; assignedToParticipantId: string }): boolean;
  activeDmParticipantIds(seat: SeatId): string[];
  appointmentFor(role: RuntimeRole, seat?: SeatId): Appointment | undefined;
  delegationFor(permission: RuntimePermission, seat?: SeatId, taskId?: string): Delegation | undefined;
}

const GM_PERMISSIONS: RuntimePermission[] = [
  "context.read",
  "intel.query.any",
  "action.return",
  "report.deliver",
  "inquiry.answer",
  "inquiry.escalate",
  "adjudication.write",
  "trial.run",
  "trial.sign",
];

// 仅由进程内执行器收窄权限，模型参数和 HTTP 请求不能构造此绑定。
const toolScopes = new WeakMap<Principal, ReadonlySet<SeatId>>();

export function restrictToolPrincipal(principal: Principal, seats: ReadonlySet<SeatId>): Principal {
  const scoped = { participantId: principal.participantId };
  const existing = toolScopes.get(principal);
  toolScopes.set(scoped, new Set([...seats].filter(seat => !existing || existing.has(seat))));
  return scoped;
}

export function toolScope(principal: Principal) {
  return toolScopes.get(principal);
}

export function buildAuthContext(
  campaign: CampaignWorkFile,
  participantId: string,
  roster: readonly SeatId[] = activeSeats(),
  scope?: ReadonlySet<SeatId>,
): AuthContext {
  const participant = campaign.participants[participantId];
  if (!participant) {
    throw new RuntimeError("INVALID_CREDENTIAL", "连接身份无效");
  }
  if (participant.status !== "active") {
    throw new RuntimeError("PARTICIPANT_REVOKED", "参与者已被撤权");
  }
  const appointments = campaign.appointments.filter(
    (item) => item.participantId === participantId && item.status === "active" &&
      (item.seat === undefined || roster.includes(item.seat)),
  );
  if (appointments.length === 0) {
    throw new RuntimeError("NO_ACTIVE_APPOINTMENT", "参与者没有有效任职");
  }
  const allRoles = new Set<RuntimeRole>(appointments.map((item) => item.role));
  const globalReader = allRoles.has('host') || allRoles.has('gm');
  if (scope) roster = roster.filter(seat => scope.has(seat));
  const roles = scope ? new Set([...allRoles].filter(role => role !== 'gm' && role !== 'host')) : allRoles;
  const dmSeats = new Set<SeatId>();
  for (const appointment of appointments) {
    if (appointment.role === "dm" && appointment.seat && roster.includes(appointment.seat)) dmSeats.add(appointment.seat);
  }
  const host = roles.has("host");
  const gm = roles.has("gm") || host;
  const delegations =
    roles.has("ga") || roles.has("gm")
      ? campaign.delegations.filter(
          (item) =>
            item.delegateParticipantId === participantId && item.status === "active",
        )
        .map(item => ({ ...item, seats: item.seats.filter(seat => roster.includes(seat)) }))
      : [];

  const delegationFor = (
    permission: RuntimePermission,
    seat?: SeatId,
    taskId?: string,
  ): Delegation | undefined => {
    for (const delegation of delegations) {
      if (!delegation.permissions.includes(permission)) continue;
      if (seat !== undefined && !delegation.seats.includes(seat)) continue;
      if (taskId !== undefined && delegation.taskIds && !delegation.taskIds.includes(taskId)) {
        continue;
      }
      return delegation;
    }
    return undefined;
  };

  const activeDmParticipantIds = (seat: SeatId): string[] =>
    campaign.appointments
      .filter(
        (item) =>
          item.role === "dm" &&
          item.seat === seat &&
          item.status === "active" &&
          campaign.participants[item.participantId]?.status === "active",
      )
      .map((item) => item.participantId);

  const canReadSeat = (seat: SeatId): boolean => {
    if (!roster.includes(seat)) return false;
    if (globalReader) return true;
    if (dmSeats.has(seat)) return true;
    return delegationFor("context.read", seat) !== undefined;
  };

  const canQuerySeat = (seat: SeatId): boolean => {
    if (!roster.includes(seat)) return false;
    if (globalReader) return true;
    if (dmSeats.has(seat)) return true;
    return delegationFor("intel.query.seat", seat) !== undefined;
  };

  const canReadTask = (task: {
    taskId: string;
    assignedToParticipantId: string;
  }): boolean => {
    if (host) return true;
    if (task.assignedToParticipantId === participantId && roles.has("gm")) return true;
    if (delegationFor("adjudication.write", undefined, task.taskId)) return true;
    return false;
  };

  const has = (
    permission: RuntimePermission,
    options: { seat?: SeatId; taskId?: string } = {},
  ): boolean => {
    const { seat, taskId } = options;
    if (seat !== undefined && !roster.includes(seat)) return false;
    if (scope && permission !== 'context.read' && permission !== 'intel.query.seat') return false;
    if (permission === "action.confirm") {
      return seat !== undefined && dmSeats.has(seat);
    }
    if (permission === "action.record") {
      if (seat !== undefined && dmSeats.has(seat)) return true;
      return delegationFor("action.record", seat) !== undefined;
    }
    if (permission === "action.withdraw") {
      if (host) return true;
      if (seat !== undefined && dmSeats.has(seat)) return true;
      return delegationFor("action.withdraw", seat) !== undefined;
    }
    if (permission === "context.read") {
      if (host) return true;
      if (seat !== undefined) return canReadSeat(seat);
      return true;
    }
    if (permission === "intel.query.seat") {
      if (seat !== undefined) return canQuerySeat(seat);
      return false;
    }
    if (permission === "intel.query.any") {
      return host || roles.has("gm");
    }
    if (permission === "adjudication.write") {
      if (host) return true;
      if (!roles.has("gm")) return delegationFor("adjudication.write", seat, taskId) !== undefined;
      if (taskId === undefined) return true;
      const task = taskId; // task scope checked by service against assignment
      return task.length > 0;
    }
    if (permission === "trial.sign") {
      return host || roles.has("gm");
    }
    if (permission === "trial.run") {
      return host || roles.has("gm");
    }
    if (permission === "timeline.manage") return host;
    if (permission === "adjudication.assign") return host;
    if (permission === "round.control") return host;
    if (permission === "round.publish") return host;
    if (permission === "participants.manage") return host;
    if (permission === "delegation.manage") return host;
    if (permission === "action.return") return host || roles.has("gm");
    if (permission === "report.deliver") {
      if (host || roles.has("gm")) return true;
      return delegationFor("report.deliver", seat) !== undefined;
    }
    if (permission === "inquiry.record") {
      if (seat !== undefined && dmSeats.has(seat)) return true;
      return delegationFor("inquiry.record", seat) !== undefined;
    }
    if (permission === "inquiry.answer" || permission === "inquiry.escalate") {
      if (host || roles.has("gm")) return true;
      return delegationFor(permission, seat) !== undefined;
    }
    if (roles.has("gm") && GM_PERMISSIONS.includes(permission)) {
      if (permission === "adjudication.write" && taskId) return true;
      return true;
    }
    if (host) return true;
    return delegationFor(permission, seat, taskId) !== undefined;
  };

  const require = (
    permission: RuntimePermission,
    options: { seat?: SeatId; taskId?: string } = {},
  ): void => {
    if (!has(permission, options)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权执行该操作", {
        permission,
        ...(options.seat ? { seat: options.seat } : {}),
      });
    }
  };

  const appointmentFor = (role: RuntimeRole, seat?: SeatId): Appointment | undefined =>
    campaign.appointments.find(
      (item) =>
        item.participantId === participantId &&
        item.role === role &&
        item.status === "active" &&
        (seat === undefined || item.seat === seat),
    );

  return {
    roster,
    campaign,
    participant,
    appointments,
    roles,
    dmSeats,
    delegations,
    host,
    gm,
    has,
    require,
    canReadSeat,
    canQuerySeat,
    canReadTask,
    activeDmParticipantIds,
    appointmentFor,
    delegationFor,
  };
}
