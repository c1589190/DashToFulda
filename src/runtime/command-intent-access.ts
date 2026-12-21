import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import type { AuthContext } from "./auth.js";
import type { Actor } from "../orders/types.js";
import { actorSnapshot } from "./intake-build.js";
import { RuntimeError } from "./errors.js";
import type { ActorSnapshot, IntakeStage } from "./types.js";
import type {
  CommandIntentDecisionSource,
  CommandIntentSource,
  CommandIntentSubmitter,
} from "./command-intent-types.js";
import type { IntakeRecorder } from "./intake-record.js";

/** 写授权：读取权限与代录权限分别判断，不能互相替代。 */
export function canSubmitCommandIntent(auth: AuthContext, seat: SeatId): boolean {
  if (!auth.roster.includes(seat)) return false;
  if (auth.host || auth.roles.has("gm") || auth.dmSeats.has(seat)) return true;
  return auth.delegationFor("action.record", seat) !== undefined;
}

/** 读授权：仅 context.read 委托或本席 DM / GM / 主推可读。 */
export function canReadCommandIntent(auth: AuthContext, seat: SeatId): boolean {
  return auth.canReadSeat(seat);
}


export function readableCommandIntentSeats(auth: AuthContext): SeatId[] {
  return [...auth.roster].filter((seat) => canReadCommandIntent(auth, seat)).sort();
}

export function canConfirmCommandIntent(auth: AuthContext, seat: SeatId): boolean {
  return auth.dmSeats.has(seat) && auth.appointmentFor("dm", seat) !== undefined;
}

function roleSource(
  role: "host" | "gm" | "dm" | "ga",
  kind: "human" | "agent",
): CommandIntentSource {
  if (role === "dm") return kind === "agent" ? "dm_agent" : "dm";
  if (role === "ga") return "ga";
  if (kind === "agent") return "gm_agent";
  return role;
}

function decisionSourceFor(input: {
  role: "host" | "gm" | "dm" | "ga";
  directDm: boolean;
  source: CommandIntentSource;
  participantId: string;
  activeDm?: string;
}): CommandIntentDecisionSource {
  if (input.directDm) {
    return { source: input.source, verified: true, participantId: input.participantId };
  }
  // 代录只能核实提交者身份，不能证明玩家/席位实际决定内容，标为未知来源。
  return {
    source: "unknown",
    verified: false,
    ...(input.activeDm ? { participantId: input.activeDm } : {}),
  };
}

export function resolveCommandIntentSubmitter(
  ctx: RunContext,
  seat: SeatId,
): { submitter: CommandIntentSubmitter; recorder: IntakeRecorder } {
  const auth = ctx.auth;
  if (!canSubmitCommandIntent(auth, seat)) {
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权为该席位提交命令意图", { seat });
  }
  const now = ctx.deps.now();
  const kind = auth.participant.kind;
  if (auth.dmSeats.has(seat)) {
    const actor: Actor = { id: auth.participant.id, role: "dm", seat };
    const snapshot = actorSnapshot(ctx, "dm", seat);
    const source = roleSource("dm", kind);
    return {
      submitter: {
        participantId: auth.participant.id,
        participantKind: kind,
        role: "dm",
        seat,
        source,
        recordedAt: now,
        snapshot: { ...snapshot },
      },
      recorder: { actor, snapshot: { ...snapshot } },
    };
  }
  if (auth.roles.has("gm") || auth.host) {
    const role = auth.host && !auth.roles.has("gm") ? "host" : "gm";
    // 候选记录仍按 GA 代录格式保存，真实身份与来源由意图版本单独保留。
    const actor: Actor = { id: auth.participant.id, role: "ga", seat };
    const activeDm = auth.activeDmParticipantIds(seat)[0];
    const snapshot: ActorSnapshot = {
      participantId: auth.participant.id,
      actorId: auth.participant.id,
      role,
      seat,
      ...(activeDm ? { sourceParticipantId: activeDm } : {}),
    };
    const source = roleSource(role, kind);
    return {
      submitter: {
        participantId: auth.participant.id,
        participantKind: kind,
        role,
        seat,
        source,
        recordedAt: now,
        snapshot: { ...snapshot },
      },
      recorder: { actor, snapshot: { ...snapshot } },
    };
  }
  const delegation = auth.delegationFor("action.record", seat);
  if (!delegation) {
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权为该席位提交命令意图", { seat });
  }
  const actor: Actor = { id: auth.participant.id, role: "ga", seat };
  const snapshot = actorSnapshot(ctx, "ga", seat, delegation.delegationId);
  const activeDm = auth.activeDmParticipantIds(seat)[0];
  if (activeDm) snapshot.sourceParticipantId = activeDm;
  const source = roleSource("ga", kind);
  return {
    submitter: {
      participantId: auth.participant.id,
      participantKind: kind,
      role: "ga",
      seat,
      delegationId: delegation.delegationId,
      source,
      recordedAt: now,
      snapshot: { ...snapshot },
    },
    recorder: {
      actor,
      snapshot: { ...snapshot },
      delegationId: delegation.delegationId,
    },
  };
}

export function commandIntentDecisionSource(
  submitter: CommandIntentSubmitter,
  activeDm?: string,
): CommandIntentDecisionSource {
  if (submitter.role === "dm") {
    return {
      source: submitter.source,
      verified: true,
      participantId: submitter.participantId,
    };
  }
  return decisionSourceFor({
    role: submitter.role,
    directDm: false,
    source: submitter.source,
    participantId: submitter.participantId,
    ...(activeDm ? { activeDm } : {}),
  });
}

export function stageForCommandIntent(
  round: { phase: string },
  requested?: IntakeStage,
): IntakeStage {
  if (requested !== undefined) {
    if (requested !== "recon" && requested !== "orders") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令意图阶段无效");
    }
    return requested;
  }
  if (round.phase === "recon_intake" || round.phase === "recon_frozen") return "recon";
  return "orders";
}
