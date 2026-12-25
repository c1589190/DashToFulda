import { z } from "zod";
import { INTENSITIES, ReadinessError, type ReadinessIntensity } from "../readiness/model.js";

const intent = z.enum(["probe", "hold", "deliberate", "urgent"]);
const ratio = z.number().finite().min(0).max(1);
const seconds = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const label = z.string().trim().min(1).max(240);
const level = z.enum(INTENSITIES);
const criterion = z.strictObject({ id: label, level, basis: label, intents: z.array(intent).min(1).optional(),
  minSeconds: seconds, minExposedFraction: ratio, minReinforcements: z.int().nonnegative() });
export const r2IntensityRules = z.strictObject({ schemaVersion: z.literal(1), basis: label,
  ordered: z.array(criterion).min(1), lossMultiplier: z.record(level, z.number().finite().positive().max(10)),
}).refine(rule => {
  const last = rule.ordered.at(-1)!;
  return last.level === "low" && !last.intents && last.minSeconds === 0 && last.minExposedFraction === 0 && last.minReinforcements === 0 &&
    new Set(rule.ordered.map(row => row.id)).size === rule.ordered.length &&
    rule.ordered.every((row, index) => index === 0 || INTENSITIES.indexOf(row.level) <= INTENSITIES.indexOf(rule.ordered[index - 1]!.level)) &&
    INTENSITIES.every((item, index) => index === 0 || rule.lossMultiplier[item] >= rule.lossMultiplier[INTENSITIES[index - 1]!]);
});
export type R2IntensityRules = z.infer<typeof r2IntensityRules>;
const facts = z.strictObject({ intent, durationSeconds: seconds.refine(value => value > 0), exposedFraction: ratio,
  reinforcements: z.int().nonnegative() });
const ruling = z.strictObject({ level, basis: label, refereeId: label });
export type R2IntensityFacts = z.infer<typeof facts>;
export type R2IntensityOverride = { level: ReadinessIntensity; basis: string; refereeId: string };

export function selectR2Intensity(input: R2IntensityRules, observation: R2IntensityFacts, override?: R2IntensityOverride) {
  const rules = r2IntensityRules.safeParse(input);
  const known = facts.safeParse(observation);
  const issued = override === undefined ? undefined : ruling.safeParse(override);
  if (!rules.success || !known.success || (issued && !issued.success)) {
    throw new ReadinessError("NEEDS_RULING", "缺少有效烈度表、接战投入或人工裁定依据");
  }
  const { intent, durationSeconds, exposedFraction, reinforcements } = known.data;
  const matched = rules.data.ordered.find(row => (!row.intents || row.intents.includes(intent)) && durationSeconds >= row.minSeconds &&
    exposedFraction >= row.minExposedFraction && reinforcements >= row.minReinforcements);
  if (!matched) throw new ReadinessError("NEEDS_RULING", "烈度表没有匹配项");
  const actual = issued?.data?.level ?? matched.level;
  return { level: actual, multiplier: rules.data.lossMultiplier[actual], matched: matched.id, automaticLevel: matched.level,
    basis: issued?.data?.basis ?? matched.basis, source: issued?.data ? "host" as const : "rules" as const,
    ...(issued?.data ? { refereeId: issued.data.refereeId } : {}) };
}
