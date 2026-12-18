import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { queryIntelligence } from "../intelligence/query.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { loadStateAtTime } from "./intel-state.js";
import { RuntimeError } from "./errors.js";
import type { IntelligenceQueryInput, IntelligenceQueryResult } from "../intelligence/query-types.js";

export function queryIntelligenceForSeat(
  ctx: Pick<RunContext, "auth" | "deps">,
  input: { seat: SeatId; atHour: number },
): IntelligenceQueryResult {
  const seat = requireSeatId(input.seat);
  if (!ctx.auth.has("intel.query.any") && !ctx.auth.canQuerySeat(seat)) {
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权查询该席位情报", { seat });
  }
  if (typeof input.atHour !== "number" || !Number.isFinite(input.atHour) || input.atHour < 0) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "情报查询时点无效");
  }
  const state = loadStateAtTime(ctx.deps, input.atHour);
  return queryIntelligence(state, {
    side: seatSide(seat),
    seat,
    atHour: input.atHour,
  } satisfies IntelligenceQueryInput);
}
