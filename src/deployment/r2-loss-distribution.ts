import { ReadinessError } from "../readiness/model.js";

export interface R2LossSource {
  id: string;
  available: number;
  /** 实际参战份额秒；已剔除未投入与有重叠的时段。 */
  exposedShareSeconds: number;
}

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "整数损失无法在实际暴露且有余额的直属来源间分配"); }

/** 有容量限制的最大余数法。先封顶不足的来源，再以剩余真实暴露权重重新分配。 */
export function distributeR2IntegerLoss(total: number, sources: readonly R2LossSource[]): Record<string, number> {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  if (!count(total)) return invalid();
  const allocated = new Map<string, number>();
  let active = [];
  for (const row of [...sources].sort((a, b) => order(a.id, b.id))) {
    if (!row.id || allocated.has(row.id) || !count(row.available) || !count(row.exposedShareSeconds)) return invalid();
    allocated.set(row.id, 0);
    if (row.available > 0 && row.exposedShareSeconds > 0) active.push(row);
  }
  let remaining = BigInt(total);
  if (active.reduce((sum, row) => sum + BigInt(row.available), 0n) < remaining) return invalid();
  while (remaining > 0n) {
    const weightSum = active.reduce((sum, row) => sum + BigInt(row.exposedShareSeconds), 0n);
    if (weightSum === 0n) return invalid();
    const candidates = active.map(row => ({ row, numerator: remaining * BigInt(row.exposedShareSeconds) }));
    const capped = candidates.filter(({ row, numerator }) => numerator >= BigInt(row.available) * weightSum);
    if (capped.length) {
      for (const { row } of capped) {
        allocated.set(row.id, row.available);
        remaining -= BigInt(row.available);
      }
      active = active.filter(row => allocated.get(row.id) === 0);
      continue;
    }
    const remainders = candidates.map(({ row, numerator }) => {
      const whole = numerator / weightSum;
      allocated.set(row.id, Number(whole));
      remaining -= whole;
      return { id: row.id, remainder: numerator % weightSum };
    }).sort((a, b) => a.remainder === b.remainder ? order(a.id, b.id) : a.remainder > b.remainder ? -1 : 1);
    for (const { id } of remainders) {
      if (remaining <= 0n) break;
      allocated.set(id, allocated.get(id)! + 1);
      remaining--;
    }
  }
  return Object.fromEntries(allocated);
}
