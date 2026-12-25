import type { CampaignState } from "../model/campaign.js";
import { knownCombatQuantity } from "../formations/combat-contribution.js";
import { canonicalEquipmentKey, type EquipmentCatalog } from "../formations/equipment.js";
import { validateFormationTree } from "../formations/validate.js";
import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import { accrueR2Loss } from "../simulation/r2-loss-budget.js";
import { digestOf } from "../storage/digest.js";
import { applyLoss } from "./ledger.js";

export interface R2DirectLossBudget {
  nodeId: string;
  /** 省略为人员；装备按型号区分，不把旧型号的余量扣到替换型号。 */
  equipmentId?: string;
  sequence: number;
  amount: number;
}

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "当期损失缺少唯一的直属来源或可验证余额"); }

/** 写入同一份统一损失账；多条账项在独立副本处理，任一失败不返回部分结果。 */
export function applyR2DirectLossBatch(opening: CampaignState, input: {
  eventId: string; atSecond: number; budgets: readonly R2DirectLossBudget[];
}, catalog?: EquipmentCatalog) {
  assertReadinessSecond(input.atSecond);
  if (opening.combatRules?.version !== "R2" || !input.eventId) return invalid();
  let state = opening;
  const seen = new Set<string>();
  const budgets = input.budgets.map(budget => {
    const equipmentId = budget.equipmentId === undefined ? undefined : canonicalEquipmentKey(catalog, budget.equipmentId);
    if (equipmentId !== undefined && (!equipmentId || ["__proto__", "constructor", "prototype"].includes(equipmentId))) return invalid();
    const item = equipmentId === undefined ? "personnel" : `equipment:${equipmentId}`;
    return { budget, equipmentId, item, key: digestOf([budget.nodeId, item]) };
  }).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const digest = digestOf([input.atSecond, budgets.map(({ key, budget }) => [key, budget.sequence, budget.amount])]);
  const last = opening.lossLedger?.r2LastBatch;
  const batches = { ...opening.lossLedger?.r2BatchDigests };
  if (last) batches[digestOf(last.eventId)] = last.digest;
  const eventKey = digestOf(input.eventId);
  if (batches[eventKey] !== undefined && batches[eventKey] !== digest) return invalid();
  if (last && (input.atSecond < last.atSecond || (last.eventId === input.eventId && last.digest !== digest))) return invalid();
  const receipts = [];
  for (const { budget, equipmentId, item, key } of budgets) {
    if (seen.has(key)) return invalid();
    seen.add(key);
    const source = validateFormationTree(state.formations).get(budget.nodeId);
    if (!source) return invalid();
    const stocks = equipmentId === undefined ? [source.direct.personnel] : Object.entries(source.direct.equipment ?? {})
      .filter(([id]) => canonicalEquipmentKey(catalog, id) === equipmentId).map(([, quantity]) => quantity);
    const remaining = stocks.map(knownCombatQuantity);
    if (remaining.some(value => value === undefined)) return invalid();
    const current = remaining.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    const debit = accrueR2Loss(state.lossLedger?.r2Remainders?.[key], {
      poolId: budget.nodeId, item, eventId: input.eventId, sequence: budget.sequence, amount: budget.amount,
    }, current);
    receipts.push({ ...debit, nodeId: budget.nodeId, item });
    if (!debit.apply) continue;
    if (debit.whole > 0) {
      state = applyLoss(state, {
        id: `r2-loss-${digestOf([input.eventId, key])}`, formationNodeId: budget.nodeId,
        ...(equipmentId === undefined ? { personnel: debit.whole } : { equipment: { [equipmentId]: debit.whole } }),
        hour: input.atSecond / 3600, source: "r2-rules",
      }, { catalog }).state;
    }
    const ledger = state.lossLedger ?? { schemaVersion: 1 as const, records: [] };
    state = { ...state, lossLedger: { ...ledger, r2Remainders: { ...ledger.r2Remainders, [key]: debit.checkpoint } } };
  }
  if (receipts.some(row => row.apply) && receipts.some(row => !row.apply)) return invalid();
  if (state !== opening && state.lossLedger) {
    state = { ...state, lossLedger: { ...state.lossLedger, r2BatchDigests: { ...batches, [eventKey]: digest }, r2LastBatch: { eventId: input.eventId, atSecond: input.atSecond, digest } } };
  }
  return { state, receipts };
}
