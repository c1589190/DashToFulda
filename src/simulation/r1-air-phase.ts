import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { isSide } from "../model/types.js";
import { TrialError } from "./errors.js";
import { freezeOpeningCoefficients } from "./facilities.js";
import { resolveR1Rules } from "./r1-rules.js";
import { diceModifierFromSum, toGameSeconds } from "./r1-time.js";
import { allocationWindow } from "./r1-air-window.js";
import { recordDice } from "./r1-draft-store.js";
import { digestOf } from "../storage/digest.js";
import type {
  AirInput,
  AirPhaseOutcome,
  AirShare,
  AirSuperiority,
  FrozenAirShare,
  MissionType,
  RefereeInput,
  Theater,
  TimeWindow,
} from "./types.js";
import type {
  AirSuperiorityTier,
  DicePairInput,
  R1AirAllocationRecord,
  R1AirCardComputed,
  R1AirCardInput,
  R1AirSituation,
  R1DiceRecord,
  R1Rules,
} from "./r1-types.js";

import { activeTheaters } from '../model/types.js';
const MISSIONS: readonly MissionType[] = ["cap", "close-support", "independent-strike"];

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

const TIER_COEFFICIENTS: Record<AirSuperiorityTier, number> = {
  absolute: 1.3,
  advantage: 1.15,
  contested: 1,
  disadvantage: 0.7,
  lost: 0.3,
};

const TIER_ORDER: Record<AirSuperiorityTier, number> = {
  absolute: 4,
  advantage: 3,
  contested: 2,
  disadvantage: 1,
  lost: 0,
};

export function tierFromRatio(ratio: number): AirSuperiorityTier {
  if (!Number.isFinite(ratio) || ratio < 0) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3A", "制空比值无效");
  }
  if (ratio >= 2 - 1e-12) return "absolute";
  if (ratio >= 1.3 - 1e-12) return "advantage";
  if (ratio >= 0.8 - 1e-12) return "contested";
  if (ratio >= 0.5 - 1e-12) return "disadvantage";
  return "lost";
}

export function tierCoefficient(tier: AirSuperiorityTier): number {
  return TIER_COEFFICIENTS[tier];
}

export function reciprocalTier(tier: AirSuperiorityTier): AirSuperiorityTier {
  switch (tier) {
    case "absolute":
      return "lost";
    case "advantage":
      return "disadvantage";
    case "contested":
      return "contested";
    case "disadvantage":
      return "advantage";
    case "lost":
      return "absolute";
  }
}

export function projectLegacySuperiority(
  redTier: AirSuperiorityTier,
  blueTier: AirSuperiorityTier,
): AirSuperiority {
  const red = TIER_ORDER[redTier];
  const blue = TIER_ORDER[blueTier];
  if (red >= TIER_ORDER.advantage && red > blue) return "red";
  if (blue >= TIER_ORDER.advantage && blue > red) return "blue";
  if (red === TIER_ORDER.contested && blue === TIER_ORDER.disadvantage) return "red";
  if (blue === TIER_ORDER.contested && red === TIER_ORDER.disadvantage) return "blue";
  return "contested";
}

export interface R1AirPhaseOptions {
  decisionEffectiveHour?: number;
  reconConsumedEffectiveSorties?: Partial<Record<Side, number>>;
  reconShareIds?: string[];
  reconAirUse?: Array<{
    taskId?: string;
    side: Side;
    shareId?: string;
    cardId?: string;
    baseId?: string;
    effectiveSorties: number;
  }>;
  reconByCard?: Partial<Record<Side, Record<string, number>>>;
  dice?: Partial<Record<Theater, DicePairInput>> | DicePairInput;
  resolveDice?: (theater: Theater, input?: DicePairInput) => R1DiceRecord;
  openingDigest?: string;
}

function isTier(value: unknown): value is AirSuperiorityTier {
  return typeof value === "string" && value in TIER_COEFFICIENTS;
}

function rawDiceForTheater(
  input: R1AirPhaseOptions["dice"],
  theater: Theater,
): DicePairInput | undefined {
  if (input === undefined) return undefined;
  if (Array.isArray(input)) return input as DicePairInput;
  if (typeof input === "object" && input !== null) {
    const record = input as Record<string, unknown>;
    if ("d1" in record && "d2" in record) return input as DicePairInput;
    if ("dice" in record) return input as DicePairInput;
    return (record as Partial<Record<Theater, DicePairInput>>)[theater];
  }
  return undefined;
}

function cardInputValue(raw: R1AirCardInput, keys: string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined) return raw[key];
  }
  return undefined;
}

function resolveCard(
  raw: R1AirCardInput,
  index: number,
  state: CampaignState,
  rules: R1Rules,
  openingCoefficients: Record<string, number>,
  referee: RefereeInput,
): R1AirCardComputed & { weatherMultiplier: number } {
  const baseId = typeof raw.baseId === "string" ? raw.baseId : "";
  const base = state.airbases[baseId];
  if (!base) {
    throw new TrialError("UNKNOWN_AIRBASE", "3A", `航空牌 ${index} 引用未知机场`);
  }
  const side = raw.side ?? base.side;
  if (side === 'civilian' || side !== base.side) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3A", "航空牌阵营与机场不一致");
  }
  if (raw.side && raw.side !== side) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3A", "航空牌阵营无效");
  }
  const cardId =
    typeof (raw.cardId ?? raw.id) === "string" && (raw.cardId ?? raw.id)
      ? String(raw.cardId ?? raw.id)
      : `${side}:${baseId}`;
  const nRaw = cardInputValue(raw, ["maxSorties", "sortieBase", "N"]);
  if (typeof nRaw !== "number" || !Number.isFinite(nRaw) || nRaw < 0) {
    throw new TrialError("NEEDS_RULING", "3A", `航空牌 ${cardId} 缺少满额架次基数`, {
      missing: [`air.cards[${index}].maxSorties`],
    });
  }
  const strengthRaw =
    raw.strengthPercent ??
    (raw.strength !== undefined ? (raw.strength <= 1 ? raw.strength * 100 : raw.strength) : 100);
  if (
    typeof strengthRaw !== "number" ||
    !Number.isFinite(strengthRaw) ||
    strengthRaw < 0 ||
    strengthRaw > 1000
  ) {
    throw new TrialError("NEEDS_RULING", "3A", `航空牌 ${cardId} 战力百分数无效`, {
      missing: [`air.cards[${index}].strengthPercent`],
    });
  }
  const baseRateRaw =
    raw.baseRate ??
    raw.R ??
    rules.air?.baseRate?.[side] ??
    (side === "red" ? 0.6 : 0.7);
  if (typeof baseRateRaw !== "number" || !Number.isFinite(baseRateRaw) || baseRateRaw < 0) {
    throw new TrialError("NEEDS_RULING", "3A", `航空牌 ${cardId} 缺少有效出动率`, {
      missing: [`air.cards[${index}].baseRate`],
    });
  }
  let weatherMultiplier = cabWeather(raw, referee, rules);
  if (typeof weatherMultiplier !== "number" || !Number.isFinite(weatherMultiplier) || weatherMultiplier < 0) {
    throw new TrialError("NEEDS_RULING", "3A", `航空牌 ${cardId} 天气乘数无效`, {
      missing: [`air.cards[${index}].weatherMultiplier`],
    });
  }
  const openingCoefficient = openingCoefficients[baseId] ?? 0;
  const capacity = Math.max(
    0,
    Math.floor(
      nRaw * (strengthRaw / 100) * baseRateRaw * weatherMultiplier * openingCoefficient + 1e-9,
    ),
  );
  return {
    cardId,
    side,
    baseId,
    maxSorties: nRaw,
    strengthPercent: strengthRaw,
    baseRate: baseRateRaw,
    weatherMultiplier,
    openingCoefficient,
    capacity,
    reconConsumed: 0,
    remainingCapacity: capacity,
    capReserved: 0,
    taskBaseAllocated: 0,
    unallocatedBase: capacity,
    unallocatedEffective: capacity,
  };
}

function cabWeather(raw: R1AirCardInput, referee: RefereeInput, rules: R1Rules): number {
  const explicit = raw.weatherMultiplier ?? raw.W;
  if (explicit !== undefined) return explicit;
  const bad =
    raw.weather === "bad" ||
    referee.air.weather === "bad" ||
    rules.weather === "bad";
  return bad ? rules.air?.weatherBadMultiplier ?? 0.8 : 1;
}

function buildInitialSituation(
  referee: RefereeInput,
  rules: R1Rules,
  theaters: readonly Theater[],
): R1AirSituation | undefined {
  const initial = referee.air.initialSituation;
  if (initial) {
    if (
      initial.version !== 1 ||
      !initial.theaters ||
      theaters.some(
        (theater) =>
          !initial.theaters[theater] ||
          !isTier(initial.theaters[theater].redTier) ||
          !isTier(initial.theaters[theater].blueTier),
      )
    ) {
      throw new TrialError("NEEDS_RULING", "3A", "期初空情缺少五档记录", {
        missing: ["air.initialSituation"],
      });
    }
    return structuredClone(initial);
  }
  if (!rules.initialSuperiority && !rules.initialSupportCoefficients) return undefined;
  const output: R1AirSituation = {
    version: 1,
    updatedAtHour: -1,
    theaters: {} as R1AirSituation["theaters"],
  };
  for (const theater of theaters) {
    const raw = (rules.initialSuperiority ?? {})[theater] as unknown;
    let redTier: AirSuperiorityTier;
    let blueTier: AirSuperiorityTier;
    if (typeof raw === "string" && isTier(raw)) {
      redTier = raw;
      blueTier = reciprocalTier(raw);
    } else if (
      raw &&
      typeof raw === "object" &&
      isTier((raw as { red?: unknown }).red) &&
      isTier((raw as { blue?: unknown }).blue)
    ) {
      redTier = (raw as { red: AirSuperiorityTier }).red;
      blueTier = (raw as { blue: AirSuperiorityTier }).blue;
    } else if (raw === undefined) {
      // 仅当该战区活跃且需要时再报缺失；这里先标记，由调用方检查。
      continue;
    } else {
      throw new TrialError("NEEDS_RULING", "3A", "旧三态空情不足，需给出初始五档及系数", {
        missing: [`air.initialSituation.${theater}`],
      });
    }
    const supportRed =
      rules.initialSupportCoefficients?.red?.[theater] ??
      TIER_COEFFICIENTS[redTier];
    const supportBlue =
      rules.initialSupportCoefficients?.blue?.[theater] ??
      TIER_COEFFICIENTS[blueTier];
    output.theaters[theater] = {
      redTier,
      blueTier,
      coefficients: { red: TIER_COEFFICIENTS[redTier], blue: TIER_COEFFICIENTS[blueTier] },
      supportCoefficient: { red: supportRed, blue: supportBlue },
      idleRounds: 0,
    };
  }
  output.legacySuperiority = {
    fulda: "contested",
    northag: "contested",
  };
  for (const theater of theaters) {
    const item = output.theaters[theater];
    if (item) {
      output.legacySuperiority[theater] = projectLegacySuperiority(item.redTier, item.blueTier);
    }
  }
  return output;
}

function cloneSituation(situation: R1AirSituation): R1AirSituation {
  return structuredClone(situation);
}

function resolveReconByCard(
  cards: R1AirCardComputed[],
  side: Side,
  totalP: number,
  options: R1AirPhaseOptions,
  referee: RefereeInput,
): Record<string, number> {
  const sideCards = cards.filter((card) => card.side === side);
  const result: Record<string, number> = {};
  for (const card of sideCards) result[card.cardId] = 0;
  if (totalP === 0) return result;
  const reconUse = (options.reconAirUse ?? []).filter((item) => item.side === side);
  if (reconUse.length > 0) {
    for (const use of reconUse) {
      let card: R1AirCardComputed | undefined;
      if (use.cardId) card = sideCards.find((item) => item.cardId === use.cardId);
      else if (use.baseId) {
        const matches = sideCards.filter((item) => item.baseId === use.baseId);
        if (matches.length === 1) card = matches[0];
        else if (matches.length > 1) {
          throw new TrialError("NEEDS_RULING", "3A", "侦察消耗缺少分牌来源", {
            missing: [`air.reconAllocation.${side}.${use.baseId}`],
          });
        }
      }
      if (!card) {
        throw new TrialError("NEEDS_RULING", "3A", "侦察消耗无法归属航空牌", {
          missing: [`air.reconAllocation.${side}`],
        });
      }
      result[card.cardId] = (result[card.cardId] ?? 0) + use.effectiveSorties;
    }
    const sum = Object.values(result).reduce((a, b) => a + b, 0);
    if (sum !== totalP) {
      throw new TrialError("NEEDS_RULING", "3A", "侦察分牌消耗合计与发布账不一致", {
        missing: [`air.reconAllocation.${side}`],
      });
    }
    return result;
  }
  const explicit =
    options.reconByCard?.[side] ??
    ((referee.air as unknown as { reconByCard?: Partial<Record<Side, Record<string, number>>> }).reconByCard?.[side]);
  if (explicit) {
    for (const card of sideCards) {
      const value = explicit[card.cardId] ?? 0;
      if (!Number.isInteger(value) || value < 0) {
        throw new TrialError("NEEDS_RULING", "3A", "侦察分牌消耗无效", {
          missing: [`air.reconAllocation.${side}`],
        });
      }
      result[card.cardId] = value;
    }
    const sum = Object.values(result).reduce((a, b) => a + b, 0);
    if (sum !== totalP) {
      throw new TrialError("NEEDS_RULING", "3A", "侦察分牌消耗合计与发布账不一致", {
        missing: [`air.reconAllocation.${side}`],
      });
    }
    return result;
  }
  if (sideCards.length === 1) {
    result[sideCards[0]!.cardId] = totalP;
    return result;
  }
  throw new TrialError("NEEDS_RULING", "3A", "缺少侦察消耗的航空牌分摊", {
    missing: [`air.reconAllocation.${side}`],
  });
}

interface NormalizedTaskShare {
  shareId: string;
  side: Side;
  theater: Theater;
  mission: MissionType;
  sorties: number;
  baseId: string;
  cardId: string;
  raw: AirShare;
  explicitEffective?: number;
}

interface NormalizedCapEntry {
  commitmentId: string;
  shareId: string;
  cardId: string;
  side: Side;
  theater: Theater;
  sorties: number;
  windowStartHour?: number;
  windowEndHour?: number;
}

export function runR1AirPhase(
  referee: RefereeInput,
  state: CampaignState,
  window: TimeWindow,
  options: R1AirPhaseOptions = {},
): AirPhaseOutcome {
  const rules = resolveR1Rules(referee).rules;
  const THEATERS: readonly Theater[] = activeTheaters(state.formations);
  const air = referee.air;
  const openingCoefficients = freezeOpeningCoefficients(state.airbases);
  const openingDigest = options.openingDigest ?? digestOf(state);

  const rawCardsInput =
    air.cards ??
    state.r1?.airCards?.cards?.map((card) => ({ ...card })) ??
    (rules.air?.cards as R1AirCardInput[] | undefined) ??
    [];
  if (!Array.isArray(rawCardsInput)) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3A", "航空牌列表无效");
  }
  const cards: Array<R1AirCardComputed & { weatherMultiplier: number }> = [];
  const cardIds = new Set<string>();
  rawCardsInput.forEach((raw, index) => {
    const card = resolveCard(raw, index, state, rules, openingCoefficients, referee);
    if (cardIds.has(card.cardId)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", `航空牌编号重复：${card.cardId}`);
    }
    cardIds.add(card.cardId);
    cards.push(card);
  });
  const cardById = new Map(cards.map((card) => [card.cardId, card]));

  const reconConsumed: Record<Side, number> = {
    red: options.reconConsumedEffectiveSorties?.red ?? 0,
    blue: options.reconConsumedEffectiveSorties?.blue ?? 0,
  };
  const reconShareIds = new Set(options.reconShareIds ?? []);
  for (const side of ["red", "blue"] as const) {
    const p = reconConsumed[side];
    if (!Number.isInteger(p) || p < 0) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "侦察已消耗架次无效");
    }
    const allocation = resolveReconByCard(cards, side, p, options, referee);
    for (const card of cards.filter((item) => item.side === side)) {
      const pCard = allocation[card.cardId] ?? 0;
      card.reconConsumed = pCard;
      const remaining = Math.max(0, card.capacity - pCard);
      if (pCard > card.capacity) {
        card.capacityLoss = pCard - card.capacity;
      }
      card.remainingCapacity = remaining;
      card.unallocatedBase = remaining;
      card.unallocatedEffective = remaining;
    }
  }

  const rawShares = Array.isArray(air.shares) ? air.shares : [];
  if (air.noFormalAirAction === true && (rawShares.length > 0 || (air.capCommitments?.length ?? 0) > 0)) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3A", "无正式航空行动与份额输入矛盾");
  }
  const shareIds = new Set<string>();
  const rawCapShares: AirShare[] = [];
  const rawTaskShares: AirShare[] = [];
  for (const raw of rawShares) {
    const share = raw as Partial<AirShare>;
    if (!share.shareId || typeof share.shareId !== "string") {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额缺少编号");
    }
    if (shareIds.has(share.shareId)) {
      throw new TrialError("DUPLICATE_SHARE_ID", "3A", `空中份额编号重复：${share.shareId}`, {
        shareId: share.shareId,
      });
    }
    if (reconShareIds.has(share.shareId)) {
      throw new TrialError("DUPLICATE_ALLOCATION", "3A", `空中份额 ${share.shareId} 已在前置侦察核销`, {
        shareId: share.shareId,
        conflictPhase: "recon",
      });
    }
    shareIds.add(share.shareId);
    if (typeof share.side !== "string" || !isSide(share.side)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额阵营无效", { shareId: share.shareId });
    }
    if (!share.theater || !THEATERS.includes(share.theater)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额战区无效", { shareId: share.shareId });
    }
    if (!share.mission || !MISSIONS.includes(share.mission)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额任务类型无效", { shareId: share.shareId });
    }
    if (!isNonNegativeInteger(share.sorties) || share.sorties <= 0) {
      if (share.mission !== "cap") {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额架次必须为正整数", { shareId: share.shareId });
      }
    }
    if (share.baseId && !state.airbases[share.baseId]) {
      throw new TrialError("UNKNOWN_AIRBASE", "3A", "空中份额所属机场不存在", { shareId: share.shareId });
    }
    if (share.mission === "cap") rawCapShares.push(raw);
    else rawTaskShares.push(raw);
  }

  const resolveShareCard = (raw: AirShare): R1AirCardComputed & { weatherMultiplier: number } => {
    let card: (R1AirCardComputed & { weatherMultiplier: number }) | undefined;
    if (raw.cardId) {
      card = cardById.get(raw.cardId);
      if (!card) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", `份额 ${raw.shareId} 引用未知航空牌 ${raw.cardId}`, {
          shareId: raw.shareId,
        });
      }
      if (raw.baseId && raw.baseId !== card.baseId) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "份额机场与航空牌不一致", {
          shareId: raw.shareId,
        });
      }
    } else if (raw.baseId) {
      const base = state.airbases[raw.baseId];
      if (!base) {
        throw new TrialError("UNKNOWN_AIRBASE", "3A", "空中份额所属机场不存在", { shareId: raw.shareId });
      }
      const matches = cards.filter((item) => item.baseId === raw.baseId && item.side === raw.side);
      if (matches.length === 1) card = matches[0];
      else if (matches.length === 0) {
        throw new TrialError("NEEDS_RULING", "3A", "份额没有可用航空牌", {
          missing: [`air.cards.${raw.side}.${raw.baseId}`],
        });
      } else {
        throw new TrialError("NEEDS_RULING", "3A", "份额所属航空牌不唯一", {
          missing: [`air.shareCard.${raw.shareId}`],
        });
      }
    } else {
      const matches = cards.filter((item) => item.side === raw.side);
      if (matches.length !== 1) {
        throw new TrialError("NEEDS_RULING", "3A", "份额缺少航空牌归属", {
          missing: [`air.shareCard.${raw.shareId}`],
        });
      }
      card = matches[0];
    }
    if (card.side !== raw.side) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额阵营与航空牌不一致", {
        shareId: raw.shareId,
      });
    }
    return card;
  };

  const capEntries: NormalizedCapEntry[] = [];
  const capCommitments = air.capCommitments ?? [];
  if (capCommitments.length > 0) {
    const capShareByKey = new Map<string, AirShare>();
    for (const raw of rawCapShares) {
      const card = resolveShareCard(raw);
      const key = `${card.cardId}:${raw.theater}:${raw.sorties}`;
      if (capShareByKey.has(key)) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 份额重复", { shareId: raw.shareId });
      }
      capShareByKey.set(key, raw);
    }
    capCommitments.forEach((raw, index) => {
      const card = cardById.get(raw.cardId);
      if (!card) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", `CAP 承诺 ${index} 引用未知航空牌 ${raw.cardId}`);
      }
      if (raw.side && raw.side !== card.side) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 承诺阵营与航空牌不一致");
      }
      if (!raw.theater || !THEATERS.includes(raw.theater)) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 承诺战区无效");
      }
      if (!isNonNegativeInteger(raw.sorties)) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 承诺架次无效");
      }
      const key = `${card.cardId}:${raw.theater}:${raw.sorties}`;
      const matchingShare = raw.shareId
        ? rawCapShares.find((share) => share.shareId === raw.shareId)
        : capShareByKey.get(key);
      if (matchingShare && (capShareByKey.get(key) !== matchingShare ||
        capEntries.some((entry) => entry.shareId === matchingShare.shareId))) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 份额与承诺不匹配或重复使用");
      }
      if (rawCapShares.length > 0 && !matchingShare) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 份额与承诺不一致", {
          shareId: raw.shareId ?? `cap:${card.cardId}:${raw.theater}`,
        });
      }
      const shareId = matchingShare?.shareId ?? raw.shareId ?? raw.commitmentId ?? `cap:${card.cardId}:${raw.theater}`;
      if (shareIds.has(shareId)) {
        if (!matchingShare) {
          throw new TrialError("DUPLICATE_SHARE_ID", "3A", `CAP 份额编号重复：${shareId}`);
        }
      } else {
        shareIds.add(shareId);
      }
      const reserved = allocationWindow(matchingShare ?? {}, window, options.decisionEffectiveHour);
      const assigned = allocationWindow({
        windowStartHour: raw.startHour ?? reserved.startHour,
        windowEndHour: raw.endHour ?? reserved.endHour,
      }, reserved);
      capEntries.push({
        commitmentId: raw.commitmentId ?? shareId,
        shareId,
        cardId: card.cardId,
        side: card.side,
        theater: raw.theater,
        sorties: raw.sorties,
        windowStartHour: assigned.startHour,
        windowEndHour: assigned.endHour,
      });
    });
    for (const share of rawCapShares) {
      const card = resolveShareCard(share);
      const matched = capEntries.some(
        (entry) =>
          entry.shareId === share.shareId ||
          (entry.cardId === card.cardId && entry.theater === share.theater && entry.sorties === share.sorties),
      );
      if (!matched) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "CAP 份额没有对应承诺", {
          shareId: share.shareId,
        });
      }
    }
  } else {
    for (const raw of rawCapShares) {
      const card = resolveShareCard(raw);
      capEntries.push({
        commitmentId: raw.commitmentId ?? raw.shareId,
        shareId: raw.shareId,
        cardId: card.cardId,
        side: card.side,
        theater: raw.theater,
        sorties: raw.sorties,
        ...(raw.windowStartHour !== undefined ? { windowStartHour: raw.windowStartHour } : {}),
        ...(raw.windowEndHour !== undefined ? { windowEndHour: raw.windowEndHour } : {}),
      });
    }
  }
  const capByCard = new Map<string, number>();
  for (const entry of capEntries) {
    if (reconShareIds.has(entry.shareId)) {
      throw new TrialError("DUPLICATE_ALLOCATION", "3A", "CAP 重用了已核销的侦察份额", { shareId: entry.shareId });
    }
    const current = capByCard.get(entry.cardId) ?? 0;
    const next = current + entry.sorties;
    const card = cardById.get(entry.cardId)!;
    if (next > card.remainingCapacity) {
      throw new TrialError("SORTIE_CAPACITY_EXCEEDED", "3A", "CAP 预留超过航空牌可用容量");
    }
    capByCard.set(entry.cardId, next);
    card.capReserved = next;
    card.capByTheater = {
      ...(card.capByTheater ?? {}),
      [entry.theater]: (card.capByTheater?.[entry.theater] ?? 0) + entry.sorties,
    };
  }

  const taskShares: NormalizedTaskShare[] = rawTaskShares.map((raw) => {
    const card = resolveShareCard(raw);
    const explicitEffective =
      raw.effectiveSorties !== undefined
        ? raw.effectiveSorties
        : raw.effective === true
          ? raw.sorties
          : undefined;
    if (explicitEffective !== undefined) {
      if (!isNonNegativeInteger(explicitEffective) || explicitEffective <= 0) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3A", "显式有效份额必须为正整数", {
          shareId: raw.shareId,
        });
      }
    }
    if (raw.sorties <= 0) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额架次必须为正整数", {
        shareId: raw.shareId,
      });
    }
    return {
      shareId: raw.shareId,
      side: raw.side,
      theater: raw.theater,
      mission: raw.mission,
      sorties: raw.sorties,
      baseId: raw.baseId ?? card.baseId,
      cardId: card.cardId,
      raw,
      ...(explicitEffective !== undefined ? { explicitEffective } : {}),
    };
  });
  const taskBaseByCard = new Map<string, number>();
  for (const share of taskShares) {
    const card = cardById.get(share.cardId)!;
    const baseAmount = share.explicitEffective ?? share.sorties;
    const next = (taskBaseByCard.get(share.cardId) ?? 0) + baseAmount;
    const allowed = Math.max(0, card.remainingCapacity - card.capReserved);
    if (next > allowed) {
      throw new TrialError("SORTIE_CAPACITY_EXCEEDED", "3A", "任务分配超过航空牌剩余容量", {
        shareId: share.shareId,
      });
    }
    taskBaseByCard.set(share.cardId, next);
  }
  for (const card of cards) {
    card.taskBaseAllocated = taskBaseByCard.get(card.cardId) ?? 0;
    card.unallocatedBase = Math.max(0, card.remainingCapacity - card.capReserved - card.taskBaseAllocated);
  }

  const hasFormalBySideTheater: Record<Side, Record<Theater, boolean>> = {
    red: { fulda: false, northag: false, south: false },
    blue: { fulda: false, northag: false, south: false },
  };
  for (const entry of capEntries) {
    if (entry.sorties > 0) hasFormalBySideTheater[entry.side][entry.theater] = true;
  }
  for (const share of taskShares) {
    hasFormalBySideTheater[share.side][share.theater] = true;
  }
  const anyFormal = THEATERS.some(
    (theater) => hasFormalBySideTheater.red[theater] || hasFormalBySideTheater.blue[theater],
  );
  const noFormalAirAction = air.noFormalAirAction === true || !anyFormal;

  // Older worksheets omit South entirely. Only an idle sector may omit its initial air state.
  const idleSouth = THEATERS.includes('south') && !hasFormalBySideTheater.red.south && !hasFormalBySideTheater.blue.south;
  const required = idleSouth && !air.initialSituation?.theaters?.south
    ? THEATERS.filter(t => t !== 'south') : THEATERS;
  const previousSituation = state.r1?.airSituation ?? buildInitialSituation(referee, rules, required);
  const situation: R1AirSituation = previousSituation
    ? cloneSituation(previousSituation)
    : {
        version: 1,
        updatedAtHour: window.endHour,
        theaters: {} as R1AirSituation["theaters"],
      };
  situation.updatedAtHour = window.endHour;
  const superiorityDice: Partial<Record<Theater, R1DiceRecord>> = {};

  const requirePrevious = (theater: Theater, reason: string): NonNullable<R1AirSituation["theaters"][Theater]> => {
    const previous = previousSituation?.theaters[theater];
    if (!previous && theater === 'south' && idleSouth) {
      const south = !air.initialSituation && buildInitialSituation(referee, rules, ['south'])?.theaters.south;
      if (south) return south;
      const neutral = TIER_COEFFICIENTS.contested;
      return { redTier: 'contested', blueTier: 'contested', coefficients: { red: neutral, blue: neutral },
        supportCoefficient: { red: neutral, blue: neutral }, idleRounds: 0 };
    }
    if (!previous) {
      throw new TrialError("NEEDS_RULING", "3A", reason, {
        missing: [`air.initialSituation.${theater}`],
      });
    }
    return previous;
  };

  for (const theater of THEATERS) {
    const active = !noFormalAirAction && (hasFormalBySideTheater.red[theater] || hasFormalBySideTheater.blue[theater]);
    if (!active) {
      const previous = requirePrevious(theater, `航母空闲继承缺少 ${theater} 期初空情`);
      const factor = rules.air?.idleSupportFactor ?? 0.7;
      const inheritedSupport = previous.supportCoefficient ?? {
        red: previous.coefficients?.red ?? TIER_COEFFICIENTS[previous.redTier],
        blue: previous.coefficients?.blue ?? TIER_COEFFICIENTS[previous.blueTier],
      };
      situation.theaters[theater] = {
        redTier: previous.redTier,
        blueTier: previous.blueTier,
        coefficients: {
          red: previous.coefficients?.red ?? TIER_COEFFICIENTS[previous.redTier],
          blue: previous.coefficients?.blue ?? TIER_COEFFICIENTS[previous.blueTier],
        },
        supportCoefficient: {
          red: inheritedSupport.red * factor,
          blue: inheritedSupport.blue * factor,
        },
        idleRounds: (previous.idleRounds ?? 0) + 1,
      };
      continue;
    }
    const capBySide: Record<Side, number> = {
      red: capEntries.filter((e) => e.side === "red" && e.theater === theater).reduce((a, e) => a + e.sorties, 0),
      blue: capEntries.filter((e) => e.side === "blue" && e.theater === theater).reduce((a, e) => a + e.sorties, 0),
    };
    if (capBySide.red === 0 && capBySide.blue === 0) {
      const previous = requirePrevious(theater, `无 CAP 对抗沿用期初空情缺少 ${theater}`);
      situation.theaters[theater] = {
        redTier: previous.redTier,
        blueTier: previous.blueTier,
        coefficients: {
          red: previous.coefficients?.red ?? TIER_COEFFICIENTS[previous.redTier],
          blue: previous.coefficients?.blue ?? TIER_COEFFICIENTS[previous.blueTier],
        },
        supportCoefficient: {
          red: previous.supportCoefficient?.red ?? previous.coefficients?.red ?? TIER_COEFFICIENTS[previous.redTier],
          blue: previous.supportCoefficient?.blue ?? previous.coefficients?.blue ?? TIER_COEFFICIENTS[previous.blueTier],
        },
        idleRounds: previous.idleRounds ?? 0,
        noCap: true,
      };
      continue;
    }
    const power: Record<Side, number> = { red: 0, blue: 0 };
    for (const side of ["red", "blue"] as const) {
      for (const card of cards.filter((item) => item.side === side)) {
        const c = capEntries
          .filter((entry) => entry.cardId === card.cardId && entry.theater === theater)
          .reduce((a, entry) => a + entry.sorties, 0);
        if (c <= 0 || card.capacity <= 0) continue;
        power[side] +=
          (card.strengthPercent / 100) *
          card.baseRate *
          card.weatherMultiplier *
          card.openingCoefficient *
          (c / card.capacity);
      }
    }
    let redTier: AirSuperiorityTier;
    let blueTier: AirSuperiorityTier;
    if (power.red > 0 && power.blue > 0) {
      let diceRecord: R1DiceRecord | undefined;
      const inputDice = rawDiceForTheater(options.dice, theater);
      if (options.resolveDice) {
        diceRecord = options.resolveDice(theater, inputDice);
      } else {
        if (inputDice === undefined) {
          throw new TrialError("NEEDS_RULING", "3A", `缺少 ${theater} 制空原骰`, {
            missing: [`air.superiorityDice.${theater}`],
          });
        }
        const pair = normalizeDicePairLocal(inputDice);
        const sum = pair[0] + pair[1];
        diceRecord = recordDice({
          campaignId: state.campaignId,
          openingHour: state.hour,
          openingDigest,
          eventId: `3A:${theater}:air-superiority`,
          purpose: "air-superiority",
          key: `${state.campaignId}|H${state.hour}|${openingDigest}|3A:${theater}:air-superiority|air-superiority`,
          dice: pair,
          source: "input",
        });
        void sum;
      }
      superiorityDice[theater] = diceRecord;
      const modifier = diceRecord.modifier;
      const ratio = (power.red / power.blue) * (1 + modifier);
      redTier = tierFromRatio(ratio);
      blueTier = tierFromRatio(1 / ratio);
    } else if (power.red > 0) {
      redTier = "absolute";
      blueTier = "lost";
    } else if (power.blue > 0) {
      redTier = "lost";
      blueTier = "absolute";
    } else {
      const previous = requirePrevious(theater, `零 CAP 战力沿用期初空情缺少 ${theater}`);
      redTier = previous.redTier;
      blueTier = previous.blueTier;
    }
    situation.theaters[theater] = {
      redTier,
      blueTier,
      coefficients: {
        red: TIER_COEFFICIENTS[redTier],
        blue: TIER_COEFFICIENTS[blueTier],
      },
      supportCoefficient: {
        red: TIER_COEFFICIENTS[redTier],
        blue: TIER_COEFFICIENTS[blueTier],
      },
      idleRounds: 0,
      noCap: capBySide.red === 0 && capBySide.blue === 0,
    };
  }
  situation.legacySuperiority = {
    fulda: projectLegacySuperiority(
      situation.theaters.fulda.redTier,
      situation.theaters.fulda.blueTier,
    ),
    northag: projectLegacySuperiority(
      situation.theaters.northag.redTier,
      situation.theaters.northag.blueTier,
    ),
    ...(situation.theaters.south ? { south: projectLegacySuperiority(
      situation.theaters.south.redTier, situation.theaters.south.blueTier,
    ) } : {}),
  };

  const shares: FrozenAirShare[] = [];
  const allocations: R1AirAllocationRecord[] = [];
  const allocated: Record<Side, number> = { red: 0, blue: 0 };
  const supportCoefficients: NonNullable<AirPhaseOutcome['supportCoefficients']> = {
    red: {
      fulda: situation.theaters.fulda.supportCoefficient.red,
      northag: situation.theaters.northag.supportCoefficient.red,
      ...(situation.theaters.south ? { south: situation.theaters.south.supportCoefficient.red } : {}),
    },
    blue: {
      fulda: situation.theaters.fulda.supportCoefficient.blue,
      northag: situation.theaters.northag.supportCoefficient.blue,
      ...(situation.theaters.south ? { south: situation.theaters.south.supportCoefficient.blue } : {}),
    },
  };

  for (const entry of capEntries) {
    const card = cardById.get(entry.cardId)!;
    // 制空任务已经执行。制空系数只折算余下的对地任务。
    const effective = entry.sorties;
    const extended: FrozenAirShare = {
      shareId: entry.shareId,
      side: entry.side,
      theater: entry.theater,
      mission: "cap",
      sorties: entry.sorties,
      baseId: card.baseId,
      cardId: card.cardId,
      allocationId: entry.commitmentId,
      coefficient: 1,
      effectiveSorties: effective,
      executedSorties: effective,
      consumed: true,
      consumedPhase: "3A",
      status: "executed",
      ...(entry.windowStartHour !== undefined ? { windowStartHour: entry.windowStartHour } : {}),
      ...(entry.windowEndHour !== undefined ? { windowEndHour: entry.windowEndHour } : {}),
    };
    shares.push(extended);
    allocations.push({
      allocationId: entry.commitmentId,
      shareId: entry.shareId,
      cardId: card.cardId,
      side: entry.side,
      theater: entry.theater,
      mission: "cap",
      baseSorties: entry.sorties,
      effectiveSorties: effective,
      coefficient: 1,
      window: allocationWindow(entry, window, options.decisionEffectiveHour),
      executedSorties: effective,
      status: "executed",
      consumedPhase: "3A",
      source: "cap",
      bucketId: `${card.cardId}:${entry.theater}:cap`,
    });
    allocated[entry.side] += effective;
  }

  for (const share of taskShares) {
    const card = cardById.get(share.cardId)!;
    const coeff = supportCoefficients[share.side][share.theater]!;
    const effective =
      share.explicitEffective !== undefined
        ? share.explicitEffective
        : Math.max(0, Math.floor(share.sorties * coeff + 1e-9));
    if (effective <= 0) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", `份额 ${share.shareId} 折算后没有有效架次`, {
        shareId: share.shareId,
      });
    }
    const coefficientToRecord = share.explicitEffective !== undefined ? 1 : coeff;
    const frozen: FrozenAirShare = {
      shareId: share.shareId,
      side: share.side,
      theater: share.theater,
      mission: share.mission,
      sorties: share.sorties,
      baseId: share.baseId,
      cardId: card.cardId,
      allocationId: share.raw.allocationId ?? share.shareId,
      coefficient: coefficientToRecord,
      effectiveSorties: effective,
      consumed: false,
      consumedPhase: null,
      status: "reserved",
      ...(share.raw.windowStartHour !== undefined
        ? { windowStartHour: share.raw.windowStartHour }
        : {}),
      ...(share.raw.windowEndHour !== undefined ? { windowEndHour: share.raw.windowEndHour } : {}),
    };
    shares.push(frozen);
    allocations.push({
      allocationId: frozen.allocationId ?? share.shareId,
      shareId: share.shareId,
      cardId: card.cardId,
      side: share.side,
      theater: share.theater,
      mission: share.mission,
      baseSorties: share.explicitEffective ?? share.sorties,
      effectiveSorties: effective,
      coefficient: coefficientToRecord,
      window: allocationWindow(share.raw, window, options.decisionEffectiveHour),
      status: "reserved",
      consumedPhase: null,
      source: share.raw.source ?? "referee",
      bucketId: `${card.cardId}:${share.theater}:${share.mission}`,
    });
    allocated[share.side] += effective;
  }

  const availableSorties: Record<Side, number> = { red: 0, blue: 0 };
  const openingAvailableSorties: Record<Side, number> = { red: 0, blue: 0 };
  const balance: Record<Side, number> = { red: 0, blue: 0 };
  const capacityLoss: Record<Side, number> = { red: 0, blue: 0 };
  for (const card of cards) {
    const cardCoeff = Math.max(
      supportCoefficients[card.side].fulda,
      supportCoefficients[card.side].northag,
      supportCoefficients[card.side].south ?? 0,
    );
    const unallocatedEffective = Math.max(
      0,
      Math.floor(card.unallocatedBase * (cardCoeff > 0 ? 1 : 0) + 1e-9),
    );
    card.unallocatedEffective = unallocatedEffective;
    openingAvailableSorties[card.side] += card.capacity;
    if (card.capacityLoss) capacityLoss[card.side] += card.capacityLoss;
  }
  for (const side of ["red", "blue"] as const) {
    const unallocated = cards
      .filter((card) => card.side === side)
      .reduce((sum, card) => sum + card.unallocatedEffective, 0);
    balance[side] = unallocated;
    availableSorties[side] = allocated[side] + unallocated;
  }

  const superiority: AirPhaseOutcome['superiority'] = {
    fulda: situation.legacySuperiority?.fulda ?? "contested",
    northag: situation.legacySuperiority?.northag ?? "contested",
    ...(situation.legacySuperiority.south ? { south: situation.legacySuperiority.south } : {}),
  };

  return {
    window: { ...window },
    superiority,
    openingCoefficients,
    availableSorties,
    allocatedEffectiveSorties: allocated,
    balance,
    shares,
    openingAvailableSorties,
    reconConsumedSorties: reconConsumed,
    reconShareIds: [...reconShareIds],
    superiorityTiers: {
      red: {
        fulda: situation.theaters.fulda.redTier,
        northag: situation.theaters.northag.redTier,
        ...(situation.theaters.south ? { south: situation.theaters.south.redTier } : {}),
      },
      blue: {
        fulda: situation.theaters.fulda.blueTier,
        northag: situation.theaters.northag.blueTier,
        ...(situation.theaters.south ? { south: situation.theaters.south.blueTier } : {}),
      },
    },
    supportCoefficients,
    airSituation: situation,
    cards: cards.map((card) => ({ ...card })),
    allocations,
    ...(Object.keys(superiorityDice).length > 0 ? { superiorityDice } : {}),
    noFormalAirAction,
    capacityLoss,
    ...(Array.isArray(air.interceptions) && air.interceptions.length > 0
      ? { interceptions: structuredClone(air.interceptions) }
      : {}),
  };
}

function normalizeDicePairLocal(input: DicePairInput): [number, number] {
  if (Array.isArray(input) && input.length === 2) {
    if (
      typeof input[0] === "number" &&
      typeof input[1] === "number" &&
      Number.isInteger(input[0]) &&
      Number.isInteger(input[1]) &&
      input[0] >= 1 &&
      input[0] <= 6 &&
      input[1] >= 1 &&
      input[1] <= 6
    ) {
      return [input[0], input[1]];
    }
  } else if (input && typeof input === "object") {
    const record = input as { d1?: unknown; d2?: unknown; dice?: unknown };
    const values = "dice" in record && Array.isArray(record.dice)
      ? record.dice
      : [record.d1, record.d2];
    if (values.length === 2) return normalizeDicePairLocal(values as DicePairInput);
  }
  throw new TrialError("INVALID_DICE", "3A", "制空原骰无效");
}
