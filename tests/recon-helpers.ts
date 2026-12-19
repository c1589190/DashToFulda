import { resolve } from "node:path";
import { loadScenario } from "./fixture-scenario.js";
import {
  confirmReconCandidate,
  freezeReconOrders,
  prepareReconCandidate,
  type ReconAreaRequest,
  type ReconConfirmation,
  type ReconConstraintsInput,
  type ReconForceInput,
  type ReconMethod,
  type ReconRefereeInput,
  type ReconRequestCandidate,
  type ReconRequestInput,
  type ReconRules,
  type ReconSupportApproval,
} from "../src/reconnaissance/index.js";
import { activeSeats, type SeatId } from "../src/model/types.js";

export const RULES: ReconRules = {
  deadlineMinutes: 60,
  decisionEffectiveMinutes: 60,
  allowedMethods: [
    "point-observation",
    "ground-recon",
    "air-recon",
    "electronic-recon",
    "battle-damage",
    "encounter",
  ],
  places: [
    {
      name: "富尔达桥头",
      aliases: ["桥头"],
      area: { kind: "circle", center: { lon: 9.7, lat: 50.55 }, radiusKm: 2 },
    },
  ],
  bounds: { minLon: 5, maxLon: 15, minLat: 47, maxLat: 55 },
  defaultSpeedKmPerHour: 40,
  returnRequiredByDefault: true,
  coverageSampleResolution: 14,
};

export function baseState() {
  return structuredClone(loadScenario(resolve(process.cwd(), "assets")).openingState);
}

export function dm(seat: SeatId) {
  return { id: `dm-${seat}`, role: "dm" as const, seat };
}

export function ga(seat: SeatId) {
  return { id: `ga-${seat}`, role: "ga" as const, seat };
}

export function confirmedCandidate(
  state: ReturnType<typeof baseState>,
  seat: SeatId,
  input: Omit<ReconRequestInput, "version" | "preparedBy" | "seat" | "campaignId" | "turn">,
  rules = RULES,
) {
  const prepared = prepareReconCandidate(
    state,
    {
      ...(input.id ? { id: input.id } : {}),
      campaignId: state.campaignId,
      turn: state.hour,
      seat,
      ...input,
    },
    dm(seat),
    rules,
  );
  const confirmed = confirmReconCandidate(prepared, {
    candidateId: prepared.id,
    confirmedBy: dm(seat),
    decision: "confirm",
  });
  return confirmed;
}

export function freezeFor(
  state: ReturnType<typeof baseState>,
  active: Array<{
    seat: SeatId;
    id: string;
    kind?: "recon" | "none";
    purpose?: string;
    locationText?: string;
    area?: ReconAreaRequest;
    method?: ReconMethod;
    force?: ReconForceInput;
    priority?: number;
    constraints?: ReconConstraintsInput;
    feedbackScope?: SeatId[];
  }>,
  options: {
    deadlineHour?: number;
    rules?: ReconRules;
    approvals?: import("../src/reconnaissance/types.js").ReconSupportApproval[];
    availableSorties?: { red?: number; blue?: number };
  } = {},
) {
  const candidates: ReconRequestCandidate[] = [];
  const confirmations: import("../src/reconnaissance/types.js").ReconConfirmation[] = [];
  for (const seat of activeSeats(state.formations)) {
    const seatItems = active.filter((item) => item.seat === seat);
    const items = seatItems.length > 0 ? seatItems : [{ seat, id: `none-${seat}`, kind: "none" as const }];
    for (const item of items) {
      const { seat: _seat, ...rest } = item;
      const confirmed = confirmedCandidate(
        state,
        seat,
        {
          purpose: rest.purpose,
          kind: rest.kind ?? "recon",
          ...(rest.locationText ? { locationText: rest.locationText } : {}),
          ...(rest.area ? { area: rest.area } : {}),
          ...(rest.method ? { method: rest.method } : {}),
          ...(rest.force ? { force: rest.force } : {}),
          ...(rest.priority !== undefined ? { priority: rest.priority } : {}),
          ...(rest.constraints ? { constraints: rest.constraints } : {}),
          ...(rest.feedbackScope ? { feedbackScope: rest.feedbackScope } : {}),
          id: rest.id,
        } as never,
        options.rules ?? RULES,
      );
      candidates.push(confirmed.candidate);
      confirmations.push(confirmed.confirmation);
    }
  }
  return freezeReconOrders(
    {
      campaignId: state.campaignId,
      turn: state.hour,
      candidates,
      confirmations,
      state,
      deadlineHour: options.deadlineHour ?? 1,
      rules: options.rules ?? RULES,
      ...(options.approvals ? { supportApprovals: options.approvals } : {}),
      ...(options.availableSorties ? { availableSorties: options.availableSorties } : {}),
    },
  );
}

export function referee(tasks: ReconRefereeInput["tasks"], overrides: Partial<ReconRefereeInput> = {}): ReconRefereeInput {
  return {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    deadlineHour: 1,
    rules: RULES,
    tasks,
    ...overrides,
  };
}
