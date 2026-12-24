import type { CampaignState } from "../model/campaign.js";
import { seatSide, type SeatId } from "../model/types.js";
import { effectiveSeat } from "../formations/assignment.js";
import { withFormationIndex } from "../formations/validate.js";
import { effectiveReadinessAccess, readinessActionGate, type EffectiveReadinessAccess } from "./access.js";
import { assertReadinessSecond, ReadinessError, type ReadinessAction } from "./model.js";
import { assertReadinessRules, organizationBand, type ReadinessRules } from "./rules.js";
import { carryHours, supplyAccounts, supplyFlows } from "./supply.js";

const actions: readonly ReadinessAction[] = ["move", "attack", "defend", "rest", "withdraw", "disengage", "rout", "breakout", "reinforce", "replenish"];
const noAccess: EffectiveReadinessAccess = { status: "cutoff", withdrawal: "unknown", throughput: 0, source: "graph", allow: [] };

/** 只投影本座席当前授权的部署；不传播路线图、依据正文、特批或核销细节。 */
export function projectReadinessForSeat(state: CampaignState, seat: SeatId, atHour: number, rules: ReadinessRules) {
  if (state.combatRules?.version !== "R2") return [];
  const requested = Math.floor(atHour * 3600 + 1e-9);
  assertReadinessSecond(requested);
  return withFormationIndex(state.formations, () => (state.deployments?.entities ?? []).flatMap(entity => {
    const readiness = entity.readiness;
    if (!readiness || readiness.settledSecond > requested || entity.side !== seatSide(seat) ||
        effectiveSeat(state.formations, state.commandAssignments, entity.formationNodeId) !== seat) return [];
    assertReadinessRules(readiness, rules);
    let supplyStatus: string;
    try { supplyStatus = effectiveReadinessAccess(readiness, rules).status; }
    catch (error) {
      if (!(error instanceof ReadinessError)) throw error;
      supplyStatus = "needs-ruling";
    }
    const reserveHours = carryHours(supplyFlows(readiness, rules, noAccess, "move"));
    const available = actions.filter(action => {
      if (supplyStatus === "needs-ruling") return false;
      try { return readinessActionGate(readiness, rules, action).allowed; }
      catch (error) { if (error instanceof ReadinessError) return false; throw error; }
    });
    return [{
      deploymentId: entity.id, settledSecond: readiness.settledSecond, stale: readiness.settledSecond < requested,
      organization: readiness.organization, ...organizationBand(rules, readiness.organization),
      supplyStatus, mode: readiness.supply.mode, ...(reserveHours !== undefined ? { reserveHours } : {}),
      inventory: supplyAccounts(readiness).map(({ item, stock }) => ({ item, balance: stock.balance, capacity: stock.capacity })),
      actions: available,
    }];
  }).sort((a, b) => a.deploymentId.localeCompare(b.deploymentId)));
}
