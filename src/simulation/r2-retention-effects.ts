import type { GeoPoint } from "../model/types.js";
import { ReadinessError } from "../readiness/model.js";
import type { SupplyFlowReceipt, SupplyItem } from "../readiness/supply.js";
import type { TacticWindowReceipt } from "../tactics/settlement.js";
import type { R2FollowUpMode } from "./r2-aftermath.js";
import type { R2ControlDirective, R2EffectAuthority, R2MotionDirective } from "./r2-effect-rulings.js";
import type { R2RetentionChoice } from "./r2-retention.js";

type Motion = { deploymentId: string; position: GeoPoint; ended: number; status: string; mode?: R2FollowUpMode;
  proofRef?: string; retreat?: {laneIds:string[]}; legs?: Array<{ proofRef: string }>; organization: { points: number }; supply?: SupplyFlowReceipt[] };
type Control = { objectiveId: string; status: string; owner?: string };
type Delay = { actionId: string; complete: boolean };
type Supply = { stock: Array<Partial<Record<SupplyItem, number>>>; engagement: SupplyFlowReceipt[][]; movement: SupplyFlowReceipt[][] };
export type R2ReviewableEffects = { contact: { toSecond: number }; effects: { motion: Record<"a" | "b", Motion>;
  reinforcementMotion?: Array<Motion & { side: "a" | "b" }>; control: Control[]; delay?: Delay };
  commitments?: readonly TacticWindowReceipt[]; supply?: Supply };

type Flows = Array<{ item: SupplyItem; supplied: number; consumed: number; unmet: number }>;
export interface R2RetainedExecution {
  motion: R2MotionDirective[];
  control: R2ControlDirective[];
  delay?: Delay | null;
  supply?: { stock: Map<string, Partial<Record<SupplyItem, number>>>; engagement: Map<string, Flows>; movement: Map<string, Flows> };
}

function conflict(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }
function flowTotals(flows: readonly SupplyFlowReceipt[]): Flows {
  const ledger = new Map<SupplyItem, Flows[number]>();
  for (const row of flows) {
    const item = ledger.get(row.item) ?? { item: row.item, supplied: 0, consumed: 0, unmet: 0 };
    item.supplied += row.supplied; item.consumed += row.consumed; item.unmet += row.unmet;
    ledger.set(row.item, item);
  }
  return [...ledger.values()];
}
function movements(reviewed: R2ReviewableEffects) {
  return [...Object.values(reviewed.effects.motion), ...(reviewed.effects.reinforcementMotion ?? [])];
}

export function deriveR2RetainedExecution(choice: R2RetentionChoice, original: R2ReviewableEffects, sourceRoundDigest: string): R2RetainedExecution {
  const authority: R2EffectAuthority = { source: "retained", basis: choice.reason, sourceRoundDigest };
  const motion: R2MotionDirective[] = (["a", "b"] as const).filter(side => choice.effects.includes(`${side}.position`)).flatMap(side =>
    [original.effects.motion[side], ...(original.effects.reinforcementMotion ?? []).filter(row => row.side === side)].map(row => {
      const fields = { deploymentId: row.deploymentId, position: row.position, authority };
      const laneIds = row.retreat?.laneIds ?? [...new Set(row.legs?.length ? row.legs.map(leg => leg.proofRef) : row.proofRef ? [row.proofRef] : [])];
      return row.mode && laneIds.length && (row.ended > original.contact.toSecond || row.status === "pending")
        ? { ...fields, mode: row.mode, laneIds } : { ...fields, mode: "hold" as const };
    }));
  const control: R2ControlDirective[] = choice.effects.includes("control") ? original.effects.control.map(row => {
    const fields = { objectiveId: row.objectiveId, authority };
    if (row.status === "held" && row.owner) return { ...fields, status: "held", deploymentId: row.owner };
    if (row.status === "unconfirmed") return { ...fields, status: "unconfirmed" };
    return conflict("R2_REPLAY_CONTROL_SOURCE_INVALID");
  }) : [];
  const delay = choice.effects.includes("delay") ? original.effects.delay ?? null : undefined;
  if (!choice.effects.includes("supply")) return { motion, control, delay };
  const { supply, commitments } = original;
  const effects = movements(original);
  if (!supply || !commitments || ![supply.stock.length, supply.engagement.length, supply.movement.length, effects.length].every(length => length === commitments.length)) {
    return conflict("R2_REPLAY_EFFECT_EVIDENCE_MISSING");
  }
  return { motion, control, delay, supply: {
    stock: new Map(commitments.map((row, i) => [row.scope.deploymentId, supply.stock[i]!])),
    engagement: new Map(commitments.map((row, i) => [row.scope.deploymentId, flowTotals(supply.engagement[i]!)])),
    movement: new Map(effects.map((row, i) => [row.deploymentId, flowTotals(supply.movement[i]!)])),
  } };
}

/** 保留的是核销和补充流量；按新路线、时窗、容量和期初余额重算，不复制旧余额。 */
export function verifyR2RetainedExecution(execution: R2RetainedExecution | undefined, current: R2ReviewableEffects) {
  if (!execution) return;
  const delay = current.effects.delay;
  if (execution.delay !== undefined && (execution.delay === null ? !!delay :
      !delay || delay.actionId !== execution.delay.actionId || delay.complete !== execution.delay.complete)) {
    conflict("R2_REPLAY_DELAY_DEPENDENCY_CONFLICT");
  }
  if (!execution.supply) return;
  function compare(expected: Map<string, Flows>, currentOwners: string[], rows: SupplyFlowReceipt[][]) {
    if (expected.size !== currentOwners.length) conflict("R2_REPLAY_SUPPLY_OWNER_CHANGED");
    for (const [i, owner] of currentOwners.entries()) {
      const previous = expected.get(owner);
      const values = flowTotals(rows[i] ?? []);
      if (!previous || previous.length !== values.length || previous.some(want => {
        const got = values.find(item => item.item === want.item);
        return !got || (["consumed", "supplied", "unmet"] as const).some(key => Math.abs(got[key] - want[key]) > 1e-9);
      })) conflict("R2_REPLAY_SUPPLY_FLOW_CONFLICT");
    }
  }
  if (!current.supply || !current.commitments) return conflict("R2_REPLAY_EFFECT_EVIDENCE_MISSING");
  compare(execution.supply.engagement, current.commitments.map(row => row.scope.deploymentId), current.supply.engagement);
  compare(execution.supply.movement, movements(current).map(row => row.deploymentId), current.supply.movement);
}
