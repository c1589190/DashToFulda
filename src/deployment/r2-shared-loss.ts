import { knownCombatQuantity } from "../formations/combat-contribution.js";
import { canonicalEquipmentKey, type EquipmentCatalog } from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import type { CampaignState } from "../model/campaign.js";
import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import { R2_LOSS_PRECISION } from "../simulation/r2-loss-budget.js";
import { digestOf } from "../storage/digest.js";
import { ensureDeploymentDocument, includedNodeIds } from "./deployments.js";
import { applyDirectBatch, type LossRequest } from "./ledger.js";
import { distributeR2IntegerLoss } from "./r2-loss-distribution.js";
import type { R2LossRemainder } from "./types.js";

export interface R2SharedLossPool {
  deploymentId: string;
  equipmentId?: string;
  amount: number;
  fixed?: { source: "gm" | "retained"; whole: Readonly<Record<string, number>>; reconcileBudget?: true };
  /** 人员或同型号装备在本窗的真实暴露，未投入来源不带入余量。 */
  sources: readonly { nodeId: string; exposedCount: number; exposedShareSeconds: number }[];
}

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "战损池、实际暴露余额或核销回执不一致"); }
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** 白刃战只放大本窗的规则预算，既有余量不翻倍。多个直属来源的余量合计可能已足一整份。 */
export function meleeLossAmount(state:CampaignState, pool:R2SharedLossPool, multiplier:number, catalog?:EquipmentCatalog) {
  const item=pool.equipmentId===undefined ? 'personnel' : `equipment:${canonicalEquipmentKey(catalog,pool.equipmentId)}`;
  let exposed=0, carried=0;
  for(const source of pool.sources) {
    exposed+=source.exposedCount;
    carried+=state.lossLedger?.r2Remainders?.[digestOf([source.nodeId,item])]?.remainderUnits ?? 0;
  }
  return Math.min(exposed-Math.floor(carried/R2_LOSS_PRECISION),pool.amount*multiplier);
}

/** 聚合同部署、同类型预算，先兑现整数再把小数归回稳定的直属来源。所有更新只发生在试算副本。 */
export function applyR2SharedLossBatch(opening: CampaignState, input: {
  atSecond: number; eventId: string; pools: readonly R2SharedLossPool[];
  /** 节点总结算时若新增预算的实投上限已由早段用尽，仍记本段已处理。 */
  checkpointEmpty?: boolean;
}, catalog?: EquipmentCatalog) {
  assertReadinessSecond(input.atSecond);
  if (opening.combatRules?.version !== "R2" || !input.eventId) return invalid();
  const pools = input.pools.map(pool => ({ ...pool,
    equipmentId: pool.equipmentId === undefined ? undefined : canonicalEquipmentKey(catalog, pool.equipmentId),
    sources: [...pool.sources].sort((a, b) => compare(a.nodeId, b.nodeId)),
  })).sort((a, b) => compare(a.deploymentId, b.deploymentId) || compare(a.equipmentId ?? "", b.equipmentId ?? ""));
  const digest = digestOf(["r2-shared", input.atSecond, pools]);
  const last = opening.lossLedger?.r2LastBatch;
  const batches = { ...opening.lossLedger?.r2BatchDigests };
  if (last) batches[digestOf(last.eventId)] = last.digest;
  const eventKey = digestOf(input.eventId);
  if (batches[eventKey] !== undefined) {
    if (batches[eventKey] !== digest) return invalid();
    return { state: opening, duplicate: true as const, receipts: [] };
  }
  if ((last && input.atSecond < last.atSecond) || opening.lossLedger?.records.some(record => record.id.startsWith(`r2-pool-${digestOf(input.eventId)}-`))) return invalid();
  if (!pools.length && !input.checkpointEmpty) return { state: opening, duplicate: false as const, receipts: [] };
  const nodes = validateFormationTree(opening.formations);
  const document = ensureDeploymentDocument(opening);
  const remainders = { ...opening.lossLedger?.r2Remainders };
  const seen = new Set<string>(), poolIds = new Set<string>();
  const receipts: { nodeId: string; equipmentId?: string; key: string; whole: number; checkpoint: R2LossRemainder; source?: "gm" | "retained" }[] = [];
  for (const pool of pools) {
    const { equipmentId } = pool;
    if (equipmentId !== undefined && (!equipmentId || ["__proto__", "constructor", "prototype"].includes(equipmentId))) return invalid();
    const item = equipmentId === undefined ? "personnel" : `equipment:${equipmentId}`;
    const poolKey = digestOf([pool.deploymentId, item]);
    const amountUnits = Math.round(pool.amount * R2_LOSS_PRECISION);
    if (!Number.isFinite(pool.amount) || pool.amount < 0 || !validCount(amountUnits) || poolIds.has(poolKey) || !pool.sources.length) return invalid();
    poolIds.add(poolKey);
    const included = new Set(includedNodeIds(opening.formations, document, pool.deploymentId));
    let total = amountUnits, exposedCount = 0;
    const sources = pool.sources.map(row => {
      const node = nodes.get(row.nodeId);
      const key = digestOf([row.nodeId, item]);
      if (!node || !included.has(row.nodeId) || seen.has(key) || !validCount(row.exposedCount) || row.exposedCount <= 0 ||
          !validCount(row.exposedShareSeconds) || row.exposedShareSeconds <= 0) return invalid();
      seen.add(key);
      const quantities = equipmentId === undefined ? [node.direct.personnel] : Object.entries(node.direct.equipment ?? {})
        .filter(([id]) => canonicalEquipmentKey(catalog, id) === equipmentId).map(([, quantity]) => quantity);
      const balance = quantities.reduce((sum, quantity) => sum + (knownCombatQuantity(quantity) ?? NaN), 0);
      if (!validCount(balance) || row.exposedCount > balance) return invalid();
      const previous = remainders[key];
      if (previous && (previous.poolId !== row.nodeId || previous.item !== item || previous.latest.eventId === input.eventId ||
          !validCount(previous.sequence) || previous.sequence === 0 || !validCount(previous.remainderUnits) ||
          previous.remainderUnits >= R2_LOSS_PRECISION || !validCount(previous.retiredUnits ?? 0))) return invalid();
      total += previous?.remainderUnits ?? 0;
      exposedCount += row.exposedCount;
      return { ...row, id: row.nodeId, key, previous, balance, available: row.exposedCount };
    });
    if (!validCount(total) || !validCount(exposedCount) || pool.amount > exposedCount) return invalid();
    const fixed = pool.fixed;
    const reconcile = fixed?.reconcileBudget === true;
    if (fixed && (!(fixed.source === "gm" || fixed.source === "retained") || (reconcile && fixed.source !== "retained") ||
        Object.keys(fixed.whole).length !== sources.length || sources.some(row => !Object.hasOwn(fixed.whole, row.id) ||
          !validCount(fixed.whole[row.id]!) || fixed.whole[row.id]! > row.available) ||
        sources.reduce((sum, row) => sum + fixed.whole[row.id]!, 0) !== (reconcile ? Math.floor(total / R2_LOSS_PRECISION) : pool.amount))) return invalid();
    const whole = fixed?.whole ?? distributeR2IntegerLoss(Math.floor(total / R2_LOSS_PRECISION), sources);
    const survivors = sources.filter(row => row.balance > whole[row.id]!);
    // 人工指定的整数保留原余量；选留规则损失时用原场预算加新线余量，不能复制旧线期末余额。
    const fraction = fixed && !reconcile ? Object.fromEntries(sources.map(row => [row.id, row.previous?.remainderUnits ?? 0])) :
      distributeR2IntegerLoss(total % R2_LOSS_PRECISION,
        (survivors.length ? survivors : sources).map(row => ({ ...row, available: R2_LOSS_PRECISION })));
    for (const source of sources) {
      const count = whole[source.id]!;
      const exhausted = count === source.balance;
      const remainder = fraction[source.id] ?? 0;
      const retiredUnits = (source.previous?.retiredUnits ?? 0) + (exhausted ? remainder : 0);
      const sequence = (source.previous?.sequence ?? 0) + 1;
      if (!validCount(retiredUnits) || !validCount(sequence)) return invalid();
      const checkpoint: R2LossRemainder = { poolId: source.nodeId, item, sequence, remainderUnits: exhausted ? 0 : remainder,
        ...(retiredUnits ? { retiredUnits } : {}), latest: { eventId: input.eventId, digest, whole: count } };
      remainders[source.key] = checkpoint;
      receipts.push({ nodeId: source.nodeId, equipmentId, key: source.key, whole: count, checkpoint, ...(fixed ? { source: fixed.source } : {}) });
    }
  }
  const requests: LossRequest[] = [];
  for (const { whole, nodeId, equipmentId, key, source } of receipts) {
    if (whole === 0) continue;
    requests.push({ id: `r2-pool-${digestOf(input.eventId)}-${key}`, formationNodeId: nodeId,
      ...(equipmentId === undefined ? { personnel: whole } : { equipment: { [equipmentId]: whole } }),
      hour: input.atSecond / 3600, source: source === "gm" ? "r2-gm" : source === "retained" ? "r2-retained" : "r2-rules" });
  }
  const state = applyDirectBatch(opening, requests, catalog);
  const ledger = state.lossLedger ?? { schemaVersion: 1 as const, records: [] };
  return { state: { ...state, lossLedger: { ...ledger, r2Remainders: remainders,
    r2BatchDigests: { ...batches, [eventKey]: digest }, r2LastBatch: { eventId: input.eventId, digest, atSecond: input.atSecond } } }, duplicate: false as const, receipts };
}
