import { z } from "zod";
import type { R2SharedLossPool } from "../deployment/r2-shared-loss.js";
import { distributeR2IntegerLoss } from "../deployment/r2-loss-distribution.js";
import { ReadinessError } from "../readiness/model.js";

const id = z.string().min(1).max(200).refine(key => !["__proto__", "constructor", "prototype"].includes(key));
const count = z.int().nonnegative();
const position = z.strictObject({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });
const lossSide = z.strictObject({ personnel: count.optional(), equipment: z.record(id, count).optional() })
  .refine(row => row.personnel !== undefined || Object.keys(row.equipment ?? {}).length > 0);
export const r2LossChoice = z.strictObject({ a: lossSide.optional(), b: lossSide.optional() }).refine(row => !!row.a || !!row.b);
export type R2LossChoice = z.infer<typeof r2LossChoice>;
export const r2MotionChoice = z.discriminatedUnion("mode", [
  z.strictObject({ deploymentId: id, mode: z.literal("hold"), position: position.optional() }),
  z.strictObject({ deploymentId: id, mode: z.enum(["advance", "pursue", "counter", "withdraw"]),
    laneIds: z.array(id).min(1).max(50).refine(ids => new Set(ids).size === ids.length), position: position.optional() }),
]);
export const r2ControlChoice = z.discriminatedUnion("status", [
  z.strictObject({ objectiveId: id, status: z.literal("unconfirmed") }),
  z.strictObject({ objectiveId: id, status: z.literal("held"), deploymentId: id }),
]);
export type R2MotionChoice = z.infer<typeof r2MotionChoice>;
export type R2ControlChoice = z.infer<typeof r2ControlChoice>;
export type R2EffectAuthority = { source: "gm" | "retained"; basis: string; refereeId?: string; decidedAt?: string; sourceRoundDigest?: string };
export type R2MotionDirective = R2MotionChoice & { authority: R2EffectAuthority };
export type R2ControlDirective = R2ControlChoice & { authority: R2EffectAuthority };

/** 指定整数损失只分到本场已暴露的实际直属池；没有合法来源时不进入任何扣账。 */
export function applyR2LossChoices(pools: readonly R2SharedLossPool[], byDeployment: ReadonlyMap<string, "a" | "b">, choices?: R2LossChoice) {
  if (!choices) return pools;
  const next = [...pools];
  for (const side of ["a", "b"] as const) {
    const chosen = choices[side];
    if (!chosen) continue;
    const entries: Array<[string | undefined, number]> = Object.entries(chosen.equipment ?? {});
    if (chosen.personnel !== undefined) entries.push([undefined, chosen.personnel]);
    for (const [equipment, amount] of entries) {
      const candidates = pools.map((pool, index) => ({ pool, index })).filter(({ pool }) =>
        byDeployment.get(pool.deploymentId) === side && pool.equipmentId === equipment);
      if (!candidates.length || candidates.some(row => row.pool.fixed)) throw new ReadinessError("NEEDS_RULING", "R2_EFFECT_LOSS_SOURCE_CONFLICT");
      const eligible = candidates.flatMap(({ pool, index }) => pool.sources.map(source => ({ ...source, id: `${index}:${source.nodeId}`, available: source.exposedCount })));
      if (amount > eligible.reduce((sum, row) => sum + row.available, 0)) throw new ReadinessError("NEEDS_RULING", "R2_EFFECT_LOSS_EXCEEDS_EXPOSURE");
      const distributed = distributeR2IntegerLoss(amount, eligible);
      for (const { pool, index } of candidates) {
        const whole = Object.fromEntries(pool.sources.map(source => [source.nodeId, distributed[`${index}:${source.nodeId}`]!]));
        next[index] = { ...pool, amount: Object.values(whole).reduce((sum, value) => sum + value, 0), fixed: { source: "gm", whole } };
      }
    }
  }
  return next;
}
