import { includedNodeIds } from "../deployment/deployments.js";
import { canCommand } from "../formations/assignment.js";
import { loadFormationCombatDefinitions } from "../formations/combat-definition.js";
import type { CampaignState } from "../model/campaign.js";
import type { SeatId } from "../model/types.js";
import { readReadinessRules } from "../readiness/rules.js";
import { commitmentPlanner } from "../simulation/r2-commitment.js";
import type { CompiledTactic } from "../tactics/compiler.js";
import type { TacticRules } from "../tactics/rules.js";
import { settleTacticWindow } from "../tactics/settlement.js";

/** 使用当前受权编制和战备副本，预估真实投入/费用，不生成行动、账务或骰稿。 */
export function estimateOwnTactic(saveDir: string, state: CampaignState, seat: SeatId, nodeIds: string[], card: CompiledTactic, tactics: TacticRules) {
  const binding = state.combatRules;
  const document = state.deployments;
  if (binding?.version !== "R2" || !document) return [];
  const evidence = (() => {
    try { return { readiness: readReadinessRules(saveDir, binding), definitions: loadFormationCombatDefinitions(saveDir, binding) }; }
    catch { return undefined; }
  })();
  const planned = nodeIds.map(nodeId => document.entities.find(row => row.formationNodeId === nodeId));
  return planned.map((entity, index) => {
    if (!entity?.readiness || !includedNodeIds(state.formations, document, entity.id).every(id =>
        canCommand(state.formations, state.commandAssignments, seat, id))) {
      return { nodeId: nodeIds[index], status: "insufficient-visible-deployment" as const };
    }
    if (!evidence) return { nodeId: nodeIds[index], status: "needs-ruling" as const };
    try {
      const { readiness, definitions } = evidence;
      const fromSecond = entity.readiness.settledSecond;
      const scope = { engagementId: "tactic-estimate", deploymentId: entity.id, fromSecond, toSecond: fromSecond + 600 };
      const plan = commitmentPlanner(state, definitions, entity.side, scope);
      const chosen = plan(card);
      const fallback = { balanced: plan(tactics.presets.get("balanced")!), preserve: plan(tactics.presets.get("preserve")!) };
      const { receipt } = settleTacticWindow(entity.readiness, readiness, tactics, card, { scope, actionId: "estimate", intensity: "low",
        pools: chosen.actualPools, chosen, alternatives: fallback });
      return { nodeId: nodeIds[index], status: "estimated" as const, seconds: 600, exposedShares: receipt.exposedShares,
        stock: receipt.stock, organization: receipt.organization, reservedSeconds: receipt.reservedSeconds, fallback: receipt.fallback };
    } catch {
      return { nodeId: nodeIds[index], status: "needs-ruling" as const };
    }
  });
}