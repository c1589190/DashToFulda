import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { validateAirCommitments, rangesOverlap, unitsHaveAncestry } from "./resource-units.js";
import { canCommand } from "../formations/assignment.js";
import type { FormationTree } from "../formations/model.js";
import { freezeOpeningCoefficients } from "../simulation/facilities.js";
import {
  ReconError,
  type FrozenReconItem,
  type ReconAirCommitmentInput,
  type ReconUnitOccupancy,
} from "./types.js";

export interface ResourceCommitment {
  taskId: string;
  side: Side;
  seat: SeatId;
  unitIds: string[];
  occupancy: ReconUnitOccupancy[];
  air: Array<ReconAirCommitmentInput & { side: Side; effectiveSorties: number; coefficient: number }>;
  supportPending?: boolean;
}

export function commitmentsFromItems(
  state: CampaignState,
  items: FrozenReconItem[],
  options: {
    availableSorties?: Partial<Record<Side, number>>;
    existingOccupancy?: ReconUnitOccupancy[];
  } = {},
): ResourceCommitment[] {
  const commitments: ResourceCommitment[] = [];
  for (const item of items) {
    if (item.kind === "none") continue;
    const supportPending = Boolean(item.force.supportFromSeat && !item.force.supportApproved);
    const unitIds = [...item.force.unitIds];
    const air = validateAirCommitments(state, item.side, item.force.air, {
      ...(options.availableSorties && !supportPending
        ? { availableSorties: options.availableSorties }
        : {}),
      taskId: item.id,
    });
    const occupancy: ReconUnitOccupancy[] = supportPending
      ? []
      : unitIds.map((unitId) => ({
          taskId: item.id,
          side: item.side,
          seat: item.seat,
          unitId,
          startHour: item.constraints.startHour,
          endHour: item.constraints.endHour,
        }));
    commitments.push({
      taskId: item.id,
      side: item.side,
      seat: item.seat,
      unitIds,
      occupancy,
      air: supportPending ? [] : air,
      supportPending,
    });
  }
  assertResourceConflicts(
    state,
    commitments,
    options.existingOccupancy ?? [],
    options.availableSorties,
  );
  return commitments;
}

export function assertResourceConflicts(
  state: CampaignState,
  commitments: ResourceCommitment[],
  existingOccupancy: ReconUnitOccupancy[] = [],
  availableSorties?: Partial<Record<Side, number>>,
): void {
  const shareOwners = new Map<string, string>();
  const occupancy: ReconUnitOccupancy[] = [...existingOccupancy];
  const airUsed: Record<Side, number> = { red: 0, blue: 0 };
  for (const commitment of commitments) {
    if (commitment.supportPending) continue;
    occupancy.push(...commitment.occupancy);
    for (const air of commitment.air) {
      const owner = shareOwners.get(air.shareId);
      if (owner && owner !== commitment.taskId) {
        throw new ReconError(
          "DUPLICATE_ALLOCATION",
          `航空份额 ${air.shareId} 被重复分配`,
          { shareId: air.shareId, conflictTaskIds: [owner, commitment.taskId] },
        );
      }
      shareOwners.set(air.shareId, commitment.taskId);
      airUsed[commitment.side] += air.effectiveSorties;
    }
  }
  for (const side of ["red", "blue"] as const) {
    const available = availableSorties?.[side];
    if (available !== undefined && airUsed[side] > available) {
      throw new ReconError("SORTIE_CAPACITY_EXCEEDED", "侦察架次超过可用资源");
    }
  }
  for (let i = 0; i < occupancy.length; i += 1) {
    const left = occupancy[i]!;
    for (let j = i + 1; j < occupancy.length; j += 1) {
      const right = occupancy[j]!;
      if (left.side !== right.side) continue;
      if (!rangesOverlap(left.startHour, left.endHour, right.startHour, right.endHour)) continue;
      if (left.unitId === right.unitId) {
        throw new ReconError("RESOURCE_CONFLICT", "同一单位在重叠时段被重复占用", {
          conflictTaskIds: [left.taskId, right.taskId],
          unitId: left.unitId,
        });
      }
      if (unitsHaveAncestry(state, left.unitId, right.unitId)) {
        throw new ReconError(
          "DUPLICATE_FORMATION_COMMITMENT",
          "父建制与分遣队在重叠时段重复投入",
          {
            conflictTaskIds: [left.taskId, right.taskId],
            unitId: left.unitId,
          },
        );
      }
    }
  }
}

export function itemOccupancy(item: FrozenReconItem): ReconUnitOccupancy[] {
  if (item.kind === "none" || (item.force.supportFromSeat && !item.force.supportApproved)) {
    return [];
  }
  return item.force.unitIds.map((unitId) => ({
    taskId: item.id,
    side: item.side,
    seat: item.seat,
    unitId,
    startHour: item.constraints.startHour,
    endHour: item.constraints.endHour,
  }));
}

export * from "./resource-units.js";
