import { z } from "zod";
import { TrialError } from "../simulation/errors.js";
import { normalizeDicePair, type R1DraftStore } from "../simulation/r1-draft-store.js";
import { r1DiceEffect } from "../simulation/r1-dice-effect.js";
import { diceModifierFromSum } from "../simulation/r1-time.js";
import type { R1DiceRecord } from "../simulation/r1-types.js";
import type { EngagementInput, RefereeInput } from "../simulation/types.js";
import { digestOf } from "../storage/digest.js";
import type { RoundHistoryFile } from "../storage/types.js";

const newEvents = z.strictObject({ newEvents: z.array(z.strictObject({ eventId: z.string().min(1).max(200),
  purpose: z.string().min(1).max(96), basis: z.string().trim().min(1).max(1000) })).max(1000) });
const key = (eventId: string, purpose: string) => digestOf([eventId, purpose]);
function identity(row: EngagementInput) {
  const raw = row.diceTarget ?? row.diceEffect ?? "loss";
  if (typeof raw !== "string") throw pending();
  return digestOf([row.attackerUnit, row.defenderUnit, row.actionId ?? null, row.taskId ?? null, r1DiceEffect(raw)]);
}
const fingerprints = (engagements: readonly EngagementInput[], id: string) => engagements.filter(row => row.id === id).map(identity);
const pending = () => new TrialError("NEEDS_RULING", "summary", "同场原骰缺失、交战谱系有歧义或新增事件尚未确认");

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
  const fresh = new Set(declared.data.newEvents.map(row => key(row.eventId, row.purpose)));
  if (fresh.size !== declared.data.newEvents.length || [...fresh].some(k => seen.has(k))) throw pending();
  return request => {
    const { eventId, purpose } = request;
    const k = key(eventId, purpose);
    const source = seen.get(k) ?? [];
    const ground = purpose === "engagement-loss";
    const originals = ground ? fingerprints(before, eventId) : [];
    const current = ground ? fingerprints(after, eventId) : [];
    if (source.length === 0) {
      if (ground && (originals.length !== 0 || current.length !== 1 ||
          before.some(row => {
            const candidate = after.find(value => value.id === eventId)!;
            const samePair = (row.attackerUnit === candidate.attackerUnit && row.defenderUnit === candidate.defenderUnit) ||
              (row.attackerUnit === candidate.defenderUnit && row.defenderUnit === candidate.attackerUnit);
            if (!samePair) return false;
            const retained = after.find(value => value.id === row.id);
            if (!retained || identity(row) !== identity(retained)) return true;
            if (candidate.actionId && row.actionId !== candidate.actionId) return false;
            return !(retained.endHour < candidate.startHour || candidate.endHour < retained.startHour);
          }))) throw pending();
      if (!fresh.has(k)) throw pending();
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
