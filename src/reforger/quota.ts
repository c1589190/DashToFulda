export interface QuotaParticipant {
  id: string;
  target: number;
  issued: number;
}

/**
 * 按目标比例为全组求累计额度 A_i：
 * sum A_i = min(Q, S + sum I_i)，I_i <= A_i <= T_i。
 * 低于按目标同比份额的下限先固定为已发，再对剩余单位重算；
 * 整数尾差按小数部分降序、稳定 ID 升序分配。
 */
export function allocateQuotas(
  participants: QuotaParticipant[],
  stockRemaining: number,
): Record<string, number> {
  const list = [...participants].sort((a, b) => a.id.localeCompare(b.id));
  const targets = new Map<string, number>();
  const issued = new Map<string, number>();
  let totalTarget = 0;
  let totalIssued = 0;
  for (const item of list) {
    if (!Number.isInteger(item.target) || item.target < 0) {
      throw new Error(`返德者目标必须是非负整数：${item.id}`);
    }
    if (!Number.isInteger(item.issued) || item.issued < 0 || item.issued > item.target) {
      throw new Error(`返德者已发超出目标：${item.id}`);
    }
    targets.set(item.id, item.target);
    issued.set(item.id, item.issued);
    totalTarget += item.target;
    totalIssued += item.issued;
  }
  if (!Number.isInteger(stockRemaining) || stockRemaining < 0) {
    throw new Error("返德者剩余库存必须是非负整数");
  }
  const minimumIssued = totalIssued;
  const capacity = Math.min(totalTarget, stockRemaining + totalIssued);
  const total = Math.max(minimumIssued, capacity);
  const result: Record<string, number> = {};
  const fixed = new Map<string, number>();
  let active: QuotaParticipant[] = [];
  for (const item of list) {
    if (item.target === item.issued) {
      fixed.set(item.id, item.issued);
      result[item.id] = item.issued;
    } else {
      active.push(item);
    }
  }
  let fixedSum = [...fixed.values()].reduce((sum, value) => sum + value, 0);
  let budget = total - fixedSum;
  while (active.length > 0) {
    const sumTarget = active.reduce((sum, item) => sum + item.target, 0);
    if (sumTarget <= 0) break;
    const low = active.filter((item) => {
      const proposed = (budget * item.target) / sumTarget;
      return proposed < item.issued - 1e-12;
    });
    if (low.length === 0) break;
    for (const item of low) {
      fixed.set(item.id, item.issued);
      result[item.id] = item.issued;
      fixedSum += item.issued;
    }
    const lowIds = new Set(low.map((item) => item.id));
    active = active.filter((item) => !lowIds.has(item.id));
    budget = total - fixedSum;
  }
  if (active.length > 0) {
    const sumTarget = active.reduce((sum, item) => sum + item.target, 0);
    if (sumTarget <= 0) {
      for (const item of active) result[item.id] = item.issued;
    } else if (budget >= sumTarget) {
      for (const item of active) result[item.id] = item.target;
    } else {
      const fractions: Array<{ id: string; fraction: number; base: number }> = [];
      let allocated = 0;
      const sortedActive = [...active].sort((a, b) => a.id.localeCompare(b.id));
      for (const item of sortedActive) {
        const exact = (budget * item.target) / sumTarget;
        const floor = Math.min(item.target, Math.floor(exact + 1e-12));
        const base = Math.max(item.issued, floor);
        result[item.id] = base;
        allocated += base;
        fractions.push({ id: item.id, fraction: exact - Math.floor(exact + 1e-12), base });
      }
      let remainder = budget - allocated;
      fractions.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
      let guard = 0;
      while (remainder > 0 && guard < fractions.length * 4) {
        let progressed = false;
        for (const item of fractions) {
          if (remainder <= 0) break;
          const target = targets.get(item.id)!;
          if ((result[item.id] ?? 0) >= target) continue;
          result[item.id] = (result[item.id] ?? 0) + 1;
          remainder -= 1;
          progressed = true;
        }
        if (!progressed) break;
        guard += 1;
      }
    }
  }
  for (const item of list) {
    if (result[item.id] === undefined) result[item.id] = item.issued;
    if (result[item.id]! < item.issued || result[item.id]! > item.target) {
      throw new Error(`返德者额度越界：${item.id}`);
    }
  }
  return result;
}

export interface RemainingPoolEntry {
  id: string;
  remaining: number;
}

/** 按当前余量比例分配整数总量，不超过各池余量，余数按小数部分降序、ID 升序。 */
export function allocateByRemaining(
  total: number,
  entries: RemainingPoolEntry[],
): Record<string, number> {
  if (!Number.isInteger(total) || total < 0) throw new Error("分配总量必须是非负整数");
  const sorted = [...entries]
    .filter((item) => Number.isInteger(item.remaining) && item.remaining > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  const output: Record<string, number> = {};
  for (const item of sorted) output[item.id] = 0;
  const available = sorted.reduce((sum, item) => sum + item.remaining, 0);
  if (total === 0 || sorted.length === 0) return output;
  if (total > available) throw new Error(`分配总量 ${total} 超过库存 ${available}`);
  const remaining = new Map(sorted.map((item) => [item.id, item.remaining]));
  let left = total;
  // First pass allocates floors; remainder loop respects caps.
  const fractions: Array<{ id: string; fraction: number; remaining: number }> = [];
  for (const item of sorted) {
    const exact = (total * item.remaining) / available;
    const base = Math.min(item.remaining, Math.floor(exact + 1e-12));
    output[item.id] = base;
    remaining.set(item.id, item.remaining - base);
    left -= base;
    fractions.push({ id: item.id, fraction: exact - Math.floor(exact + 1e-12), remaining: item.remaining });
  }
  fractions.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
  let index = 0;
  let guard = 0;
  while (left > 0 && guard < sorted.length * 8) {
    let progressed = false;
    for (let step = 0; step < fractions.length && left > 0; step += 1) {
      const item = fractions[(index + step) % fractions.length]!;
      if ((remaining.get(item.id) ?? 0) <= 0) continue;
      output[item.id] = (output[item.id] ?? 0) + 1;
      remaining.set(item.id, (remaining.get(item.id) ?? 0) - 1);
      left -= 1;
      progressed = true;
    }
    if (!progressed) break;
    guard += 1;
  }
  if (left > 0) throw new Error("按余量分配失败");
  return output;
}
