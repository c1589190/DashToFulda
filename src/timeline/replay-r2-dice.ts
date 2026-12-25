import type { CampaignState } from "../model/campaign.js";
import { verifyFrozenOrders } from "../orders/freeze.js";
import type { FrozenOrders } from "../orders/types.js";
import { ReadinessError, readinessSecond } from "../readiness/model.js";
import { parseR2DiceDraft, type R2OriginalDice } from "../simulation/r2-draft-store.js";
import { runR2IsolatedRound, verifyR2IsolatedSeal, type R2IsolatedRound, type R2IsolatedEncounter } from "../simulation/r2-isolated-round.js";
import { verifyContactSequence } from "../simulation/r2-isolated-operations.js";
import { digestOf } from "../storage/digest.js";

export type R2ReplayLineage = { targetId: string; purpose: "ground-result" } & (
  { relation: "same"; sourceId: string } | { relation: "new"; basis: string }
);
type ReplaySource = { nodeId: string; round: R2IsolatedRound; seal: Parameters<typeof verifyR2IsolatedSeal>[1] };

function unresolved(): never { throw new ReadinessError("NEEDS_RULING", "交战谱系未核验、拆并有歧义或同场缺原骰"); }

const identity = (a: { deploymentId: string; actionId: string }, b: { deploymentId: string; actionId: string }) =>
  digestOf([a.deploymentId, a.actionId, b.deploymentId, b.actionId]);

/** 仅由已认证的裁判链传入明确谱系；窗口分段、数组次序和新期初摘要均不参与匹配。 */
export function resolveReplayR2Dice(source: ReplaySource, planned: readonly R2IsolatedEncounter[], lineages: readonly R2ReplayLineage[]) {
  verifyR2IsolatedSeal(source.round, source.seal);
  if (!source.nodeId?.trim() || source.nodeId !== source.seal.nodeId || planned.length !== lineages.length) return unresolved();
  verifyContactSequence(planned, readinessSecond(source.round.openingHour), readinessSecond(source.round.closingHour));
  const targets = new Map(planned.map(row => [row.id, row]));
  const sources = new Map(source.round.receipts.map(row => [row.contest, row]));
  if (targets.size !== planned.length || sources.size !== source.round.receipts.length) return unresolved();
  const used = new Set<string>();
  const result = new Map<string, R2OriginalDice | undefined>();
  for (const line of lineages) {
    const target = targets.get(line.targetId);
    if (!target || line.purpose !== "ground-result" || result.has(line.targetId)) return unresolved();
    const match = identity(target.a, target.b);
    if (line.relation === "new") {
      if (typeof line.basis !== "string" || !line.basis.trim() || line.basis.length > 1000 || sources.has(line.targetId) ||
          source.round.receipts.some(row => {
            const { a, b } = row.effects.motion;
            if (target.fire.basisRef.trim() === row.fire.basisRef.trim() || target.fire.basisRef.trim() === row.fire.separation?.basisRef.trim()) return true;
            const samePair = (a.deploymentId === target.a.deploymentId && b.deploymentId === target.b.deploymentId) ||
              (a.deploymentId === target.b.deploymentId && b.deploymentId === target.a.deploymentId);
            if (!samePair) return false;
            if (target.contact.fromSecond <= row.contact.toSecond && target.contact.toSecond >= row.contact.fromSecond) return true;
            const same = lineages.find(other => other.relation === "same" && other.sourceId === row.contest);
            const retained = same && targets.get(same.targetId);
            if (!retained || retained.fire.basisRef === target.fire.basisRef) return true;
            // 保留段自身缩短、移位也不能让脱离凭据落回原交战内部。
            if (target.contact.fromSecond > row.contact.toSecond) {
              return !target.fire.separation || target.fire.separation.atSecond <= row.contact.toSecond;
            }
            return !retained.fire.separation || retained.fire.separation.atSecond >= row.contact.fromSecond;
          })) return unresolved();
      result.set(line.targetId, undefined);
      continue;
    }
    if (line.relation !== "same" || used.has(line.sourceId)) return unresolved();
    const original = sources.get(line.sourceId);
    if (!original || original.fire.basisRef !== target.fire.basisRef ||
        identity(original.effects.motion.a, original.effects.motion.b) !== match) return unresolved();
    const record = parseR2DiceDraft(original.dice);
    if (record.contest.engagementId !== original.contest || record.contest.campaignId !== source.round.campaignId ||
        record.contest.openingDigest !== source.round.openingDigest || record.contest.rulesDigest !== source.round.rulesDigest ||
        record.contest.openingSecond !== readinessSecond(source.round.openingHour) || original.effects.diceDigest !== record.digest) return unresolved();
    used.add(line.sourceId);
    result.set(line.targetId, { nodeId: source.nodeId, roundDigest: source.seal.digest, ordersDigest: source.round.ordersDigest, record });
  }
  return result;
}

/** R2 分支适配器仅用于隔离工作区，不进入正式切线。 */
export function replayR2IsolatedRound(saveDir: string, opening: CampaignState, frozen: FrozenOrders, source: ReplaySource,
  encounters: readonly R2IsolatedEncounter[], lineages: readonly R2ReplayLineage[], draw?: () => number) {
  verifyFrozenOrders(frozen);
  if (opening.campaignId !== source.round.campaignId || opening.hour !== source.round.openingHour ||
      opening.combatRules?.digest !== source.round.rulesDigest || digestOf(frozen.decisions) !== source.round.decisionsDigest) return unresolved();
  const index = resolveReplayR2Dice(source, encounters, lineages);
  const ordered = [...lineages].sort((a, b) => a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0);
  return runR2IsolatedRound(saveDir, opening, frozen, source.round.closingHour, encounters, draw, event => index.get(event.id),
    { sourceNodeId: source.nodeId, sourceRoundDigest: source.seal.digest, lineageDigest: digestOf(ordered) });
}
