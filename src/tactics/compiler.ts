import { z } from "zod";
import { COMBAT_DIMENSIONS } from "../formations/combat-definition.js";
import { digestOf } from "../storage/digest.js";

export const TACTIC_COMPILER_VERSION = 1;
export const TACTIC_GROUPS = ["armor", "infantry", "artillery", "antiArmor", "airDefense", "engineer"] as const;
const fallback = z.enum(["balanced", "preserve"]);
const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const dimension = z.enum(COMBAT_DIMENSIONS);
const directedPairs = new Set([
  "breakthrough:fireSupport", "fireSupport:breakthrough", "breakthrough:defense", "defense:breakthrough",
  "breakthrough:infantry", "infantry:breakthrough", "infantry:antiArmor", "antiArmor:infantry",
]);

const sourceSchema = z.object({
  id: identifier,
  version: integer(1, Number.MAX_SAFE_INTEGER).default(1),
  base: z.literal("balanced").default("balanced"),
  priority: z.array(z.enum(TACTIC_GROUPS)).max(TACTIC_GROUPS.length).default([]),
  exchange: z.array(z.tuple([dimension, dimension, integer(1, 30)])).max(4).default([]),
  commit: integer(1, 100).optional(),
  reserve: integer(0, 99).optional(),
  frontWeights: z.strictObject({north:integer(0,100).optional(),south:integer(0,100).optional(),
    east:integer(0,100).optional(),west:integer(0,100).optional()}).optional(),
  cost: z.object({ supply: integer(1, 100).optional(), organization: integer(1, 100).optional(),
    actionMinutes: integer(1, 1440).optional() }).strict().optional(),
  limit: z.object({ actionMinutes: integer(1, 1440) }).strict().optional(),
  when: z.array(z.object({ field: z.enum(["organization", "reserveHours"]), operator: z.literal("lt"),
    value: z.number().finite().nonnegative(), fallback }).strict()).max(2).default([]),
  fallback: fallback.optional(),
  focus: identifier.optional(),
}).strict();

export interface TacticCompilerRules {
  /** 已锁定的剧本规则和经其批准的侧重、强化。 */
  digest: string;
  focusIds: readonly string[];
  allowCost: boolean;
}

export interface TacticIssue { path: string; code: string }
export class TacticCompileError extends Error {
  readonly code = "INVALID_TACTIC";
  constructor(readonly issues: readonly TacticIssue[]) {
    super("战术卡字段或预算无效");
  }
}

export type CompiledTactic = ReturnType<typeof compileTactic>;

/** 只处理 JSON 声明，不接受客户端提交的中间表示或运行时数据。 */
export function compileTactic(value: unknown, rules: TacticCompilerRules) {
  if (!/^[a-f0-9]{64}$/.test(rules.digest)) throw new TacticCompileError([{ path: "rules", code: "RULES_UNBOUND" }]);
  const source = sourceSchema.safeParse(value);
  if (!source.success) {
    throw new TacticCompileError(source.error.issues.flatMap(issue => {
      const path = issue.path.map(String).join(".");
      return issue.code === "unrecognized_keys" ? issue.keys.map(key => ({ path: path ? `${path}.${key}` : key, code: "UNKNOWN_FIELD" })) :
        [{ path: path || "$", code: "INVALID_FIELD" }];
    }));
  }
  const card = source.data;
  const issues: TacticIssue[] = [];
  const add = (path: string, code: string) => issues.push({ path, code });
  const seenGroups = new Set<string>();
  card.priority.forEach((group, index) => {
    if (seenGroups.has(group)) add(`priority.${index}`, "DUPLICATE_GROUP");
    seenGroups.add(group);
  });
  const from = new Set<string>(), to = new Set<string>(), pairs = new Set<string>();
  let total = 0;
  card.exchange.forEach(([a, b, fraction], index) => {
    const pair = `${a}:${b}`;
    if (!directedPairs.has(pair)) add(`exchange.${index}`, "FORBIDDEN_EXCHANGE");
    if (pairs.has(pair)) add(`exchange.${index}`, "DUPLICATE_EXCHANGE");
    pairs.add(pair); from.add(a); to.add(b); total += fraction;
  });
  if ([...from].some(dim => to.has(dim))) add("exchange", "EXCHANGE_CHAIN_OR_CYCLE");
  if (from.size > 2 || to.size > 2 || total > 30) add("exchange", "EXCHANGE_BUDGET");
  const commit = card.commit ?? 100 - (card.reserve ?? 0);
  const reserve = card.reserve ?? 100 - commit;
  if (commit + reserve !== 100) add("reserve", "SHARES_NOT_COMPLEMENTARY");
  if (card.cost && (!rules.allowCost || Object.keys(card.cost).length === 0)) add("cost", "COST_NOT_APPROVED");
  if (card.limit && (card.cost?.actionMinutes ?? 0) > card.limit.actionMinutes) add("cost.actionMinutes", "ACTION_LIMIT");
  if (card.focus && !rules.focusIds.includes(card.focus)) add("focus", "UNKNOWN_FOCUS");
  const fields = new Set<string>();
  card.when.forEach((condition, index) => {
    if (fields.has(condition.field)) add(`when.${index}.field`, "DUPLICATE_CONDITION");
    fields.add(condition.field);
    if (condition.field === "organization" && condition.value > 100) add(`when.${index}.value`, "ORGANIZATION_RANGE");
  });
  if (issues.length) throw new TacticCompileError(issues);
  const instructions = {
    id: card.id, version: card.version, base: card.base, priority: card.priority,
    exchange: card.exchange.map(([source, target, percent]) => ({ source, target, ratio: percent / 100 }))
      .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0)),
    commit: commit / 100, reserve: reserve / 100, when: card.when,
    ...(card.frontWeights ? {frontWeights:card.frontWeights} : {}),
    ...(card.cost ? { cost: card.cost } : {}), ...(card.limit ? { limit: card.limit } : {}),
    ...(card.focus ? { focus: card.focus } : {}), ...(card.fallback ? { fallback: card.fallback } : {}),
  };
  const content = { compilerVersion: TACTIC_COMPILER_VERSION, rulesDigest: rules.digest, instructions };
  return { ...content, digest: digestOf(content) };
}
