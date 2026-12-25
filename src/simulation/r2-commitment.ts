import { combatPowerForCommitment, pendingOrActivePowerRuling, selectCombatPower } from "../deployment/combat-power-ruling.js";
import { formationCombatView } from "../deployment/combat-power.js";
import type { R2SharedLossPool } from "../deployment/r2-shared-loss.js";
import { directCombatContribution, type ArmorGroup, type PenetrationGroup } from "../formations/combat-contribution.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import type { FormationCombatDefinitions } from "../formations/combat-definition.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { ReadinessError } from "../readiness/model.js";
import type { CompiledTactic } from "../tactics/compiler.js";
import { bindTacticFrontage, type TacticFrontagePool } from "../tactics/frontage.js";
import type { TacticSettlementInput } from "../tactics/settlement.js";
import { allocateR2Frontage } from "./r2-frontage.js";

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "缺少可核实的直属余额、配员或实际投入"); }

/** 隔离算例以一人为一份；仅接纳整窗在场的部署。按实际人数重算完整车组，不能按比例制造半辆车。 */
export function commitmentPlanner(state: CampaignState, definitions: FormationCombatDefinitions, side: Side,
  scope: TacticSettlementInput["scope"], frontage?: number, catalog?: EquipmentCatalog) {
  const { engagementId, deploymentId, fromSecond, toSecond } = scope;
  const view = formationCombatView(state, deploymentId, definitions, { scope: "deployed", catalog });
  if (!view.trainedPower || view.gaps.length || view.deploymentId !== deploymentId) return invalid();
  const nodes = new Map(state.formations.nodes.map(node => [node.id, node]));
  const accounts = new Map(view.contributions.map(row => [row.nodeId, row]));
  const pools: TacticFrontagePool[] = view.contributions.filter(row => row.personnel).map(row => ({
    id: row.nodeId, deploymentId, side, shares: row.personnel!, reserve: 0, priority: 0,
    group: row.armorGroups.length ? "armor" : "infantry", arrivedSecond: fromSecond, deployedSecond: fromSecond, releaseSecond: toSecond,
  }));
  const capacity = pools.reduce((sum, row) => sum + row.shares, 0);
  const ruling = pendingOrActivePowerRuling(state, deploymentId, fromSecond / 3600);
  const active = ruling && ruling.fromHour * 3600 < toSecond &&
    (ruling.engagementId === undefined || ruling.engagementId === engagementId) ? ruling : undefined;
  if (active && (active.fromHour * 3600 > fromSecond || (active.untilHour !== undefined && active.untilHour * 3600 < toSecond))) return invalid();
  const selection = selectCombatPower(view.trainedPower, active);
  return (card: CompiledTactic) => {
    const allowed = Math.min(capacity, frontage ?? capacity);
    const { exposure } = allocateR2Frontage({ engagementId, window: scope, pools: bindTacticFrontage(pools, card),
      steps: (["red", "blue"] as const).map(color => ({ side: color, atSecond: fromSecond, frontage: allowed, admit: capacity })) });
    if (!capacity) return invalid();
    const lossBudget: Record<string, number> = {};
    const losses = new Map<string, { equipmentId?: string; focusGroup: string; sources: Array<R2SharedLossPool["sources"][number]> }>();
    const armor: ArmorGroup[] = [], penetration: PenetrationGroup[] = [];
    const actualPools = exposure.map(({ poolId, shares }) => {
      const account = accounts.get(poolId)!, node = nodes.get(poolId)!;
      const equipment = Object.fromEntries(account.equipment.map(row => [row.equipmentId,
        { status: "known" as const, value: Math.floor(row.operable * shares / account.personnel!) }]));
      const actual = directCombatContribution({ ...node, direct: { personnel: { status: "known", value: shares }, equipment } },
        definitions, { training: account.training, catalog });
      if (!actual.trainedPower || actual.gaps.length) return invalid();
      armor.push(...actual.armorGroups);
      penetration.push(...actual.penetrationGroups);
      const lossGroups = new Set<string>();
      function expose(exposedCount: number, focusGroup: string, equipmentId?: string) {
        if (!exposedCount) return;
        const key = equipmentId ?? "";
        const pool = losses.get(key) ?? { equipmentId, focusGroup, sources: [] };
        pool.sources.push({ nodeId: poolId, exposedCount, exposedShareSeconds: exposedCount * (toSecond - fromSecond) });
        losses.set(key, pool);
        lossGroups.add(focusGroup);
        lossBudget[focusGroup] = (lossBudget[focusGroup] ?? 0) + exposedCount;
      }
      expose(shares, "infantry");
      for (const item of actual.equipment) expose(item.operable,
        actual.armorGroups.some(row => row.equipmentId === item.equipmentId) ? "armor" : "equipment", item.equipmentId);
      const power = active ? combatPowerForCommitment(selection.rules, selection.adopted, actual.trainedPower, shares / capacity) : actual.trainedPower;
      return { poolId, deploymentId, shares, power, lossGroups: [...lossGroups] };
    });
    const operable = view.contributions.reduce((n,row) => n + row.equipment.reduce((sum,e) => sum + e.operable,0),0);
    const committed = [...losses.values()].reduce((n,pool) => n + (pool.equipmentId ? pool.sources.reduce((sum,s)=>sum+s.exposedCount,0) : 0),0);
    return { capacity, operable, committed, exposure, actualPools, armor, penetration, losses: [...losses.values()], lossBudget, selection };
  };
}
