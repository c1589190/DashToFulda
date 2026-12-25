import { seatSide, type SeatId } from "../model/types.js";
import { INTENSITY_RULE } from '../simulation/r1-intensity.js';
import { approvedShares } from "../orders/air-orders.js";
import type { FrozenOrders, OrderCandidate } from "../orders/types.js";
import { validateSingleOrder } from "../orders/freeze.js";
import type { RefereeInput } from "../simulation/types.js";
import { loadOfficialState, type RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { hasCurrentConfirmation } from "./intake.js";
import { previewFrozenOrders, requireFrozenOrders } from "./workflow.js";
import type { RoundWorkFile } from "./work-types.js";

export function preflight(ctx: RunContext, round: RoundWorkFile) {
  ctx.auth.require("action.return");
  if (round.phase !== "orders_intake") throw new RuntimeError("INVALID_ROUND_STATE", "仅正式收单阶段可预检");
  const state = loadOfficialState(ctx.deps.saveDir);
  const issues: { seat?: SeatId; intakeId?: string; code: string }[] = [];
  for (const seat of ctx.auth.roster) {
    const active = Object.values(round.intake).filter(r => r.stage === "orders" && r.seat === seat && r.status !== "withdrawn");
    if (!active.length) issues.push({ seat, code: "MISSING_SEAT_DECISION" });
    if (active.length > 1) issues.push({ seat, code: "DUPLICATE_SEAT_DECISION" });
    for (const record of active) {
      const { intakeId } = record;
      if (record.status !== "confirmed") issues.push({ seat, intakeId, code: "INTAKE_NOT_CONFIRMED" });
      else if (!hasCurrentConfirmation(ctx.campaign, record)) issues.push({ seat, intakeId, code: "STALE_CONFIRMATION" });
      const version = record.versions.find(v => v.version === record.currentVersion);
      try {
        if (!version) throw new RuntimeError("WORK_STORAGE_ERROR", "缺少当前版本");
        validateSingleOrder(version.candidate as unknown as OrderCandidate, state);
      } catch (error) { issues.push({ seat, intakeId, code: toRuntimeError(error).code }); }
    }
  }
  let digest: string | undefined;
  if (!issues.length) {
    try { digest = previewFrozenOrders(ctx, round).digest; }
    catch (error) {
      const failure = toRuntimeError(error);
      issues.push({ code: failure.code, seat: failure.details?.seat as SeatId | undefined });
    }
  }
  return { ready: !issues.length, issues, digest, version: round.version, openingHour: round.openingHour };
}

/** 已明确下令的阵营必须保留原始份额。未下令的旧样例沿用裁判输入。 */
export function bindAirOrders(frozen: FrozenOrders, input: RefereeInput) {
  const approved = approvedShares(frozen);
  for (const side of ["red", "blue"] as const) {
    if (frozen.decisions[`${side}:hq`]?.airOrders === undefined) continue;
    const expected = approved.filter(s => s.side === side);
    const actual = input.air.shares.filter(s => s.side === side);
    if (actual.length !== expected.length || expected.some(e => !actual.some(a =>
      a.shareId === e.shareId && a.sorties === e.sorties && a.baseId === e.baseId &&
      a.mission === e.mission && a.theater === e.theater))) {
      throw new RuntimeError("AIR_ORDER_MISMATCH", "裁判航空份额与总部冻结决定不符", { side });
    }
  }
}

export function prepareWorksheet(ctx: RunContext, round: RoundWorkFile) {
  ctx.auth.require("action.return");
  const frozen = requireFrozenOrders(round);
  const shares = approvedShares(frozen);
  const decisions = Object.values(frozen.decisions);
  const units = new Map<string, SeatId[]>();
  const targets = new Map<string, Set<SeatId>>();
  const conflicts: { code: string; id: string; seats: SeatId[] }[] = [];
  const used = new Set<string>();
  const orders = decisions.map(d => {
    for (const unit of d.units) units.set(unit, [...(units.get(unit) ?? []), d.seat]);
    const actions = (d.actions ?? []).map(a => {
      const ids = [a.targetId, a.targetUnit, ...(Array.isArray(a.targetUnitIds) ? a.targetUnitIds : [])];
      for (const id of ids) if (typeof id === "string") {
        const seats = targets.get(id) ?? new Set<SeatId>();
        targets.set(id, seats.add(d.seat));
      }
      for (const id of Array.isArray(a.shareIds) ? a.shareIds : []) {
        const approved = shares.some(s => s.shareId === id && s.side === seatSide(d.seat));
        if (!approved || used.has(id)) conflicts.push({ code: approved ? "SHARE_REUSED" : "SHARE_UNAPPROVED", id, seats: [d.seat] });
        if (approved) used.add(id);
      }
      return { actionId: a.actionId, type: a.type, targets: ids.filter(Boolean), shareIds: a.shareIds,
        startHour: a.startHour, endHour: a.endHour, priority: a.priority };
    });
    return { seat: d.seat, candidateId: d.candidateId, kind: d.kind, units: d.units, intent: d.publicIntent,
      transfer: d.transfer, actions, airDeclared: d.airOrders !== undefined };
  });
  for (const [id, seats] of units) if (seats.length > 1) conflicts.push({ code: "UNIT_REUSED", id, seats });
  for (const [id, seats] of targets) {
    for (const seat of units.get(id) ?? []) seats.add(seat);
    if (new Set([...seats].map(seatSide)).size > 1) conflicts.push({ code: "POSSIBLE_CONTACT", id, seats: [...seats] });
  }
  const refereeTemplate = { turn: round.openingHour, targetTurn: round.targetHour,
    air: { shares }, ground: { movements: [], engagements: [] }, strikes: [] };
  return { frozenDigest: frozen.digest, orders, conflicts, refereeTemplate, intensityRule:INTENSITY_RULE,
    ...(round.review && ctx.auth.participant.id === round.review.judgeId ? {
      review: { stage: round.review.stage, guidance: round.review.guidance, revision: round.review.revision },
    } : {}),
    pending: ["synthetic", "air.adjudication", "ground.movements", "ground.engagements", "strikes"],
    counts: { seats: orders.length, shares: shares.length, conflicts: conflicts.length } };
}
