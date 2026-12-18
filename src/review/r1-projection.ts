import type { CampaignState } from "../model/campaign.js";
import type { SeatId } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { intelligenceQuery } from "../intelligence/query.js";
import type { R1BattleReport, R1ObjectiveState, R1OrderReceipt } from "../simulation/r1-types.js";
import type { MobilizationUnitView } from "../mobilization/types.js";

function subtreeNodeIds(state: CampaignState, rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of state.formations.nodes) {
    if (!node.parent_id) continue;
    const list = children.get(node.parent_id) ?? [];
    list.push(node.id);
    children.set(node.parent_id, list);
  }
  const output = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    output.add(current);
    for (const child of children.get(current) ?? []) stack.push(child);
  }
  return output;
}

function stockGapSum(
  initial: { personnel: number; equipment: Record<string, number> },
  target: { personnel: number; equipment: Record<string, number> },
): number {
  let total = Math.max(0, target.personnel - initial.personnel);
  for (const model of new Set([...Object.keys(initial.equipment), ...Object.keys(target.equipment)])) {
    total += Math.max(0, (target.equipment[model] ?? 0) - (initial.equipment[model] ?? 0));
  }
  return total;
}

function stockIssuedSum(issued: { personnel: number; equipment: Record<string, number> }): number {
  let total = Math.max(0, issued.personnel);
  for (const amount of Object.values(issued.equipment)) total += Math.max(0, amount);
  return total;
}

export function unitMobilizationView(
  state: CampaignState,
  formationNodeId: string,
): MobilizationUnitView | undefined {
  const mobilization = state.mobilization;
  if (!mobilization || !mobilization.nodes) return undefined;
  const subtree = subtreeNodeIds(state, formationNodeId);
  const nodes = Object.values(mobilization.nodes)
    .filter((node) => subtree.has(node.nodeId))
    .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  if (nodes.length === 0) return undefined;
  const gapTotal = nodes.reduce((sum, node) => sum + stockGapSum(node.initial, node.target), 0);
  const issuedTotal = nodes.reduce((sum, node) => sum + stockIssuedSum(node.cumulativeIssued), 0);
  const progressPercent = gapTotal > 0 ? Math.min(100, (issuedTotal / gapTotal) * 100) : 100;
  const active = nodes.filter((node) => node.status === "active");
  const terminated = nodes.filter((node) => node.status === "terminated");
  const pending = nodes.filter((node) => node.status === "pending");
  const allCompleted = nodes.every((node) => node.status === "completed");
  const status: MobilizationUnitView["status"] =
    active.length > 0 && terminated.length > 0
      ? "mixed"
      : active.length > 0
        ? "active"
        : terminated.length > 0
          ? "terminated"
          : allCompleted
            ? "completed"
            : pending.length > 0
              ? "pending"
              : "mixed";
  const activeExpected = active
    .map((node) => node.expectedCompletionHour)
    .filter((value): value is number => typeof value === "number");
  const expectedCompletionHour =
    activeExpected.length > 0
      ? Math.max(...activeExpected)
      : allCompleted
        ? Math.max(...nodes.map((node) => node.completionHour ?? 0))
        : undefined;
  const reduction = Math.max(...nodes.map((node) => node.lastReduction ?? 0));
  const stopReason = terminated.length > 0 ? terminated[0]?.stopReason ?? "direct-combat" : undefined;
  const stopEventRefs = terminated.flatMap((node) => node.stopEventRefs ?? []);
  const warnings: string[] = [];
  if (active.length > 0 || pending.length > 0) {
    warnings.push("尚未完成动员；提前投入一线作战将永久中止剩余动员。");
  }
  if (reduction > 0) {
    warnings.push(`本轮动员受袭扰干扰，速度降低 ${Math.round(reduction * 100)}%。`);
  }
  if (terminated.length > 0) {
    warnings.push("部分或全部建制动员已永久中止，未到位兵力不会继续补充。");
  }
  return {
    planVersion: mobilization.planVersion,
    status,
    progressPercent,
    ...(expectedCompletionHour !== undefined ? { expectedCompletionHour } : {}),
    ...(activeExpected.length > 0
      ? {
          remainingHours: Math.max(
            0,
            Math.max(...activeExpected) - (nodes[0]?.lastUpdatedHour ?? state.hour),
          ),
        }
      : {}),
    ...(reduction > 0 ? { reductionThisRound: reduction } : {}),
    interference: reduction > 0,
    ...(stopReason ? { stopReason } : {}),
    ...(stopEventRefs.length > 0 ? { stopEventRefs: [...new Set(stopEventRefs)] } : {}),
    warnings,
    nodes: nodes.map((node) => ({
      nodeId: node.nodeId,
      planId: node.planId,
      status: node.status,
      progressPercent:
        stockGapSum(node.initial, node.target) > 0
          ? Math.min(
              100,
              (stockIssuedSum(node.cumulativeIssued) / stockGapSum(node.initial, node.target)) * 100,
            )
          : 100,
      ...(node.expectedCompletionHour !== undefined
        ? { expectedCompletionHour: node.expectedCompletionHour }
        : {}),
      ...(node.lastReduction !== undefined && node.lastReduction > 0
        ? { reductionThisRound: node.lastReduction }
        : {}),
      ...(node.stopReason ? { stopReason: node.stopReason } : {}),
    })),
  };
}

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
      const mobilization = unitMobilizationView(state, unit.formationNodeId);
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
        ...(mobilization ? { mobilization } : {}),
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
