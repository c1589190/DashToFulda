import { readFormationCombatView } from "../deployment/combat-power.js";
import { includedNodeIds } from "../deployment/deployments.js";
import { canCommand, commandableNodes } from "../formations/assignment.js";
import { isSeatId, seatSide, type SeatId } from "../model/types.js";
import { projectReadinessForSeat } from "../readiness/projection.js";
import { readReadinessRules } from "../readiness/rules.js";
import { collectSubtreeNodes } from "../formations/subtree.js";
import { loadOfficialState, type RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";

export function seatR2Power(ctx: RunContext, input: { seat: SeatId; deploymentId: string }) {
  if (typeof input.seat !== "string" || !isSeatId(input.seat)) throw new RuntimeError("INVALID_RUNTIME_INPUT", "席位无效");
  const seat = input.seat;
  ctx.auth.require("context.read", { seat });
  const state = loadOfficialState(ctx.deps.saveDir);
  const doc = state.deployments;
  const row = doc?.entities.find(entity => entity.id === input.deploymentId && entity.side === seatSide(seat));
  if (!row || !doc || !canCommand(state.formations, state.commandAssignments, seat, row.formationNodeId)) {
    throw new RuntimeError("PERMISSION_DENIED", "该部署不在本席当前指挥范围");
  }
  const visible = new Set(commandableNodes(state.formations, state.commandAssignments, seat));
  const full = includedNodeIds(state.formations, doc, row.id).every(id => visible.has(id));
  const view = readFormationCombatView(ctx.deps.saveDir, state, row.id, { scope: "deployed", ...(full ? {} : { visibleNodeIds: visible }) });
  const included = new Set(view.contributions.map(item => item.nodeId));
  // 满编对照只用同一批授权节点。满编缺项、异构节点或独立分遣都不能用整棵编制补齐。
  const idealTree = state.formations.ideal;
  const comparable = idealTree?.nodes.some(node => node.id === row.formationNodeId) &&
    collectSubtreeNodes(idealTree, row.formationNodeId).filter(node => included.has(node.id) && (!node.side || node.side === row.side)).length === included.size;
  const ideal = comparable ? readFormationCombatView(ctx.deps.saveDir, state, row.formationNodeId,
    { scope: "ideal", visibleNodeIds: included }).trainedPower : undefined;
  const byModel = new Map<string, number>();
  let personnel = 0, unresolved = false;
  for (const loss of state.lossLedger?.records ?? []) {
    if (!included.has(loss.targetNodeId)) continue;
    if (loss.allocation === "aggregate" && !full) { unresolved = true; continue; }
    personnel += loss.personnel;
    for (const [model, count] of Object.entries(loss.equipment)) byModel.set(model, (byModel.get(model) ?? 0) + count);
  }
  const readiness = (() => {
    if (!full || !state.combatRules || !row.readiness) return undefined;
    try {
      const rules = readReadinessRules(ctx.deps.saveDir, state.combatRules);
      const current = projectReadinessForSeat(state, seat, state.hour, rules).find(unit => unit.deploymentId === row.id);
      if (current) return { organization: current.organization, supplyStatus: current.supplyStatus, stale: current.stale };
    } catch { /* 战备规则不匹配时保留待核，不用默认组织度填充。 */ }
    return undefined;
  })();
  return { deploymentId: row.id, hour: state.hour, kind: row.kind, scope: full ? "deployment" : "authorized-subtotal",
    gaps: view.gaps.map(gap => ({ code: gap.code })), ideal, losses: { personnel, equipment: Object.fromEntries(byModel), unresolved }, readiness,
    rules: view.trainedPower, adopted: full ? view.powerSelection?.adopted : undefined };
}