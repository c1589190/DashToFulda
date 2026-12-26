import { RuntimeError } from "../runtime/errors.js";
import { r2ReplaySelection, type R2ReplaySelection } from "../simulation/r2-campaign-replay.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { readFormationEquipmentCatalog } from "../formations/combat-definition.js";
import { canonicalEquipmentKey } from "../formations/equipment.js";
import { knownCombatQuantity } from "../formations/combat-contribution.js";
import { branchLineage, nodeStateForView, readTimelineView } from "./store.js";
import type { TimelineDeps } from "./op-runner.js";

export interface R2RetentionPreviewInput {
  branchId: string;
  sourceNodeId: string;
  selection: R2ReplaySelection;
}

/** 只读预检；无法在期初证明的因果关系交给按时间核账的候选试算。 */
export function previewR2Retention(deps: TimelineDeps, input: R2RetentionPreviewInput) {
  const view = readTimelineView(deps.saveDir);
  const branch = view.branches.get(input.branchId);
  const node = view.nodes.get(input.sourceNodeId);
  const head = branch && view.nodes.get(branch.headNodeId);
  const selected = r2ReplaySelection.safeParse(input.selection);
  if (!branch || branch.branchId === view.formalBranch.branchId || !head || !node?.historyRef || !selected.success ||
      ![...view.branches.values()].some(row => row.branchId !== branch.branchId && branchLineage(view, row).some(item => item.nodeId === node.nodeId))) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "保留预检须选择已有来源战果及独立目标分支");
  }
  const history = parseRoundHistory(deps.saveDir, node.historyRef);
  if (!history.r2 || history.openingHour < head.hour) throw new RuntimeError("INVALID_RUNTIME_INPUT", "来源不是目标节点之后的 R2 正式战果");
  const target = nodeStateForView(deps.saveDir, view, head);
  const balances = new Map(target.formations.nodes.map(row => [row.id, row.direct]));
  const catalog = readFormationEquipmentCatalog(deps.saveDir, target.formations);
  const sameOpening = target.hour === history.openingHour;
  const options = new Map(selected.data.retain.map(row => [row.targetId, row]));
  const requested = [...options.keys(), ...(selected.data.decisions ?? []).map(row => row.targetId)];
  if (options.size !== selected.data.retain.length || requested.some(id => !history.r2!.engagements.some(event => event.contest === id))) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "保留项未对应到唯一来源交战");
  }
  const events = history.r2.engagements.flatMap(event => {
    const choice = options.get(event.contest);
    if (!choice) return [];
    const debits = (["a", "b"] as const).filter(side => choice.effects.includes(`${side}.losses`)).flatMap(side => {
      const units = new Set([event.effects.motion[side].deploymentId, ...(event.effects.reinforcementMotion ?? [])
        .filter(row => row.side === side).map(row => row.deploymentId)]);
      const pools = event.lossInputs?.filter(row => units.has(row.deploymentId)) ?? [];
      return event.losses.filter(row => row.whole > 0 && pools.some(pool => pool.equipmentId === row.equipmentId && pool.sourceNodeIds.includes(row.nodeId))).map(row => {
        const direct = balances.get(row.nodeId);
        const quantities = row.equipmentId ? Object.entries(direct?.equipment ?? {})
          .filter(([id]) => canonicalEquipmentKey(catalog, id) === row.equipmentId).map(([, value]) => value) : [direct?.personnel];
        const counts = quantities.map(quantity => quantity && knownCombatQuantity(quantity));
        const available = sameOpening && direct && counts.every(count => count !== undefined)
          ? counts.reduce<number>((sum, count) => sum + count!, 0) : undefined;
        return { side, nodeId: row.nodeId, equipmentId: row.equipmentId, required: row.whole, available,
          status: available === undefined ? "needs-trial" : available < row.whole ? "insufficient-opening-balance" : "within-opening-balance" };
      });
    });
    return [{ eventId: event.contest, source: { outcome: event.effects.outcome, cells: event.dice.table.cells, roll: event.dice.roll },
      effects: choice.effects, reason: choice.reason, debits, dependencies: [...new Set(event.effects.motion.a.eligible.concat(event.effects.motion.b.eligible))],
      requiresTrial: true }];
  });
  return { branchId: branch.branchId, version: branch.revision, headNodeId: head.nodeId, sourceNodeId: node.nodeId, sourceDigest: history.digest,
    selected: selected.data, previewDigest: digestOf([branch.revision, head.stateDigest, history.digest, selected.data]), events };
}
