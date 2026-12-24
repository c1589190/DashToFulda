import { knownCombatQuantity, type CombatGap } from "../formations/combat-contribution.js";
import { canonicalEquipmentKey, type EquipmentCatalog } from "../formations/equipment.js";
import type { FormationNode, Quantity } from "../formations/model.js";
import { includedNodeIdsForSubtree } from "./deployments.js";
import type { DeploymentDocument, DeploymentStateView } from "./types.js";

/** 在查询副本上扣减能唯一定位的聚合损失；歧义保留在原账，不猜分摊比例。 */
export function attributeCombatLosses(state: DeploymentStateView, doc: DeploymentDocument,
  snapshots: Map<string, FormationNode>, catalog?: EquipmentCatalog,
): Map<string, CombatGap[]> {
  const gaps = new Map<string, CombatGap[]>();
  const affected = new Map<string, string[]>();
  function sourcesFor(nodeId: string) {
    if (!affected.has(nodeId)) affected.set(nodeId, includedNodeIdsForSubtree(state.formations, doc, nodeId));
    return affected.get(nodeId)!;
  }
  for (const loss of state.lossLedger?.records ?? []) {
    if (loss.allocation !== "aggregate") continue;
    const ids = sourcesFor(loss.targetNodeId);
    const items = [{ personnel: true, key: "personnel", amount: loss.personnel },
      ...Object.entries(loss.equipment).map(([key, amount]) => ({ personnel: false, key, amount }))];
    for (const { key, amount, personnel } of items) {
      if (amount <= 0) continue;
      const item = personnel ? key : canonicalEquipmentKey(catalog, key);
      const candidates: { id: string; quantities: Quantity[] }[] = [];
      for (const id of ids) {
        const node = snapshots.get(id)!;
        const quantities = personnel ? [node.direct.personnel] : Object.entries(node.direct.equipment ?? {})
          .filter(([label]) => canonicalEquipmentKey(catalog, label) === item).map(([, quantity]) => quantity);
        if (quantities.some(quantity => knownCombatQuantity(quantity) !== 0)) candidates.push({ id, quantities });
      }
      const single = candidates.length === 1 ? candidates[0] : undefined;
      const known = single?.quantities.every(quantity => knownCombatQuantity(quantity) !== undefined);
      if (single && known && single.quantities.reduce((sum, quantity) => sum + quantity.value!, 0) >= amount) {
        let remaining = amount;
        for (const quantity of single.quantities) {
          const deduction = Math.min(remaining, quantity.value!);
          quantity.value! -= deduction;
          remaining -= deduction;
        }
        continue;
      }
      for (const id of candidates.length ? candidates.map(candidate => candidate.id) : ids) {
        const entries = gaps.get(id) ?? [];
        if (!entries.some(gap => gap.item === item)) entries.push({ code: "UNALLOCATED_LOSS", item, nodeId: id });
        gaps.set(id, entries);
      }
    }
  }
  return gaps;
}
