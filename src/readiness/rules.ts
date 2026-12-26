import { z } from "zod";
import type { CombatRuleRef } from "../model/combat-rules.js";
import { loadCombatManifest } from "../storage/combat-resources.js";
import { digestOf } from "../storage/digest.js";
import { assertReadinessSecond, INTENSITIES, MATERIALS, ReadinessError, type OperationalReadiness, type SupplyStock } from "./model.js";

export const MORALE_BANDS = ["collapse", "very-low", "low", "medium", "high", "very-high"] as const;
export type ReadinessMorale = typeof MORALE_BANDS[number];
const amount = z.number().finite().min(0).max(1e9);
const rate = z.number().finite().min(0).max(1e5);
const materialRates = z.strictObject({ fuel: rate, ammunition: rate, general: rate });
const stock = z.strictObject({ balance: amount, capacity: amount }).refine(item => item.balance <= item.capacity);
const supplyStockSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("simplified"), reserve: stock }),
  z.strictObject({ mode: z.literal("detailed"), materials: z.strictObject({ fuel: stock, ammunition: stock, general: stock }) }),
]);
export const readinessRulesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  basis: z.string().trim().min(1).max(240),
  openingOrganization: z.number().min(0).max(100).default(80),
  bands: z.array(z.strictObject({ lower: z.number().min(0).max(100), factor: rate })).length(6).default([
    { lower: 0, factor: 0.5 }, { lower: 15, factor: 0.75 }, { lower: 35, factor: 0.85 },
    { lower: 55, factor: 0.95 }, { lower: 75, factor: 1 }, { lower: 90, factor: 1.1 },
  ]),
  organizationRates: z.strictObject({ move: rate, forcedMarch: rate, safeHold: rate, rest: rate, exhaustedCutoff: rate })
    .default({ move: 1, forcedMarch: 3, safeHold: 2, rest: 5, exhaustedCutoff: 1 }),
  supply: z.strictObject({
    capacity: amount.default(72),
    ordinary: rate.default(1),
    intensity: z.record(z.enum(INTENSITIES), rate).default({ low: 2, normal: 2, high: 3, extreme: 4 }),
    refill: z.strictObject({ normal: rate, limited: rate }).default({ normal: 3, limited: 1 }),
    detailed: z.strictObject({
      /** 每标准消耗单位的任务物资，不和简化储备重复扣记。 */
      demand: z.strictObject({ hold: materialRates, move: materialRates, engage: materialRates }),
      /** 每标准补入单位可得到的各类别物资。 */
      refill: materialRates,
    }).optional(),
  }).default({ capacity: 72, ordinary: 1, intensity: { low: 2, normal: 2, high: 3, extreme: 4 }, refill: { normal: 3, limited: 1 } }),
}).superRefine((input, ctx) => {
  if (input.bands[0]?.lower !== 0 || input.bands.some((item, index) => index > 0 &&
      (item.lower <= input.bands[index - 1]!.lower || item.factor < input.bands[index - 1]!.factor))) {
    ctx.addIssue({ code: "custom", path: ["bands"], message: "六档下界须从零严格递增，倍率不得逆序" });
  }
  if (input.supply.refill.limited > input.supply.refill.normal) {
    ctx.addIssue({ code: "custom", path: ["supply", "refill"], message: "受限补入不能超过正常补入" });
  }
});
export type ReadinessRules = z.infer<typeof readinessRulesSchema>;

export function parseReadinessRules(input: unknown): ReadinessRules {
  const result = readinessRulesSchema.safeParse(input);
  if (!result.success) throw new ReadinessError("NEEDS_RULING", "缺少有效的 R2 战备与补给参数");
  return result.data;
}

export function readReadinessRules(saveDir: string, binding: CombatRuleRef): ReadinessRules {
  const manifest = loadCombatManifest(saveDir, binding);
  if (manifest.version !== "R2") throw new ReadinessError("NEEDS_RULING", "此节点未启用 R2 战备规则");
  return parseReadinessRules(manifest.rules.readiness);
}

export function organizationBand(rules: ReadinessRules, value: number) {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new ReadinessError("INVALID_READINESS", "组织度须为 0–100 的数值");
  let index = rules.bands.length - 1;
  while (index > 0 && rules.bands[index]!.lower > value) index--;
  return { morale: MORALE_BANDS[index]!, factor: rules.bands[index]!.factor };
}

export function validateReadinessBalance(state: OperationalReadiness): void {
  assertReadinessSecond(state?.settledSecond);
  if (state.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(state.rulesDigest) ||
      !Number.isFinite(state.organization) || state.organization < 0 || state.organization > 100 ||
      !supplyStockSchema.safeParse(state.supply).success || (state.flowShares!==undefined &&
        (!state.flowShares || typeof state.flowShares!=='object' || Array.isArray(state.flowShares) ||
          Object.entries(state.flowShares).some(([item,share])=>!['reserve','fuel','ammunition','general'].includes(item) ||
            !Number.isFinite(share) || share<0 || share>1+1e-9)))) {
    throw new ReadinessError("INVALID_READINESS", "部署组织度、规则摘要或库存不合法");
  }
}

export function assertReadinessRules(state: OperationalReadiness, rules: ReadinessRules): void {
  validateReadinessBalance(state);
  if (state.rulesDigest !== digestOf(rules)) throw new ReadinessError("READINESS_CONFLICT", "战备库存不能换用其他规则版本");
  if (state.supply.mode === "detailed" && !rules.supply.detailed) throw new ReadinessError("NEEDS_RULING", "详细补给缺少任务物资参数");
}

export function initializeReadiness(rules: ReadinessRules, atSecond: number,
  input: { organization?: number; supply?: SupplyStock } = {},
): OperationalReadiness {
  const supply = supplyStockSchema.safeParse(input.supply ?? {
    mode: "simplified", reserve: { capacity: rules.supply.capacity, balance: rules.supply.capacity },
  });
  if (!supply.success) throw new ReadinessError("INVALID_READINESS", "部署开局库存不合法");
  const state: OperationalReadiness = {
    schemaVersion: 1, rulesDigest: digestOf(rules), settledSecond: atSecond,
    organization: input.organization ?? rules.openingOrganization,
    // 分别解析各库存项，避免调用方复用同一对象时把扣费扩散到其他账目。
    supply: supply.data,
  };
  assertReadinessRules(state, rules);
  return state;
}
