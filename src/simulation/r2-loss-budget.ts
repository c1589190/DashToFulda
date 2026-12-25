import type { R2LossRemainder } from "../deployment/types.js";
import { ReadinessError } from "../readiness/model.js";
import { digestOf } from "../storage/digest.js";
import { z } from "zod";
import { R2_OUTCOMES, type R2Outcome } from "./r2-probability.js";

export const R2_LOSS_PRECISION = 1_000_000;
const rate = z.number().min(0).max(1), points = z.number().min(0).max(100);
export const r2EffectRules = z.record(z.enum(R2_OUTCOMES), z.tuple([rate, rate, points, points])).refine(table =>
  R2_OUTCOMES.every((key, i) => {
    const [a, b, x, y] = table[key];
    const reverse = table[R2_OUTCOMES[4 - i]!];
    return a === reverse[1] && b === reverse[0] && x === reverse[3] && y === reverse[2];
  }), "正反战果损率与组织度须镜像");
export type R2EffectRules = z.infer<typeof r2EffectRules>;
// 仅用于旧版合成规则与未绑定清单的纯函数算例。
const legacyResults: R2EffectRules = {
  "a-decisive": [0.02, 0.18, 5, 35], "a-limited": [0.05, 0.10, 10, 20], draw: [0.08, 0.08, 15, 15],
  "b-limited": [0.10, 0.05, 20, 10], "b-decisive": [0.18, 0.02, 35, 5],
};

export function r2EffectBudget(outcome: R2Outcome, results: R2EffectRules = legacyResults) {
  const [aRate, bRate, aOrganization, bOrganization] = results[outcome];
  return { a: { lossRate: aRate, organization: aOrganization }, b: { lossRate: bRate, organization: bOrganization } };
}

function invalid(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }
const valid = (value: number) => Number.isFinite(value) && value >= 0;

/** exposure 是按全场窗口分摊后的份额；此处不再乘时长，也不额外掷骰。 */
export function rawR2LossBudget(rows: readonly { id: string; exposure: number; categoryFactor: number; focusWeight?: number }[],
  baseRate: number, multiplier: number): Record<string, number> {
  if (!valid(baseRate) || baseRate > 1 || !valid(multiplier)) return invalid("损失率或烈度无效");
  const sorted = [...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const seen = new Set<string>();
  let total = 0, focused = 0;
  const amounts = sorted.map(({ id, exposure, categoryFactor, focusWeight }) => {
    if (!id || seen.has(id) || !valid(exposure) || !valid(categoryFactor) || (focusWeight !== undefined && !valid(focusWeight))) {
      return invalid("损失池的暴露、类别或来源无效");
    }
    seen.add(id);
    const raw = exposure * baseRate * multiplier * categoryFactor;
    const weight = raw * (focusWeight ?? 1);
    total += raw;
    focused += weight;
    return { id, raw, weight };
  });
  if (!valid(total) || !valid(focused) || (total > 0 && focused === 0)) return invalid("损失预算或侧重总量无效");
  return Object.fromEntries(amounts.map(({ id, raw, weight }) => [id,
    focused === 0 ? raw : total === focused ? weight : (weight / focused) * total]));
}

export interface R2LossDebit {
  poolId: string;
  item: string;
  eventId: string;
  sequence: number;
  amount: number;
}

export function accrueR2Loss(previous: R2LossRemainder | undefined, debit: R2LossDebit, balance: number) {
  const units = Math.round(debit.amount * R2_LOSS_PRECISION);
  if (!debit.eventId || !debit.poolId || !debit.item || !valid(debit.amount) || !Number.isSafeInteger(units) ||
      !Number.isSafeInteger(debit.sequence) || debit.sequence < 1 || !Number.isSafeInteger(balance) || balance < 0) {
    return invalid("投入损失或直属余额无效");
  }
  const digest = digestOf(debit);
  if (previous && (previous.poolId !== debit.poolId || previous.item !== debit.item ||
      !Number.isSafeInteger(previous.remainderUnits) || previous.remainderUnits < 0 || previous.remainderUnits >= R2_LOSS_PRECISION ||
      !Number.isSafeInteger(previous.sequence) || previous.sequence < 1 || !previous.latest ||
      !Number.isSafeInteger(previous.latest.whole) || previous.latest.whole < 0)) return invalid("损失余量来源不可跨池使用");
  if (previous && debit.sequence === previous.sequence && digest === previous.latest.digest) {
    return { checkpoint: previous, whole: previous.latest.whole, apply: false };
  }
  if (debit.sequence !== (previous?.sequence ?? 0) + 1 || debit.eventId === previous?.latest.eventId) {
    return invalid("损失核销顺序或事件编号重复");
  }
  const total = units + (previous?.remainderUnits ?? 0);
  if (!Number.isSafeInteger(total)) return invalid("累计损失超出精确范围");
  const whole = Math.floor(total / R2_LOSS_PRECISION);
  if (whole > balance || debit.amount > balance) return invalid("损失超出当前余额，暂停核销");
  const fraction = total % R2_LOSS_PRECISION;
  const exhausted = balance === whole;
  const retiredUnits = (previous?.retiredUnits ?? 0) + (exhausted ? fraction : 0);
  if (!Number.isSafeInteger(retiredUnits) || retiredUnits < 0) return invalid("归档余量无效");
  const checkpoint: R2LossRemainder = { poolId: debit.poolId, item: debit.item, sequence: debit.sequence,
    remainderUnits: exhausted ? 0 : fraction, ...(retiredUnits ? { retiredUnits } : {}), latest: { eventId: debit.eventId, digest, whole } };
  return { checkpoint, whole, apply: true };
}
