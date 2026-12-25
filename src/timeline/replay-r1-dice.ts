import { z } from "zod";
import { TrialError } from "../simulation/errors.js";
import { normalizeDicePair, type R1DraftStore } from "../simulation/r1-draft-store.js";
import { r1DiceEffect } from "../simulation/r1-dice-effect.js";
import { diceModifierFromSum, toGameSeconds } from "../simulation/r1-time.js";
import type { R1DiceRecord } from "../simulation/r1-types.js";
import type { EngagementInput, RefereeInput } from "../simulation/types.js";
import { digestOf } from "../storage/digest.js";
import type { RoundHistoryFile } from "../storage/types.js";

const newEvents = z.strictObject({ newEvents: z.array(z.strictObject({ eventId: z.string().min(1).max(200),
  purpose: z.string().min(1).max(96), basis: z.string().trim().min(1).max(1000),
  separation: z.strictObject({ basisRef: z.string().trim().min(1).max(200), atSecond: z.int().nonnegative() }).optional() })).max(1000) });
const key = (eventId: string, purpose: string) => digestOf([eventId, purpose]);
function identity(row: EngagementInput) {
  const raw = row.diceTarget ?? row.diceEffect ?? "loss";
  if (typeof raw !== "string") throw pending();
  return digestOf([row.attackerUnit, row.defenderUnit, row.actionId ?? null, row.taskId ?? null, r1DiceEffect(raw)]);
}
const fingerprints = (engagements: readonly EngagementInput[], id: string) => engagements.filter(row => row.id === id).map(identity);
const pending = () => new TrialError("NEEDS_RULING", "summary", "同场原骰缺失、交战谱系有歧义或新增事件尚未确认");

const samePair = (a: EngagementInput, b: EngagementInput) =>
  (a.attackerUnit === b.attackerUnit && a.defenderUnit === b.defenderUnit) ||
  (a.attackerUnit === b.defenderUnit && a.defenderUnit === b.attackerUnit);

function validateAddition(history: RoundHistoryFile, after: EngagementInput[], candidate: EngagementInput,
  separation?: { atSecond: number; basisRef: string }) {
  const start = toGameSeconds(candidate.startHour), end = toGameSeconds(candidate.endHour);
  if (candidate.actionId !== undefined) {
    if (!candidate.actionId.trim()) throw pending();
    const actions = Object.values(history.frozenOrders.decisions).flatMap(decision =>
      (decision.actions ?? []).filter(action => action.actionId === candidate.actionId &&
        [candidate.attackerUnit, candidate.defenderUnit].some(unit => decision.units.includes(unit) &&
          (!action.targetUnit || action.targetUnit === unit) && (!action.targetUnitIds || action.targetUnitIds.includes(unit))) &&
        toGameSeconds(Math.max(action.startHour ?? 0, decision.earliestEffectiveHour ?? 0, action.earliestEffectiveHour ?? 0)) <= start &&
        (action.endHour === undefined || toGameSeconds(action.endHour) >= end)));
    if (actions.length !== 1) throw pending();
  }
  // 不能靠缩短保留段、改事项号或浮点小时之间的缝隙制造再遇。
  const sources = history.refereeInput.ground.engagements.filter(row => samePair(row, candidate));
  for (const source of sources) {
    const retained = after.filter(row => row.id === source.id);
    if (retained.length !== 1 || identity(retained[0]!) !== identity(source)) throw pending();
  }
  let previous = -Infinity, nextOriginal = Infinity;
  for (const other of [...sources, ...after]) {
    if (other === candidate || !samePair(other, candidate)) continue;
    const from = toGameSeconds(other.startHour), to = toGameSeconds(other.endHour);
    if (start <= to && end >= from) throw pending();
    if (to < start) previous = Math.max(previous, to);
    else if (sources.some(source => source.id === other.id)) nextOriginal = Math.min(nextOriginal, from);
  }
  // 先于原场的新增也须证明其与原场分离。多个新增按时间顺序由后场举证。
  if (Number.isFinite(previous)) {
    if (!separation || separation.atSecond <= previous || separation.atSecond >= start) throw pending();
  } else if (Number.isFinite(nextOriginal) && (!separation || separation.atSecond <= end || separation.atSecond >= nextOriginal)) throw pending();
}

/** R1 以已验原轮和稳定事件用途为索引，不使用新期初摘要定位旧骰。 */
export function indexReplayR1Dice(nodeId: string, history: RoundHistoryFile, referee: RefereeInput): NonNullable<R1DraftStore["resolveOriginal"]> {
  const declared = newEvents.safeParse(referee.replayDice ?? { newEvents: [] });
  if (!nodeId || !declared.success) throw pending();
  const before = history.refereeInput.ground.engagements;
  const after = referee.ground.engagements;
  const seen = new Map<string, R1DiceRecord[]>();
  for (const row of history.r1?.dice ?? []) {
    const k = key(row.eventId, row.purpose);
    const current = seen.get(k) ?? [];
    current.push(row);
    seen.set(k, current);
  }
  const fresh = new Map(declared.data.newEvents.map(row => [key(row.eventId, row.purpose), row]));
  const breaks = declared.data.newEvents.flatMap(row => row.separation ? [row.separation.basisRef] : []);
  if (fresh.size !== declared.data.newEvents.length || [...fresh.keys()].some(k => seen.has(k)) ||
      new Set(breaks).size !== breaks.length) throw pending();
  return request => {
    const { eventId, purpose } = request;
    const k = key(eventId, purpose);
    const source = seen.get(k) ?? [];
    const ground = purpose === "engagement-loss";
    const originals = ground ? fingerprints(before, eventId) : [];
    const current = ground ? fingerprints(after, eventId) : [];
    if (source.length === 0) {
      const declaration = fresh.get(k);
      if (!declaration || (ground && (originals.length !== 0 || current.length !== 1))) throw pending();
      if (ground) validateAddition(history, after, after.find(row => row.id === eventId)!, declaration.separation);
      return undefined; // 已有主持明确的新增依据，沿原 R1 骰制并由分支骰稿固定。
    }
    if (source.length !== 1 || (ground && (originals.length !== 1 || current.length !== 1 || originals[0] !== current[0]))) throw pending();
    const record = source[0]!;
    const dice = normalizeDicePair(record.dice);
    const sum = dice[0] + dice[1];
    if (record.campaignId !== request.campaignId || record.openingHour !== request.openingHour || record.sum !== sum ||
        record.modifier !== diceModifierFromSum(sum) || !record.key) throw pending();
    return { record, source: { nodeId, historyDigest: history.digest, ordersDigest: history.ordersDigest, diceKey: record.key } };
  };
}
