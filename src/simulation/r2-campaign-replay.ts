import { z } from "zod";
import type { FrozenOrders } from "../orders/types.js";
import type { RoundHistoryFile } from "../storage/types.js";
import { digestOf } from "../storage/digest.js";
import { ReadinessError } from "../readiness/model.js";
import { parseR2DiceDraft, type R2ContestRuling, type R2OriginalDice } from "./r2-draft-store.js";
import type { R2IsolatedEncounter } from "./r2-isolated-round.js";
import { retainedR2Evidence, r2RetentionChoice, type R2RetainedEffects } from "./r2-retention.js";
import { R2_OUTCOMES } from "./r2-probability.js";

const operationId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const override = z.strictObject({ targetId: z.string().min(1).max(200), operationId, basis: z.string().max(1000).regex(/\S/) });
const decision = z.discriminatedUnion("mode", [
  override.extend({ mode: z.literal("specified"), source: z.enum(["external", "gm"]), roll: z.int().min(1).max(100) }),
  override.extend({ mode: z.literal("outcome"), outcome: z.enum(R2_OUTCOMES) }),
]);
export const r2ReplaySelection = z.strictObject({ mode: z.enum(["faithful", "independent"]).default("faithful"),
  distanceModel: z.literal('range-v1').optional(),
  operationId, retain: z.array(r2RetentionChoice).max(200).default([]), decisions: z.array(decision).max(200).optional(),
}).refine(({ retain, decisions = [] }) => {
  const targets = new Set(retain.filter(row => row.effects.includes("outcome")).map(row => row.targetId));
  for (const row of decisions) {
    if (targets.has(row.targetId)) return false;
    targets.add(row.targetId);
  }
  return true;
});
export type R2ReplaySelection = z.input<typeof r2ReplaySelection>;
export interface R2SelectionStamp { key: string; actorId: string; registeredAt: string }
export interface R2CampaignReplaySource { nodeId: string; history: RoundHistoryFile; draftWorkspace: string; actorId: string; registeredAt: string;
  stamps?: R2SelectionStamp[] }

/** 修改保留范围不重置原裁定的操作者、时间或独立骰。 */
export function selectionKeys(selection?: R2ReplaySelection) {
  return [...(selection?.mode === "independent" ? [digestOf(["independent", selection.operationId])] : []),
    ...(selection?.decisions ?? []).map(row => digestOf(row))];
}

function conflict(code: string): never { throw new ReadinessError("NEEDS_RULING", code); }
const pairKey = (a: { deploymentId: string; actionId: string }, b: { deploymentId: string; actionId: string }) =>
  digestOf([[a.deploymentId, a.actionId], [b.deploymentId, b.actionId]].sort((x, y) => x[0]!.localeCompare(y[0]!)));

export function campaignReplayDecisions(source: R2CampaignReplaySource, input: R2ReplaySelection | undefined, frozen: FrozenOrders) {
  const history = source.history;
  const original = history.r2;
  const parsed = r2ReplaySelection.safeParse(input ?? { operationId: "faithful" });
  if (!original || !parsed.success || history.campaignId !== frozen.campaignId || history.openingHour !== frozen.turn ||
      digestOf(history.frozenOrders.decisions) !== digestOf(frozen.decisions)) conflict("R2_REPLAY_SOURCE_INVALID");
  const selection = parsed.data;
  const choices = new Map(selection.retain.map(row => [row.targetId, row]));
  const decisions = new Map(selection.decisions?.map(row => [row.targetId, row]));
  const requested = new Set([...choices.keys(), ...decisions.keys()]);
  if (choices.size !== selection.retain.length || [...requested].some(id => !original.engagements.some(row => row.contest === id))) {
    conflict("R2_REPLAY_SELECTION_INVALID");
  }
  const used = new Set<string>();
  function lookup(event: R2IsolatedEncounter, prior?:R2OriginalDice['record']): { inherited?: R2OriginalDice; ruling?: R2ContestRuling; retention?: R2RetainedEffects } {
    const pair = pairKey(event.a, event.b);
    const matching = original!.engagements.filter(row => pairKey(row.effects.motion.a, row.effects.motion.b) === pair);
    const candidates = matching.filter(row => event.fire.ground || row.fire.ground ?
      row.contest===event.id && row.fire.ground?.batch===event.fire.ground?.batch : row.contest === event.id ||
      (row.contact.fromSecond < event.contact.toSecond && event.contact.fromSecond < row.contact.toSecond));
    if (!matching.length && event.fire.ground && original!.coverage) return conflict('R2_REPLAY_LINEAGE_AMBIGUOUS');
    if (!matching.length) return {};
    if (candidates.length !== 1) return conflict("R2_REPLAY_LINEAGE_AMBIGUOUS");
    const old = candidates[0]!;
    if (used.has(old.contest) || old.effects.motion.a.deploymentId !== event.a.deploymentId) return conflict("R2_REPLAY_LINEAGE_AMBIGUOUS");
    used.add(old.contest);
    const record = parseR2DiceDraft(old.dice);
    if (record.contest.campaignId !== frozen.campaignId || record.digest !== old.effects.diceDigest) conflict('R2_REPLAY_DICE_INVALID');
    if (event.fire.ground && event.fire.series!==event.id) {
      if (!prior || (record.digest!==prior.digest && record.digest!==prior.origin?.diceDigest) ||
          original!.groundVersion!=='ground-fronts-v3' || old.fire.series!==event.fire.series || record.contest.engagementId!==event.fire.series ||
          record.contest.openingSecond>history.openingHour*3600 || requested.has(old.contest)) conflict('R2_REPLAY_CONTINUATION_CONFLICT');
      // 续段无独立裁定来源。即使重推模式为独立，也只允许在首次锁表处改判。
      return {};
    }
    if (record.contest.engagementId !== old.contest || record.contest.openingSecond !== history.openingHour * 3600) conflict('R2_REPLAY_DICE_INVALID');
    const choice = choices.get(old.contest);
    const outcome = choice?.effects.includes("outcome");
    const inherited: R2OriginalDice = { nodeId: source.nodeId, roundDigest: history.digest, ordersDigest: history.ordersDigest, record,
      ...(choice && outcome ? { preservedOutcome: { operationId: choice.operationId, reason: choice.reason } } : {}) };
    const chosen = decisions.get(old.contest);
    const key = chosen ? digestOf(chosen) : digestOf(["independent", selection.operationId]);
    const stamp = source.stamps?.find(item => item.key === key) ?? source;
    const authority = { refereeId: stamp.actorId, decidedAt: stamp.registeredAt };
    let ruling: R2ContestRuling | undefined;
    if (chosen) {
      const { targetId: _target, ...override } = chosen;
      ruling = { ...override, ...authority };
    } else if (selection.mode === "independent" && !outcome) {
      ruling = { mode: "independent", operationId: selection.operationId, basis: "主持选择独立重推", ...authority };
    }
    if (event.ruling && (ruling || outcome)) conflict("R2_REPLAY_DECISION_CONFLICT");
    const retention = choice && { sourceId: old.contest, sourceRoundDigest: history.digest, choice, ...retainedR2Evidence(choice, old, history.digest),
      lossSides: (["a", "b"] as const).filter(side => choice.effects.includes(`${side}.losses`)).flatMap(side => {
        if (!old.lossInputs) return conflict("R2_REPLAY_LOSS_BUDGET_MISSING");
        const motion = [old.effects.motion[side], ...(old.effects.reinforcementMotion ?? []).filter(row => row.side === side)];
        return motion.map(({ deploymentId }) => {
          const pools = old.lossInputs.filter(pool => pool.deploymentId === deploymentId);
          return { deploymentId, pools, debits: old.losses.filter(row =>
            pools.some(pool => pool.equipmentId === row.equipmentId && pool.sourceNodeIds.includes(row.nodeId))) };
        });
      }) };
    return { inherited, ruling, retention };
  }
  function finish() {
    if (original!.engagements.some(e=>e.fire.ground && !used.has(e.contest))) conflict('R2_REPLAY_LINEAGE_AMBIGUOUS');
    if ([...requested].some(id => !used.has(id))) conflict("R2_REPLAY_SELECTED_EVENT_ABSENT");
  }
  return { lookup, finish, distanceModel: selection.distanceModel, digest: digestOf([source.nodeId, history.digest, selection]) };
}