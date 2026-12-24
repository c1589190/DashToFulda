import type { ArmorGroup, PenetrationGroup } from "../formations/combat-contribution.js";
import type { CombatVector } from "../formations/combat-definition.js";
import { TrialError } from "./errors.js";

function distribution<T>(groups: readonly T[], score: (group: T) => number, weight: (group: T) => number) {
  const bins = new Map<number, number>();
  let total = 0;
  for (const group of groups) {
    const rating = score(group);
    const amount = weight(group);
    if (!Number.isFinite(rating) || !Number.isFinite(amount) || rating < 0 || amount < 0) {
      throw new TrialError("NEEDS_RULING", "3B", "装甲对位分组缺少有效的游戏分值或投入量");
    }
    if (amount === 0) continue;
    total += amount;
    bins.set(rating, (bins.get(rating) ?? 0) + amount);
  }
  if (!Number.isFinite(total)) throw new TrialError("NEEDS_RULING", "3B", "装甲对位分组总量超界");
  return { total, bins: [...bins].sort(([a], [b]) => a - b) };
}

/** 对剧本游戏分值做加权归一化，以累计分布核对严格小于装甲的输出比例。 */
export function applyArmorMatch(input: CombatVector, penetration: readonly PenetrationGroup[], armor: readonly ArmorGroup[],
  blockedFraction = 0.5,
) {
  if (!Number.isFinite(blockedFraction) || blockedFraction < 0 || blockedFraction > 1) {
    throw new TrialError("NEEDS_RULING", "3B", "未穿透输出折减率须在 0 到 1 之间");
  }
  const targetBins = distribution(armor, group => group.armor, group => group.quantity).bins.filter(([score]) => score > 0);
  const targets = { bins: targetBins, total: targetBins.reduce((sum, [, quantity]) => sum + quantity, 0) };
  if (targets.total === 0) return { hasArmorTarget: false, coverage: 0, retained: 0, output: { ...input, antiArmor: 0 } };
  const attacks = distribution(penetration, group => group.penetration, group => group.power);
  if (!Number.isFinite(input.antiArmor) || input.antiArmor < 0 ||
      Math.abs(input.antiArmor - attacks.total) > 1e-9 * Math.max(input.antiArmor, attacks.total)) {
    throw new TrialError("NEEDS_RULING", "3B", "专属反装甲输出与分组不一致，不能重复套用对位结果");
  }
  let coverage = 0;
  if (attacks.total > 0) {
    let index = 0;
    let atOrBelow = 0;
    for (const [score, output] of attacks.bins) {
      while (index < targets.bins.length && targets.bins[index]![0] <= score) {
        atOrBelow += targets.bins[index++]![1];
      }
      coverage += output / attacks.total * ((targets.total - atOrBelow) / targets.total);
    }
    coverage = Math.max(0, Math.min(1, coverage));
  }
  const retained = 1 - blockedFraction * coverage;
  return { hasArmorTarget: true, coverage, retained, output: { ...input, antiArmor: input.antiArmor * retained } };
}
