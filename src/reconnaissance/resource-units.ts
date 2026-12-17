import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { canCommand } from "../formations/assignment.js";
import type { FormationTree } from "../formations/model.js";
import { freezeOpeningCoefficients } from "../simulation/facilities.js";
import {
  ReconError,
  type FrozenReconItem,
  type ReconAirCommitmentInput,
  type ReconUnitOccupancy,
} from "./types.js";

export function resolveFormationNodeId(state: CampaignState, unitId: string): string | undefined {
  if (state.formations.nodes.some((node) => node.id === unitId)) return unitId;
  const deployment = state.deployments?.entities.find(
    (entity) => entity.id === unitId || entity.formationNodeId === unitId,
  );
  if (deployment) return deployment.formationNodeId;
  return state.units[unitId]?.formationNodeId;
}

export function unitExists(state: CampaignState, unitId: string): boolean {
  if (state.units[unitId]) return true;
  if (state.deployments?.entities.some((entity) => entity.id === unitId)) return true;
  return state.formations.nodes.some((node) => node.id === unitId);
}

export function unitSide(state: CampaignState, unitId: string): Side | undefined {
  if (state.units[unitId]) return state.units[unitId]!.side;
  const deployment = state.deployments?.entities.find(
    (entity) => entity.id === unitId || entity.formationNodeId === unitId,
  );
  if (deployment) return deployment.side;
  const nodeId = resolveFormationNodeId(state, unitId);
  if (!nodeId) return undefined;
  let cursor: string | null | undefined = nodeId;
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node = nodes.get(cursor);
    if (node?.side) return node.side;
    cursor = node?.parent_id ?? null;
  }
  return undefined;
}

function isAncestor(tree: FormationTree, ancestorId: string, descendantId: string): boolean {
  if (ancestorId === descendantId) return true;
  const nodes = new Map(tree.nodes.map((node) => [node.id, node]));
  let cursor = nodes.get(descendantId)?.parent_id ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === ancestorId) return true;
    seen.add(cursor);
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  return false;
}

export function unitsRelated(state: CampaignState, leftId: string, rightId: string): boolean {
  if (leftId === rightId) return true;
  const leftNode = resolveFormationNodeId(state, leftId);
  const rightNode = resolveFormationNodeId(state, rightId);
  if (!leftNode || !rightNode) return false;
  return (
    isAncestor(state.formations, leftNode, rightNode) ||
    isAncestor(state.formations, rightNode, leftNode)
  );
}

export function unitsHaveAncestry(state: CampaignState, leftId: string, rightId: string): boolean {
  if (leftId === rightId) return false;
  const leftNode = resolveFormationNodeId(state, leftId);
  const rightNode = resolveFormationNodeId(state, rightId);
  if (!leftNode || !rightNode) return false;
  return (
    isAncestor(state.formations, leftNode, rightNode) ||
    isAncestor(state.formations, rightNode, leftNode)
  );
}

export function rangesOverlap(
  leftStart: number,
  leftEnd: number,
  rightStart: number,
  rightEnd: number,
): boolean {
  return leftStart < rightEnd && rightStart < leftEnd;
}

export function openingCoefficient(state: CampaignState, baseId: string): number {
  return freezeOpeningCoefficients(state.airbases)[baseId] ?? 0;
}

export function validateForceUnits(
  state: CampaignState,
  seat: SeatId,
  side: Side,
  unitIds: string[],
  supportFromSeat: SeatId | undefined,
): void {
  const commandSeat = supportFromSeat ?? seat;
  const seen = new Set<string>();
  for (const unitId of unitIds) {
    if (!unitId || typeof unitId !== "string" || seen.has(unitId)) {
      throw new ReconError("INVALID_RECON_REQUEST", "侦察力量单位编号无效或重复");
    }
    seen.add(unitId);
    if (!unitExists(state, unitId)) {
      throw new ReconError("UNKNOWN_UNIT", `侦察引用未知单位：${unitId}`);
    }
    if (unitSide(state, unitId) !== side) {
      throw new ReconError("ORDER_UNAUTHORIZED", "侦察力量与席位阵营不一致");
    }
    const nodeId = resolveFormationNodeId(state, unitId);
    if (!nodeId || !canCommand(state.formations, state.commandAssignments, commandSeat, nodeId)) {
      throw new ReconError("ORDER_UNAUTHORIZED", "该席位无权指挥所申请侦察力量");
    }
  }
  for (let i = 0; i < unitIds.length; i += 1) {
    for (let j = i + 1; j < unitIds.length; j += 1) {
      if (unitsRelated(state, unitIds[i]!, unitIds[j]!)) {
        throw new ReconError(
          "DUPLICATE_FORMATION_COMMITMENT",
          "同一侦察请求不能重复投入同一建制或父子建制",
        );
      }
    }
  }
}

export function validateAirCommitments(
  state: CampaignState,
  side: Side,
  air: ReconAirCommitmentInput[],
  options: { availableSorties?: Partial<Record<Side, number>>; taskId?: string } = {},
): Array<ReconAirCommitmentInput & { side: Side; coefficient: number; effectiveSorties: number }> {
  const seen = new Set<string>();
  const output: Array<
    ReconAirCommitmentInput & { side: Side; coefficient: number; effectiveSorties: number }
  > = [];
  const used: Record<Side, number> = { red: 0, blue: 0 };
  for (const item of air) {
    if (!item || typeof item.shareId !== "string" || !item.shareId.trim()) {
      throw new ReconError("INVALID_AIR_COMMITMENT", "航空侦察份额缺少编号");
    }
    if (seen.has(item.shareId)) {
      throw new ReconError("DUPLICATE_ALLOCATION", `航空份额编号重复：${item.shareId}`, {
        shareId: item.shareId,
      });
    }
    seen.add(item.shareId);
    const base = state.airbases[item.baseId];
    if (!base) {
      throw new ReconError("UNKNOWN_AIRBASE", "航空侦察引用未知机场");
    }
    if (base.side !== side || (item.side && item.side !== side)) {
      throw new ReconError("INVALID_AIR_COMMITMENT", "航空侦察机场或阵营与席位不符");
    }
    if (
      !Number.isInteger(item.sorties) ||
      item.sorties <= 0
    ) {
      throw new ReconError("INVALID_AIR_COMMITMENT", "航空侦察架次必须为正整数");
    }
    const coefficient = openingCoefficient(state, base.id);
    const effectiveSorties = Math.floor(item.sorties * coefficient);
    if (effectiveSorties <= 0) {
      throw new ReconError("INVALID_AIR_COMMITMENT", "机场无可用出动能力");
    }
    used[side] += effectiveSorties;
    if (options.availableSorties && options.availableSorties[side] !== undefined) {
      if (used[side] > options.availableSorties[side]!) {
        throw new ReconError("SORTIE_CAPACITY_EXCEEDED", "侦察架次超过可用资源");
      }
    }
    output.push({
      ...item,
      side,
      coefficient,
      effectiveSorties,
    });
  }
  return output;
}

