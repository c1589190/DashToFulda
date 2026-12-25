import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { digestOf, sha256Hex } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { resolveWorkspaceRoot } from "../storage/workspace.js";
import { TrialError } from "./errors.js";
import type { R1DiceRecord, DicePairInput } from "./r1-types.js";
import { diceModifierFromSum, isDiceValue } from "./r1-time.js";

export interface R1DraftFile {
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  rulesBindings: Record<string, string>;
  dice: Record<string, R1DiceRecord>;
  updatedAt?: string;
}

function padHour(hour: number): string {
  return String(hour).padStart(3, "0");
}

export function normalizeDicePair(input: DicePairInput | undefined, phase: "summary" = "summary"): [number, number] {
  if (input === undefined) {
    throw new TrialError("INVALID_DICE", phase, "缺少原骰");
  }
  let values: unknown;
  if (Array.isArray(input)) values = input;
  else if (input && typeof input === "object") {
    if ("d1" in input && "d2" in input) values = [input.d1, input.d2];
    else if ("dice" in input && Array.isArray(input.dice)) values = input.dice;
  }
  if (
    !Array.isArray(values) ||
    values.length !== 2 ||
    !isDiceValue(values[0]) ||
    !isDiceValue(values[1])
  ) {
    throw new TrialError("INVALID_DICE", phase, "原骰必须为两个 1–6 的整数");
  }
  return [values[0], values[1]];
}

export class R1DraftStore {
  readonly rootDir: string;

  constructor(rootDir: string, readonly resolveOriginal?: (params: ResolveDiceParams) =>
    { record: R1DiceRecord; source: NonNullable<R1DiceRecord["replaySource"]> } | undefined) {
    this.rootDir = resolveWorkspaceRoot(resolve(rootDir));
  }

  filePath(campaignId: string, openingHour: number): string {
    const suffix = digestOf({ campaignId }).slice(0, 8);
    return join(this.rootDir, "drafts", `H${padHour(openingHour)}-${suffix}.json`);
  }

  read(campaignId: string, openingHour: number): R1DraftFile | null {
    const path = this.filePath(campaignId, openingHour);
    if (!existsSync(path)) return null;
    let raw: Partial<R1DraftFile>;
    try {
      raw = readJsonFile<Partial<R1DraftFile>>(path);
    } catch {
      return null;
    }
    if (
      !raw ||
      raw.schemaVersion !== 1 ||
      raw.campaignId !== campaignId ||
      raw.openingHour !== openingHour ||
      typeof raw.rulesBindings !== "object" ||
      typeof raw.dice !== "object"
    ) {
      return null;
    }
    return raw as R1DraftFile;
  }

  write(file: R1DraftFile): void {
    const path = this.filePath(file.campaignId, file.openingHour);
    mkdirSync(join(this.rootDir, "drafts"), { recursive: true });
    writeJsonAtomic(path, { ...file, updatedAt: new Date().toISOString() });
  }

  ensureRulesBinding(
    campaignId: string,
    openingHour: number,
    rulesDigest: string,
    rulesContentDigest: string,
  ): R1DraftFile {
    const existing = this.read(campaignId, openingHour);
    const file: R1DraftFile =
      existing ?? {
        schemaVersion: 1,
        campaignId,
        openingHour,
        rulesBindings: {},
        dice: {},
      };
    const bound = file.rulesBindings[rulesDigest];
    if (bound !== undefined && bound !== rulesContentDigest) {
      throw new TrialError(
        "RULES_DIGEST_MISMATCH",
        "summary",
        "相同 rulesDigest 的规则内容已改变，须另存规则版本",
        { details: { rulesDigest } },
      );
    }
    if (bound === undefined) {
      file.rulesBindings[rulesDigest] = rulesContentDigest;
      this.write(file);
    }
    return file;
  }
}

export interface ResolveDiceParams {
  campaignId: string;
  openingHour: number;
  openingDigest: string;
  rulesDigest: string;
  rulesContentDigest: string;
  eventId: string;
  purpose: string;
  dice?: DicePairInput;
  sequence?: number;
}

export function diceKey(params: {
  campaignId: string;
  openingHour: number;
  openingDigest: string;
  eventId: string;
  purpose: string;
}): string {
  return `${params.campaignId}|H${params.openingHour}|${params.openingDigest}|${params.eventId}|${params.purpose}`;
}

function deterministicDice(key: string): [number, number] {
  const hash = sha256Hex(key);
  const d1 = (parseInt(hash.slice(0, 8), 16) % 6) + 1;
  const d2 = (parseInt(hash.slice(8, 16), 16) % 6) + 1;
  return [d1, d2];
}

export function recordDice(
  params: Omit<ResolveDiceParams, "rulesDigest" | "rulesContentDigest"> & {
    key: string;
    dice: [number, number];
    source: R1DiceRecord["source"];
  },
): R1DiceRecord {
  const sum = params.dice[0] + params.dice[1];
  return {
    key: params.key,
    campaignId: params.campaignId,
    openingHour: params.openingHour,
    openingDigest: params.openingDigest,
    eventId: params.eventId,
    purpose: params.purpose,
    dice: [...params.dice] as [number, number],
    sum,
    modifier: diceModifierFromSum(sum),
    source: params.source,
    ...(params.sequence !== undefined ? { sequence: params.sequence } : {}),
  };
}

export function resolveR1Dice(
  store: R1DraftStore | undefined,
  params: ResolveDiceParams,
): R1DiceRecord {
  const original = store?.resolveOriginal?.(params);
  const file = store?.ensureRulesBinding(
    params.campaignId,
    params.openingHour,
    params.rulesDigest,
    params.rulesContentDigest,
  );
  const key = diceKey(params);
  const existing = file?.dice[key];
  if (original) {
    const dice = normalizeDicePair(original.record.dice);
    if ((params.dice !== undefined && normalizeDicePair(params.dice).some((value, index) => value !== dice[index])) ||
        (existing && (existing.dice.some((value, index) => value !== dice[index]) ||
          (existing.replaySource && digestOf(existing.replaySource) !== digestOf(original.source))))) {
      throw new TrialError("ORIGINAL_DICE_MISMATCH", "summary", "已确认同场原骰与分支输入不一致");
    }
    const record = { ...recordDice({ ...params, key, dice, source: original.record.source }), replaySource: original.source };
    if (store && file && (!existing || digestOf(existing) !== digestOf(record))) {
      file.dice[key] = record;
      store.write(file);
    }
    return record;
  }
  if (existing) {
    if (params.dice !== undefined) {
      const input = normalizeDicePair(params.dice);
      if (input[0] !== existing.dice[0] || input[1] !== existing.dice[1]) {
        throw new TrialError(
          "ORIGINAL_DICE_MISMATCH",
          "summary",
          "重试或拆段不得重抽原骰",
          { details: { eventId: params.eventId, purpose: params.purpose } },
        );
      }
    }
    return { ...existing, dice: [...existing.dice] as [number, number] };
  }
  let record: R1DiceRecord;
  if (params.dice !== undefined) {
    const dice = normalizeDicePair(params.dice);
    record = recordDice({ ...params, key, dice, source: "input" });
  } else if (store && file) {
    const deterministic = deterministicDice(key);
    record = recordDice({ ...params, key, dice: deterministic, source: "deterministic" });
  } else {
    const deterministic = deterministicDice(key);
    record = recordDice({ ...params, key, dice: deterministic, source: "deterministic" });
  }
  if (store && file) {
    file.dice[key] = record;
    store.write(file);
  }
  return record;
}
