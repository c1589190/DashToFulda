import { randomInt } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ReadinessError } from "../readiness/model.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { withFileLock } from "../storage/lock.js";
import { resolveWorkspaceRoot } from "../storage/workspace.js";
import { outcomeForR2Roll, R2_OUTCOMES, r2TableSchema, validateR2ProbabilityTable, type R2ProbabilityTable } from "./r2-probability.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.strictObject({ campaignId: z.string().min(1).max(200), openingSecond: z.int().nonnegative(),
  openingDigest: hash, rulesDigest: hash, engagementId: z.string().min(1).max(200) });
const originSchema = z.strictObject({ nodeId: z.string().min(1), roundDigest: hash, ordersDigest: hash, diceDigest: hash,
  preservedOutcome: z.strictObject({ operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), reason: z.string().max(1000).regex(/\S/) }).optional() });
const rollSchema = z.int().min(1).max(100);
const outcomeSchema = z.enum(R2_OUTCOMES);
const rulingMeta = z.strictObject({ operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  refereeId: z.string().max(200).regex(/\S/), decidedAt: z.iso.datetime(), basis: z.string().max(1000).regex(/\S/) });
const rollingRuling = z.discriminatedUnion("mode", [
  rulingMeta.extend({ mode: z.literal("independent") }),
  rulingMeta.extend({ mode: z.literal("specified"), roll: rollSchema, source: z.enum(["gm", "external"]) }),
]);
const directRuling = rulingMeta.extend({ mode: z.literal("outcome"), outcome: outcomeSchema });
const rulingSchema = z.discriminatedUnion("mode", [...rollingRuling.options, directRuling]);
const parameterId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const parameterSource = z.strictObject({ operationId: parameterId, diceDigest: hash });
const base = z.strictObject({ schemaVersion: z.literal(1), contest: identity, table: r2TableSchema, digest: hash, origin: originSchema.optional(),
  submission:z.strictObject({eventId:hash,mode:z.enum(['manual','auto']),actor:z.string().min(1),at:z.iso.datetime()}).optional(),
  parameterSource: parameterSource.optional() });
export type R2ParameterRevision = { operationId: string; priorOperationId?: string };
const draft = z.union([
  base.extend({ roll: rollSchema, outcome: z.never().optional(), ruling: rollingRuling.optional() }),
  base.extend({ roll: z.never().optional(), outcome: outcomeSchema, ruling: directRuling.optional() }),
]);
export type R2ContestRuling = z.infer<typeof rulingSchema>;
export type R2DiceAnchor = z.infer<typeof identity>;
export type R2DiceDraft = z.infer<typeof draft>;
export type R2OriginalDice = Omit<z.infer<typeof originSchema>, "diceDigest"> & { record: R2DiceDraft };

function conflict(): never {
  throw new ReadinessError("NEEDS_RULING", "原战果表或骰稿不匹配，请检查原交战依据或走更正重推");
}

export function parseR2DiceDraft(value: unknown): R2DiceDraft {
  const parsed = draft.safeParse(value);
  if (!parsed.success) return conflict();
  const { digest, ...record } = parsed.data;
  if (digestOf(record) !== digest ||
      (record.ruling?.mode === "specified" && record.roll !== record.ruling.roll) ||
      (record.ruling?.mode === "outcome" && record.outcome !== record.ruling.outcome) ||
      (record.ruling?.mode === "independent" && !record.origin) ||
      (record.origin?.preservedOutcome && (record.ruling || !record.outcome)) ||
      (record.parameterSource && record.ruling) ||
      (record.outcome && !record.ruling && !record.origin && !record.parameterSource)) return conflict();
  validateR2ProbabilityTable(record.table);
  return parsed.data;
}

export function r2DiceDraftName(contest: R2DiceAnchor, operationId?: string): string {
  return `r2-${digestOf([contest.campaignId, contest.openingSecond, contest.engagementId, ...(operationId ? [operationId] : [])])}.json`;
}

export function r2DraftOutcome(record: R2DiceDraft) {
  return record.outcome ?? outcomeForR2Roll(record.table, record.roll!);
}

/** 持续同场始终传入首次锁表的锚点；仅隔离裁判/重推内部调用，不进入席位投影。 */
export function lockR2ContestDice(saveDir: string, input: R2DiceAnchor, locked: R2ProbabilityTable,
  draw: import('./interactive-dice.js').DiceDraw = () => randomInt(1, 101), inherited?: R2OriginalDice, reviewOnly = false, choice?: R2ContestRuling,
  revision?: R2ParameterRevision) {
  const contest = identity.safeParse(input);
  const selected = rulingSchema.optional().safeParse(choice);
  if (!contest.success || !selected.success) return conflict();
  const ruling = selected.data;
  const table = validateR2ProbabilityTable(locked);
  const original = inherited ? parseR2DiceDraft(inherited.record) : undefined;
  const retained = inherited?.preservedOutcome;
  const origin = inherited && original ? originSchema.parse({ nodeId: inherited.nodeId, roundDigest: inherited.roundDigest,
    ordersDigest: inherited.ordersDigest, diceDigest: original.digest, ...(retained !== undefined ? { preservedOutcome: retained } : {}) }) : undefined;
  if (original && (original.contest.campaignId !== input.campaignId || original.contest.rulesDigest !== input.rulesDigest ||
      original.contest.openingSecond !== input.openingSecond)) return conflict();
  if ((ruling?.mode === "independent" && !origin) || (retained && ruling)) return conflict();
  const root = join(resolveWorkspaceRoot(saveDir), "drafts");
  let parameter: z.infer<typeof parameterSource> | undefined;
  let prior = original;
  if (revision) {
    if (ruling || !parameterId.safeParse(revision.operationId).success || revision.priorOperationId === revision.operationId ||
        !parameterId.optional().safeParse(revision.priorOperationId).success) return conflict();
    if (!prior) {
      try { prior = parseR2DiceDraft(readJsonFile(join(root, r2DiceDraftName(contest.data, revision.priorOperationId)))); }
      catch { return conflict(); }
      if (digestOf(prior.contest) !== digestOf(contest.data)) return conflict();
    }
    parameter = { operationId: revision.operationId, diceDigest: prior.digest };
  }
  const fixed = retained && original ? { outcome: r2DraftOutcome(original) } :
    ruling?.mode === "specified" ? { roll: ruling.roll } : ruling?.mode === "outcome" ? { outcome: ruling.outcome } :
    !ruling && prior ? prior.roll === undefined ? { outcome: prior.outcome } : { roll: prior.roll } : undefined;
  mkdirSync(root, { recursive: true });
  const path = join(root, r2DiceDraftName(contest.data, ruling?.operationId ?? parameter?.operationId ?? origin?.preservedOutcome?.operationId));
  return withFileLock(`${path}.lock`, conflict, () => {
    if (existsSync(path)) {
      let saved: R2DiceDraft;
      try { saved = parseR2DiceDraft(readJsonFile(path)); } catch { return conflict(); }
      if (digestOf(saved.contest) !== digestOf(contest.data) || digestOf(saved.table) !== digestOf(table) ||
          digestOf(saved.origin ?? null) !== digestOf(origin ?? null) || digestOf(saved.ruling ?? null) !== digestOf(ruling ?? null) ||
          digestOf(saved.parameterSource ?? null) !== digestOf(parameter ?? null) ||
          (fixed && (saved.roll !== fixed.roll || saved.outcome !== fixed.outcome))) return conflict();
      return { record: saved, outcome: r2DraftOutcome(saved), reused: true };
    }
    if (reviewOnly) throw new ReadinessError("NEEDS_RULING", "审签复算缺少原骰稿，请恢复隔离工作区");
    const selectedRoll = fixed ?? draw(contest.data,table);
    const record = { schemaVersion: 1 as const, contest: contest.data, table, ...(typeof selectedRoll==='number'?{roll:selectedRoll}:selectedRoll),
      ...(origin ? { origin } : {}), ...(ruling ? { ruling } : {}), ...(parameter ? { parameterSource: parameter } : {}) };
    const saved = parseR2DiceDraft({ ...record, digest: digestOf(record) });
    writeJsonAtomic(path, saved);
    return { record: saved, outcome: r2DraftOutcome(saved), reused: false };
  });
}
