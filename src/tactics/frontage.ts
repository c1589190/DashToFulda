import { ReadinessError } from "../readiness/model.js";
import type { R2ExposurePool } from "../simulation/r2-frontage.js";
import { TACTIC_GROUPS, type CompiledTactic } from "./compiler.js";

export interface TacticFrontagePool extends R2ExposurePool {
  group: typeof TACTIC_GROUPS[number];
}

/** 对同一部署的已有池分配投入预算。只重排顺序和保留份额，不增加池、容量或能力。 */
export function bindTacticFrontage(pools: readonly TacticFrontagePool[], card: CompiledTactic): R2ExposurePool[] {
  const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const rank = card.instructions.priority;
  const position = (pool: TacticFrontagePool) => {
    const index = rank.indexOf(pool.group);
    return index < 0 ? rank.length : index;
  };
  const seen = new Set<string>();
  let shares = 0;
  for (const pool of pools) {
    if (!pool.id || seen.has(pool.id) || pool.deploymentId !== pools[0]?.deploymentId || pool.side !== pools[0]?.side ||
        !TACTIC_GROUPS.includes(pool.group) || !Number.isSafeInteger(pool.shares) || !Number.isSafeInteger(pool.reserve) ||
        pool.reserve < 0 || pool.shares < pool.reserve || !Number.isSafeInteger(pool.priority) || pool.priority < 0) {
      throw new ReadinessError("NEEDS_RULING", "战术投入只接受同一部署的有效独立份额");
    }
    seen.add(pool.id);
    shares += pool.shares;
  }
  if (!Number.isSafeInteger(shares) || shares > Math.floor(Number.MAX_SAFE_INTEGER / 100)) {
    throw new ReadinessError("NEEDS_RULING", "战术投入份额超出精确结算范围");
  }
  let remaining = Math.floor(shares * Math.round(card.instructions.commit * 100) / 100);
  return [...pools].sort((a, b) => position(a) - position(b) || a.priority - b.priority || compareText(a.id, b.id))
    .map(({ group: _group, ...pool }, priority) => {
      const admitted = Math.min(remaining, pool.shares - pool.reserve);
      remaining -= admitted;
      return { ...pool, reserve: pool.shares - admitted, priority };
    });
}
