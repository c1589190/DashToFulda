import type { SeatAgentConfig } from "./agent-config.js";
import type { AgentStage } from "./agent-model.js";
import type { SeatAgentStatus } from "./agent-executor-types.js";
import type { DecisionRuntimeService } from "./service.js";
import type { RunContext } from "./core.js";
import type { SeatId } from "../model/types.js";
import type { RoundWorkFile } from "./work-types.js";
import { findDeliberation, readStageControl } from "./deliberation.js";
import { requireRoundPhase } from "./intake-build.js";
import { RuntimeError } from "./errors.js";

export function requireSeatControl(ctx: RunContext, round: RoundWorkFile, stage: AgentStage, seat: SeatId) {
  requireRoundPhase(round, stage);
  if (readStageControl(round, stage).paused) {
    throw new RuntimeError("DELIBERATION_PAUSED", "主推已暂停本阶段研判");
  }
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) return;
  const record = findDeliberation(round, stage, seat, appointment.appointmentId);
  if (record?.controller === "host") {
    throw new RuntimeError("PERMISSION_DENIED", "本席研判已由主推接管");
  }
  if (record?.status === "timed_out" && ctx.auth.participant.kind === "agent") {
    throw new RuntimeError("DELIBERATION_TIMED_OUT", "本席研判已超时");
  }
}

/** 排队和模型调用都可能跨过换任、暂停或冻结，旧回复不能由新任职执行。 */
export function stoppedSeat(service: DecisionRuntimeService, config: SeatAgentConfig,
  stage: AgentStage, openingHour: number, appointmentId?: string): SeatAgentStatus | undefined {
  const { principal, auth } = service.authenticateDetail(config.token);
  if (auth.participant.kind === "human") return "human_controlled";
  if (!appointmentId || auth.appointmentFor("dm", config.seat)?.appointmentId !== appointmentId) {
    return "unavailable";
  }
  const status = service.getActivityStatus(principal, { seat: config.seat, stage, openingHour });
  if (!status.active) return "inactive";
  if (status.control.paused) return "paused";
  const current = status.seats[0];
  if (current?.controller === "host") return "human_takeover";
  if (current?.recordStatus === "timed_out") return "timed_out";
  return undefined;
}
