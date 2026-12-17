import { FormationError, type EchelonId } from "./model.js";

export interface EchelonInfo {
  id: EchelonId;
  label: string;
  /** 标准编制级别符号（任务表：师 XX、旅 X、团 III、营 II、连 I、排 •••、班 ••）。 */
  symbol: string;
  /** milsymbol 第 12 位梯队代码。 */
  code: string;
  rank: number;
  verticalDefault: boolean;
  aliases?: readonly string[];
}

export const ECHELONS: readonly EchelonInfo[] = [
  { id: "theater", label: "战区", symbol: "XXXXXX", code: "M", rank: 0, verticalDefault: false, aliases: ["front", "theatre"] },
  { id: "armyGroup", label: "集团军群", symbol: "XXXXX", code: "L", rank: 1, verticalDefault: false, aliases: ["army-group", "army_group", "armygroup"] },
  { id: "army", label: "集团军", symbol: "XXXX", code: "K", rank: 2, verticalDefault: false },
  { id: "corps", label: "军", symbol: "XXX", code: "J", rank: 3, verticalDefault: false },
  { id: "division", label: "师", symbol: "XX", code: "I", rank: 4, verticalDefault: false },
  { id: "brigade", label: "旅", symbol: "X", code: "H", rank: 5, verticalDefault: false },
  { id: "regiment", label: "团", symbol: "III", code: "G", rank: 6, verticalDefault: false },
  { id: "battalion", label: "营", symbol: "II", code: "F", rank: 7, verticalDefault: false },
  { id: "company", label: "连", symbol: "I", code: "E", rank: 8, verticalDefault: false },
  { id: "platoon", label: "排", symbol: "•••", code: "D", rank: 9, verticalDefault: true },
  { id: "section", label: "分队", symbol: "•", code: "C", rank: 10, verticalDefault: true },
  { id: "squad", label: "班", symbol: "••", code: "B", rank: 11, verticalDefault: true },
  { id: "team", label: "火力组", symbol: "◦", code: "A", rank: 12, verticalDefault: true },
  { id: "individual", label: "单兵", symbol: "◦", code: "-", rank: 13, verticalDefault: true, aliases: ["single"] },
];

const BY_ID = new Map(ECHELONS.map((item) => [item.id.toLowerCase(), item]));
const BY_SYMBOL = new Map<string, EchelonInfo>();
for (const item of ECHELONS) {
  BY_SYMBOL.set(item.symbol, item);
  if (item.id === "company") BY_SYMBOL.set("I", item);
}
const BY_ALIAS = new Map<string, EchelonInfo>();
for (const item of ECHELONS) {
  BY_ALIAS.set(item.id.toLowerCase(), item);
  for (const alias of item.aliases ?? []) BY_ALIAS.set(alias.toLowerCase(), item);
}

export function echelonInfo(value: string | undefined | null): EchelonInfo | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const raw = value.trim();
  const direct = BY_ALIAS.get(raw.toLowerCase());
  if (direct) return direct;
  const symbol = BY_SYMBOL.get(raw);
  if (symbol) return symbol;
  return null;
}

export function normalizeEchelon(value: string): EchelonId {
  const info = echelonInfo(value);
  if (!info) {
    throw new FormationError("INVALID_ECHELON", `非法编制层级：${value}`);
  }
  return info.id;
}

export function echelonLabel(value: string | undefined | null): string {
  return echelonInfo(value)?.label ?? value ?? "未知层级";
}

export function echelonSymbol(value: string | undefined | null): string {
  return echelonInfo(value)?.symbol ?? "?";
}

export function echelonRank(value: string | undefined | null): number {
  return echelonInfo(value)?.rank ?? 99;
}

export function echelonCode(value: string | undefined | null): string {
  return echelonInfo(value)?.code ?? "-";
}

export function defaultVerticalForEchelon(value: string | undefined | null): boolean {
  return echelonInfo(value)?.verticalDefault ?? false;
}

export interface MilitarySystemPreset {
  id: string;
  label: string;
  country: string;
  typicalLevels: readonly EchelonId[];
  theaterLabel?: string;
  theaterSymbol?: string;
}

export const MILITARY_SYSTEMS: Record<string, MilitarySystemPreset> = {
  "us-army": {
    id: "us-army",
    label: "美军",
    country: "USA",
    typicalLevels: ["army", "corps", "division", "brigade", "battalion", "company", "platoon", "squad"],
  },
  "soviet-army": {
    id: "soviet-army",
    label: "苏军",
    country: "USSR",
    typicalLevels: ["armyGroup", "army", "division", "regiment", "battalion", "company", "platoon", "squad"],
  },
  "nato-generic": {
    id: "nato-generic",
    label: "北约通用",
    country: "NATO",
    typicalLevels: ["armyGroup", "army", "corps", "division", "brigade", "battalion", "company", "platoon", "squad"],
  },
};

export function systemPreset(id: string | undefined | null): MilitarySystemPreset | null {
  if (!id) return null;
  return MILITARY_SYSTEMS[id] ?? null;
}
