import { z } from "zod";
import { COMBAT_DIMENSIONS, type CombatVector } from "../formations/combat-definition.js";
import { ReadinessError } from "../readiness/model.js";

const nonnegative = z.number().finite().nonnegative();
const edit = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("set"), value: nonnegative }),
  z.strictObject({ mode: z.literal("add"), value: z.number().finite() }),
  z.strictObject({ mode: z.literal("multiply"), value: nonnegative }),
]);
const edits = z.partialRecord(z.enum(COMBAT_DIMENSIONS), edit).refine(row => Object.keys(row).length > 0);
const hour = nonnegative.refine(value => Number.isSafeInteger(value * 3600));
export const combatPowerRulingInput = z.strictObject({ dimensions: edits, fromHour: hour.optional(), untilHour: hour.optional(),
  engagementId: z.string().max(200).regex(/\S/).optional() });
export type CombatPowerRulingInput = z.infer<typeof combatPowerRulingInput>;
export type CombatPowerRuling = CombatPowerRulingInput & { deploymentId: string; fromHour: number };
export type CombatPowerRulingState = { hour: number; combatPowerRulings?: CombatPowerRuling[] };

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "战力裁定可能产生无效权重，请复核参数或恢复自动"); }

export function pendingOrActivePowerRuling(state: CombatPowerRulingState, deploymentId: string, hour = state.hour) {
  const matches = (state.combatPowerRulings ?? []).filter(row => row.deploymentId === deploymentId);
  if (matches.length > 1) return invalid();
  const row = matches[0];
  return row && (row.untilHour === undefined || hour < row.untilHour) ? row : undefined;
}

export function currentCombatPowerRuling(state: CombatPowerRulingState, deploymentId: string, hour = state.hour) {
  const row = pendingOrActivePowerRuling(state, deploymentId, hour);
  return row && row.fromHour <= hour ? row : undefined;
}

export function changeCombatPowerRuling(state: CombatPowerRulingState, deploymentId: string, value: CombatPowerRulingInput | null) {
  const fromHour = value?.fromHour ?? state.hour;
  if (fromHour < state.hour || (value?.untilHour !== undefined && value.untilHour <= fromHour)) return invalid();
  const rows = (state.combatPowerRulings ?? []).filter(row => row.deploymentId !== deploymentId);
  if (value) rows.push({ ...structuredClone(value), deploymentId, fromHour });
  if (rows.length) state.combatPowerRulings = rows;
  else delete state.combatPowerRulings;
}

export function selectCombatPower(rules: CombatVector, ruling?: CombatPowerRulingInput) {
  const adopted = { ...rules };
  for (const dim of COMBAT_DIMENSIONS) {
    const op = ruling?.dimensions[dim];
    if (!op) continue;
    const value = op.mode === "set" ? op.value : op.mode === "add" ? rules[dim] + op.value : rules[dim] * op.value;
    if (!Number.isFinite(value) || value < 0) return invalid();
    adopted[dim] = value;
  }
  return { rules: { ...rules }, ruling: structuredClone(ruling), adopted };
}

/** 将部署六维裁定按实际暴露份额分摊；核账、配员和穿甲组仍使用实际编制。 */
export function combatPowerForCommitment(base: CombatVector, adopted: CombatVector, actual: CombatVector, fraction: number): CombatVector {
  return Object.fromEntries(COMBAT_DIMENSIONS.map(dim => [dim,
    base[dim] > 0 ? actual[dim] * (adopted[dim] / base[dim]) : actual[dim] + adopted[dim] * fraction,
  ])) as CombatVector;
}
