import { randomInt } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ReadinessError } from "../readiness/model.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { withFileLock } from "../storage/lock.js";
import { resolveWorkspaceRoot } from "../storage/workspace.js";
import { outcomeForR2Roll, r2TableSchema, validateR2ProbabilityTable, type R2ProbabilityTable } from "./r2-probability.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.strictObject({ campaignId: z.string().min(1).max(200), openingSecond: z.int().nonnegative(),
  openingDigest: hash, rulesDigest: hash, engagementId: z.string().min(1).max(200) });
const originSchema = z.strictObject({ nodeId: z.string().min(1), roundDigest: hash, ordersDigest: hash, diceDigest: hash });
const draft = z.strictObject({ schemaVersion: z.literal(1), contest: identity, table: r2TableSchema,
  roll: z.int().min(1).max(100), digest: hash, origin: originSchema.optional() });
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
  if (digestOf(record) !== digest) return conflict();
  validateR2ProbabilityTable(record.table);
  return parsed.data;
}

export function r2DiceDraftName(contest: R2DiceAnchor): string {
  return `r2-${digestOf([contest.campaignId, contest.openingSecond, contest.engagementId])}.json`;
}

/** 持续同场始终传入首次锁表的锚点；仅隔离裁判/重推内部调用，不进入席位投影。 */
export function lockR2ContestDice(saveDir: string, input: R2DiceAnchor, locked: R2ProbabilityTable,
  draw: () => number = () => randomInt(1, 101), inherited?: R2OriginalDice, reviewOnly = false) {
  const contest = identity.safeParse(input);
  if (!contest.success) return conflict();
  const table = validateR2ProbabilityTable(locked);
  const original = inherited ? parseR2DiceDraft(inherited.record) : undefined;
  const origin = inherited && original ? originSchema.parse({ nodeId: inherited.nodeId, roundDigest: inherited.roundDigest,
    ordersDigest: inherited.ordersDigest, diceDigest: original.digest }) : undefined;
  if (original && (original.contest.campaignId !== input.campaignId || original.contest.rulesDigest !== input.rulesDigest ||
      original.contest.openingSecond !== input.openingSecond)) return conflict();
  const root = join(resolveWorkspaceRoot(saveDir), "drafts");
  mkdirSync(root, { recursive: true });
  const path = join(root, r2DiceDraftName(contest.data));
  return withFileLock(`${path}.lock`, conflict, () => {
    if (existsSync(path)) {
      let saved: R2DiceDraft;
      try { saved = parseR2DiceDraft(readJsonFile(path)); } catch { return conflict(); }
      if (digestOf(saved.contest) !== digestOf(contest.data) || digestOf(saved.table) !== digestOf(table) ||
          digestOf(saved.origin ?? null) !== digestOf(origin ?? null) || (original && saved.roll !== original.roll)) return conflict();
      return { record: saved, outcome: outcomeForR2Roll(saved.table, saved.roll), reused: true };
    }
    if (reviewOnly) throw new ReadinessError("NEEDS_RULING", "审签复算缺少原骰稿，请恢复隔离工作区");
    const roll = original?.roll ?? draw();
    const outcome = outcomeForR2Roll(table, roll);
    const record = { schemaVersion: 1 as const, contest: contest.data, table, roll, ...(origin ? { origin } : {}) };
    const saved: R2DiceDraft = { ...record, digest: digestOf(record) };
    writeJsonAtomic(path, saved);
    return { record: saved, outcome, reused: false };
  });
}
