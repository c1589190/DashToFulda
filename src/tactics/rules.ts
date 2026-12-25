import { z } from "zod";
import { COMBAT_DIMENSIONS } from "../formations/combat-definition.js";
import { digestOf } from "../storage/digest.js";
import { MATERIALS } from "../readiness/model.js";
import { compileTactic, TacticCompileError, type CompiledTactic, type TacticCompilerRules } from "./compiler.js";

export const TACTIC_PRESET_IDS = ["balanced", "armor-first", "infantry-first", "fire-cover", "anti-armor-ambush",
  "breakthrough", "hold-position", "preserve"] as const;
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const basis = z.string().trim().min(1).max(1024);
const priceKind = z.enum(["supply", "organization", "actionMinutes"]);
const tacticalRules = z.object({
  schemaVersion: z.literal(1), basis,
  efficiency: z.number().positive().max(1),
  sourceCap: z.number().positive().max(0.3), targetCap: z.number().positive().max(0.3),
  focuses: z.record(id, z.object({ basis, weights: z.record(id, z.number().positive().finite()) }).strict()),
  enhancements: z.record(id, z.object({ basis, cost: priceKind, target: z.enum(COMBAT_DIMENSIONS).exclude(["airDefense"]),
    pointsPerUnit: z.number().positive().finite(), material: z.enum(MATERIALS).optional() }).strict()
    .refine(price => price.material === undefined || price.cost === "supply")),
  presets: z.array(z.unknown()).length(TACTIC_PRESET_IDS.length),
}).strict();

export type TacticRules = ReturnType<typeof parseTacticRules>;
export type TacticPriceKind = z.infer<typeof priceKind>;

export function parseTacticRules(value: unknown) {
  const result = tacticalRules.safeParse(value);
  if (!result.success) throw new TacticCompileError(result.error.issues.map(issue => ({ path: issue.path.join(".") || "$", code: "INVALID_RULES" })));
  const policy = result.data;
  const priceByKind = new Map<TacticPriceKind, typeof policy.enhancements[string]>();
  for (const [key, price] of Object.entries(policy.enhancements)) {
    if (priceByKind.has(price.cost)) throw new TacticCompileError([{ path: `enhancements.${key}`, code: "AMBIGUOUS_PRICE" }]);
    priceByKind.set(price.cost, price);
  }
  const compiler: TacticCompilerRules = { digest: digestOf(policy), focusIds: Object.keys(policy.focuses), allowCost: priceByKind.size > 0 };
  const compile = (raw: unknown) => {
    const card = compileTactic(raw, compiler);
    for (const key of Object.keys(card.instructions.cost ?? {}) as TacticPriceKind[]) {
      if (!priceByKind.has(key)) throw new TacticCompileError([{ path: `cost.${key}`, code: "MISSING_PRICE" }]);
    }
    return card;
  };
  const presets = new Map<string, CompiledTactic>();
  for (const raw of policy.presets) {
    const card = compile(raw);
    const name = card.instructions.id;
    if (!TACTIC_PRESET_IDS.some(key => key === name) || presets.has(name)) {
      throw new TacticCompileError([{ path: "presets", code: "INVALID_PRESET_ID" }]);
    }
    if ((name === "balanced" || name === "preserve") &&
        (card.instructions.base !== "balanced" || card.instructions.cost || card.instructions.focus || card.instructions.exchange.length ||
        card.instructions.priority.length || card.instructions.limit || card.instructions.when.length || card.instructions.fallback ||
        (name === "balanced" && card.instructions.reserve > 0))) {
      throw new TacticCompileError([{ path: `presets.${name}`, code: "NON_TERMINAL_FALLBACK" }]);
    }
    presets.set(name, card);
  }
  return { policy, compiler, presets: presets as ReadonlyMap<string, CompiledTactic>, compile, priceByKind: priceByKind as ReadonlyMap<TacticPriceKind, typeof policy.enhancements[string]> };
}
