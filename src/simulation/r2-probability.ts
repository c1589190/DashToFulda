import { z } from "zod";
import { ReadinessError } from "../readiness/model.js";
import { digestOf } from "../storage/digest.js";

export const R2_OUTCOMES = ["a-decisive", "a-limited", "draw", "b-limited", "b-decisive"] as const;
export type R2Outcome = typeof R2_OUTCOMES[number];
export const r2ProbabilityRules = z.strictObject({
  baseDraw: z.number().finite().min(0).max(100),
  sensitivity: z.number().finite().positive(),
  decisiveShare: z.number().finite().min(0).max(1),
});
export type R2ProbabilityRules = z.infer<typeof r2ProbabilityRules>;
export const r2TableSchema = z.strictObject({
  weights: z.tuple([z.number().finite().positive(), z.number().finite().positive()]),
  rules: r2ProbabilityRules,
  cells: z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative()]),
});
export type R2ProbabilityTable = z.infer<typeof r2TableSchema>;

function unavailable(): never { throw new ReadinessError("NEEDS_RULING", "交战权重、战果表或原骰无效"); }

function roundEven(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  return fraction < 0.5 || (fraction === 0.5 && lower % 2 === 0) ? lower : lower + 1;
}

// 按规则文件及权重的十进制表示构造有理数；真半格与相邻浮点数不可用容差合并。
function fraction(value: number) {
  const [digits, exponent] = value.toExponential().split("e");
  const scale = Number(exponent) - Math.max(0, digits!.length - 2);
  return [BigInt(digits!.replace(".", "")) * 10n ** BigInt(Math.max(0, scale)), 10n ** BigInt(Math.max(0, -scale))] as const;
}
function nearest(n: bigint, d: bigint) {
  const q = n / d, twice = 2n * (n % d);
  return Number(q) + Number(twice > d || (twice === d && q % 2n === 1n));
}

export function buildR2ProbabilityTable(a: number, b: number, input: R2ProbabilityRules): R2ProbabilityTable {
  const rules = r2ProbabilityRules.safeParse(input);
  if (!rules.success || !Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return unavailable();
  const { baseDraw, sensitivity, decisiveShare } = rules.data;
  const ratio = Math.min(a, b) / Math.max(a, b);
  const [an, ad] = fraction(a), [bn, bd] = fraction(b), [dn, dd] = fraction(baseDraw);
  const x = an * bd, y = bn * ad;
  const draw = a === b ? 2 * roundEven(baseDraw / 2) : nearest(2n * dn * (x < y ? x : y), dd * (x + y));
  // 在对数域中计算胜率，不直接求幂或相加巨大权重。
  const logRatio = ratio >= 0.5 ? Math.log1p((a - b) / b) : Math.log(a) - Math.log(b);
  const delta = sensitivity * logRatio;
  const aShare = delta >= 0 ? 1 / (1 + Math.exp(-delta)) : Math.exp(delta) / (1 + Math.exp(delta));
  // 对常用整数指数精确求商；任意大或非整数指数仍使用有界的对数域路径。
  const k = Number.isInteger(sensitivity) && sensitivity <= 16 ? BigInt(sensitivity) : undefined;
  const aWins = k === undefined ? roundEven((100 - draw) * aShare) : nearest(BigInt(100 - draw) * x ** k, x ** k + y ** k);
  const bWins = 100 - draw - aWins;
  const [qn, qd] = fraction(decisiveShare);
  const aBig = Number(BigInt(aWins) * qn / qd), bBig = Number(BigInt(bWins) * qn / qd);
  return { weights: [a, b], rules: rules.data, cells: [aBig, aWins - aBig, draw, bWins - bBig, bBig] };
}

export function validateR2ProbabilityTable(value: unknown): R2ProbabilityTable {
  const parsed = r2TableSchema.safeParse(value);
  if (!parsed.success) return unavailable();
  const normalized = buildR2ProbabilityTable(...parsed.data.weights, parsed.data.rules);
  if (digestOf(normalized) !== digestOf(parsed.data)) return unavailable();
  return parsed.data;
}

export function outcomeForR2Roll(input: R2ProbabilityTable, roll: number): R2Outcome {
  const table = validateR2ProbabilityTable(input);
  if (!Number.isSafeInteger(roll) || roll < 1 || roll > 100) return unavailable();
  let end = 0;
  for (const [i, count] of table.cells.entries()) {
    end += count;
    if (roll <= end) return R2_OUTCOMES[i]!;
  }
  return unavailable();
}

/** 不把观察、无人防守或无投入当作一次掷骰。双方身份来自冻结行动，不按强弱互换。 */
export function classifyR2Contest(input: { exchangedFire: boolean; defending: boolean; aExposed: boolean; bExposed: boolean; a: number; b: number },
  rules: R2ProbabilityRules) {
  if (!input.defending) return { status: "check-control" as const };
  if (!input.exchangedFire || !input.aExposed || !input.bExposed) return { status: "no-contest" as const };
  if (input.a === 0 && input.b === 0) return { status: "no-contest" as const };
  return { status: "contest" as const, table: buildR2ProbabilityTable(input.a, input.b, rules) };
}
