import type { CampaignState } from "../model/campaign.js";
import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { intelligenceQuery } from "../intelligence/query.js";
import type { R1BattleReport, R1ObjectiveState, R1OrderReceipt } from "../simulation/r1-types.js";

export interface R1SeatProjection {
  campaignId: string;
  hour: number;
  seat: SeatId;
  side: "red" | "blue";
  ownUnits: Array<Record<string, unknown>>;
  ownAirbases: Array<Record<string, unknown>>;
  intelligence: ReturnType<typeof intelligenceQuery>;
  receipts: Array<Record<string, unknown>>;
  reports: R1BattleReport[];
  news: string[];
  objectives: Array<Record<string, unknown>>;
}

export function projectR1ForSeat(
  state: CampaignState,
  seat: SeatId,
  atHour: number,
  extras: {
    reports?: R1BattleReport[];
    receipts?: Map<string, R1OrderReceipt> | R1OrderReceipt[];
    news?: string[];
    objectives?: R1ObjectiveState[];
  } = {},
): R1SeatProjection {
  const side = seatSide(seat);
  const receiptsList =
    extras.receipts instanceof Map
      ? [...extras.receipts.values()]
      : extras.receipts ?? [];
  const ownUnits = Object.values(state.units)
    .filter((unit) => unit.side === side)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((unit) => {
      const profile = state.r1?.units?.[unit.id];
      const raw = unit as unknown as Record<string, unknown>;
      return {
        id: unit.id,
        name: unit.name,
        side: unit.side,
        location: { ...unit.location },
        personnel: unit.personnel,
        equipment: { ...unit.equipment },
        losses: {
          personnel: unit.losses?.personnel ?? 0,
          equipment: { ...(unit.losses?.equipment ?? {}) },
        },
        ...(profile?.morale || raw.morale
          ? { morale: profile?.morale ?? raw.morale }
          : {}),
        ...(profile?.baseCombatPower !== undefined || typeof raw.baseCombatPower === "number"
          ? { baseCombatPower: profile?.baseCombatPower ?? raw.baseCombatPower }
          : {}),
        ...(profile?.currentCombatPower !== undefined ||
        typeof raw.currentCombatPower === "number"
          ? {
              currentCombatPower:
                profile?.currentCombatPower ?? raw.currentCombatPower,
            }
          : {}),
      };
    });
  const ownAirbases = Object.values(state.airbases)
    .filter((airbase) => airbase.side === side)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((airbase) => ({
      id: airbase.id,
      name: airbase.name,
      side: airbase.side,
      location: airbase.location && { ...airbase.location },
      status: airbase.status,
      repairHoursRemaining: airbase.repairHoursRemaining,
    }));
  const objectives = (extras.objectives ?? state.r1?.objectives ?? []).map((item) => ({
    objectiveId: item.objectiveId,
    ...(item.description ? { description: item.description } : {}),
    ...(item.status ? { status: item.status } : {}),
    ...(item.ownerSide !== undefined ? { ownerSide: item.ownerSide } : {}),
    ...(item.hour !== undefined ? { hour: item.hour } : {}),
  }));
  return {
    campaignId: state.campaignId,
    hour: atHour,
    seat,
    side,
    ownUnits,
    ownAirbases,
    intelligence: intelligenceQuery(state, { side, seat, atHour }),
    receipts: receiptsList
      .filter((receipt) => receipt.seat === seat)
      .map((receipt) => ({
        actionId: receipt.actionId,
        candidateId: receipt.candidateId,
        seat: receipt.seat,
        side: receipt.side,
        status: receipt.status,
        eventIds: [...receipt.eventIds],
        ...(receipt.reason ? { reason: receipt.reason } : {}),
        ...(receipt.actualUnits ? { actualUnits: [...receipt.actualUnits] } : {}),
        ...(receipt.actualSorties ? { actualSorties: { ...receipt.actualSorties } } : {}),
      })),
    reports: (extras.reports ?? []).filter((report) => report.side === side),
    news: [...(extras.news ?? [])],
    objectives,
  };
}
