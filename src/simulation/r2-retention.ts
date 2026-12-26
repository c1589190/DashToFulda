import { z } from "zod";
import type { R2SharedLossPool } from "../deployment/r2-shared-loss.js";
import { ReadinessError } from "../readiness/model.js";
import { deriveR2RetainedExecution, type R2RetainedExecution, type R2ReviewableEffects } from "./r2-retention-effects.js";
import { digestOf } from "../storage/digest.js";

export const R2_RETAINABLE = ["outcome", "a.losses", "b.losses", "a.organization", "b.organization", "a.position", "b.position", "supply", "control", "delay"] as const;
type Effect = typeof R2_RETAINABLE[number];
export const r2RetentionChoice = z.strictObject({
  targetId: z.string().min(1).max(200), operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  reason: z.string().max(1000).regex(/\S/),
  effects: z.array(z.enum(R2_RETAINABLE)).min(1).max(R2_RETAINABLE.length).refine(rows => new Set(rows).size === rows.length),
});
export type R2RetentionChoice = z.infer<typeof r2RetentionChoice>;
type LossDebit = { nodeId: string; equipmentId?: string; whole: number };
export type R2RetainablePool = Pick<R2SharedLossPool, "deploymentId" | "equipmentId" | "amount" | "fixed"> & { sourceNodeIds: string[] };
export const recordR2LossInputs = (pools: readonly R2SharedLossPool[]): R2RetainablePool[] => pools.map(pool => ({
  deploymentId: pool.deploymentId, equipmentId: pool.equipmentId, amount: pool.amount, ...(pool.fixed ? { fixed: pool.fixed } : {}),
  sourceNodeIds: pool.sources.map(row => row.nodeId).sort(),
}));
export type R2RetainedEffects = {
  sourceId: string;
  sourceRoundDigest: string;
  choice: R2RetentionChoice;
  organization?: ReadonlyMap<string, number>;
  execution?: R2RetainedExecution;
  lossSides: readonly { deploymentId: string; pools: readonly R2RetainablePool[]; debits: readonly LossDebit[] }[];
};

export function retainedR2Evidence(choice: R2RetentionChoice, original: R2ReviewableEffects, sourceRoundDigest: string) {
  const organization = new Map<string, number>();
  for (const side of ["a", "b"] as const) if (choice.effects.includes(`${side}.organization`)) {
    const participants = [original.effects.motion[side], ...(original.effects.reinforcementMotion ?? []).filter(row => row.side === side)];
    for (const participant of participants) organization.set(participant.deploymentId, participant.organization.points);
  }
  return { organization, execution: deriveR2RetainedExecution(choice, original, sourceRoundDigest) };
}

function conflict(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }

/** 保留的预算只能作用于本场真实暴露；重新核账，不能复制来源余额、余量检查点或损失 ID。 */
export function retainedR2Losses(retention: R2RetainedEffects | undefined, rules: readonly R2SharedLossPool[],
  byDeployment?: ReadonlyMap<string, "a" | "b">) {
  if (!retention?.lossSides.length) return rules;
  const retained = new Map(retention.lossSides.map(side => [side.deploymentId, side]));
  const consumed = new Set<string>();
  const budgets = new Set<R2RetainablePool>();
  const prepared = rules.map(pool => {
    const original = retained.get(pool.deploymentId);
    const side = byDeployment?.get(pool.deploymentId);
    if (!original && (!side || !retention.choice.effects.includes(`${side}.losses`))) return pool;
    if (pool.fixed) return conflict("R2_REPLAY_DEBIT_CONFLICT");
    const budget = original?.pools.find(row => row.equipmentId === pool.equipmentId);
    if (!budget || budgets.has(budget)) return conflict("R2_REPLAY_LOSS_SOURCE_CHANGED");
    budgets.add(budget);
    const reconcile = !budget.fixed || budget.fixed.reconcileBudget;
    if (reconcile && digestOf(budget.sourceNodeIds) !== digestOf(pool.sources.map(row => row.nodeId).sort())) {
      return conflict("R2_REPLAY_LOSS_SOURCE_CHANGED");
    }
    const whole = Object.fromEntries(pool.sources.map(row => {
      const item = original?.debits.find(debit => debit.equipmentId === pool.equipmentId && debit.nodeId === row.nodeId);
      const count = item?.whole ?? 0;
      if (count > row.exposedCount) return conflict("R2_REPLAY_LOSS_EXCEEDS_EXPOSURE");
      if (item) consumed.add(debitKey(item));
      return [row.nodeId, count];
    }));
    return { ...pool, amount: budget.amount,
      fixed: { source: "retained" as const, whole, ...(reconcile ? { reconcileBudget: true as const } : {}) } };
  });
  if (retention.lossSides.some(side => side.pools.some(row => !budgets.has(row)) ||
      side.debits.some(item => item.whole > 0 && !consumed.has(debitKey(item))))) {
    return conflict("R2_REPLAY_LOSS_SOURCE_CHANGED");
  }
  return prepared;
}

const debitKey = (row: LossDebit) => digestOf([row.nodeId, row.equipmentId ?? null]);

export function assertRetainedR2Debits(retention: R2RetainedEffects | undefined, debits: readonly LossDebit[]) {
  if (!retention?.lossSides.length) return;
  const actual = new Map(debits.map(row => [debitKey(row), row.whole]));
  for (const side of retention.lossSides) for (const original of side.debits) {
    if ((actual.get(debitKey(original)) ?? 0) !== original.whole) {
      return conflict("R2_REPLAY_DEBIT_CONFLICT");
    }
  }
}
