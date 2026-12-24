import { COMBAT_DIMENSIONS, type CombatDimension, type CombatVector } from "../formations/combat-definition.js";
import { addCombatVector, zeroCombatVector } from "../formations/combat-contribution.js";
import { ReadinessError } from "../readiness/model.js";
import type { R2ExposureWindow } from "../simulation/r2-frontage.js";
import type { CompiledTactic } from "./compiler.js";
import type { TacticRules } from "./rules.js";

export interface TacticPoolPower {
  poolId: string;
  deploymentId: string;
  shares: number;
  power: CombatVector;
}

function needs(reason: string): never { throw new ReadinessError("NEEDS_RULING", reason); }

/** 只取同一时段实际投入的份额与能力，未投入的预备或非本场来源不得兑换。 */
export function readTacticExposedPower(contributions: readonly TacticPoolPower[], exposure: readonly R2ExposureWindow[],
  scope: { engagementId: string; deploymentId: string; fromSecond: number; toSecond: number }): CombatVector {
  const accounts = new Map<string, TacticPoolPower>();
  if (!Number.isSafeInteger(scope.fromSecond) || !Number.isSafeInteger(scope.toSecond) || scope.fromSecond < 0 || scope.fromSecond >= scope.toSecond) {
    needs("六维兑换缺少有效投入时间窗");
  }
  for (const source of contributions) {
    if (!source.poolId || !source.deploymentId || accounts.has(source.poolId) || !Number.isSafeInteger(source.shares) || source.shares <= 0) {
      needs("六维贡献来源重复或缺少实际份额");
    }
    validateVector(source.power);
    accounts.set(source.poolId, source);
  }
  const totals = zeroCombatVector();
  const claimed = new Set<string>();
  for (const row of exposure) {
    if (row.engagementId !== scope.engagementId || row.deploymentId !== scope.deploymentId ||
        row.toSecond <= scope.fromSecond || row.fromSecond >= scope.toSecond) continue;
    const source = accounts.get(row.poolId);
    if (claimed.has(row.poolId) || row.fromSecond > scope.fromSecond || row.toSecond < scope.toSecond ||
        !source || source.deploymentId !== row.deploymentId || !Number.isSafeInteger(row.shares) || row.shares <= 0 || row.shares > source.shares) {
      needs("兑换投入窗口重叠、错时或超出实际来源");
    }
    claimed.add(row.poolId);
    addCombatVector(totals, source.power, row.shares / source.shares);
  }
  validateVector(totals);
  return totals;
}

function validateVector(vector: CombatVector): void {
  if (COMBAT_DIMENSIONS.some(dimension => !Number.isFinite(vector[dimension]) || vector[dimension] < 0)) needs("六维实际贡献无效");
}

export interface TacticExchangeReceipt { source: CombatDimension; target: CombatDimension; spent: number; gained: number }

/** 根据同一份原始有效贡献并行计算，两端的上限独立；目标超额按申请比例缩减。 */
export function settleTacticExchange(base: CombatVector, card: CompiledTactic, rules: TacticRules) {
  validateVector(base);
  if (card.rulesDigest !== rules.compiler.digest) needs("战术编译结果未绑定本场规则");
  const instructions = card.instructions.exchange;
  const sourceRequested = zeroCombatVector(), targetRequested = zeroCombatVector();
  const efficiency = rules.policy.efficiency;
  for (const { source, target, ratio } of instructions) {
    if (base[source] <= 0 || base[target] <= 0) needs("兑换的来源或目标未在本场实际发挥");
    sourceRequested[source] += base[source] * ratio;
  }
  const fromLimited = instructions.map(({ source, target, ratio }) => {
    const sourceLimit = Math.min(1, base[source] * rules.policy.sourceCap / sourceRequested[source]);
    const gained = base[source] * ratio * sourceLimit * efficiency;
    targetRequested[target] += gained;
    return { source, target, gained };
  });
  const result = { ...base };
  const targetRemaining = zeroCombatVector();
  for (const key of COMBAT_DIMENSIONS) targetRemaining[key] = base[key] * rules.policy.targetCap;
  const receipts: TacticExchangeReceipt[] = fromLimited.map(row => {
    const gained = row.gained * Math.min(1, base[row.target] * rules.policy.targetCap / targetRequested[row.target]);
    const spent = gained / efficiency;
    result[row.source] -= spent;
    result[row.target] += gained;
    targetRemaining[row.target] = Math.max(0, targetRemaining[row.target] - gained);
    return { source: row.source, target: row.target, gained, spent };
  });
  validateVector(result);
  return { result, receipts, targetRemaining };
}
