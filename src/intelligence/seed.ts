import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { ensureIntelligenceState, intelUnitKey, defaultSideRecipients, validateRecipients, buildSnapshot } from "./state-helpers.js";
import { validPoint, validateIntelArea } from "./areas.js";
import { IntelligenceError, type IntelligenceReport, type IntelligenceState, type IntelligenceUnit, type IntelUnitSnapshot, type ReportDraft, type ReportRecipient } from "./types.js";
import { applyReport } from "./operations.js";

export interface IntelSeed {
  units?: Array<{
    id: string;
    side: Side;
    snapshot: IntelUnitSnapshot;
    recipients?: ReportRecipient[];
    status?: IntelligenceUnit["status"];
  }>;
  reports?: Array<ReportDraft & { reportId: string }>;
}

export function createIntelUnit(
  state: CampaignState,
  input: {
    id: string;
    side: Side;
    snapshot: IntelUnitSnapshot;
    recipients?: ReportRecipient[];
    availableAtHour?: number;
    status?: IntelligenceUnit["status"];
  },
): CampaignState {
  if (!input.id || typeof input.id !== "string") {
    throw new IntelligenceError("INVALID_INTEL_INPUT", "情报单位编号无效");
  }
  const working = structuredClone(state);
  const intel = ensureIntelligenceState(working);
  const key = intelUnitKey(input.side, input.id);
  if (intel.units[key]) {
    throw new IntelligenceError("DUPLICATE_INTEL_UNIT", `情报单位编号重复：${input.id}`);
  }
  if (!validPoint(input.snapshot.estimatedPosition ?? { lon: 0, lat: 0 })) {
    throw new IntelligenceError("INVALID_INTEL_INPUT", "情报单位位置无效");
  }
  validateIntelArea(input.snapshot.possibleActivityArea);
  const availableAtHour = input.availableAtHour ?? input.snapshot.lastObservedHour;
  const snapshot = buildSnapshot(undefined, { ...input.snapshot }, input.id);
  const unit: IntelligenceUnit = {
    id: input.id,
    side: input.side,
    initial: structuredClone(snapshot),
    current: structuredClone(snapshot),
    status: input.status ?? "active",
    initialRecipients: validateRecipients(
      input.side,
      input.recipients && input.recipients.length > 0
        ? input.recipients
        : defaultSideRecipients(input.side, availableAtHour, state.formations),
      snapshot.lastObservedHour,
    ),
    initialAvailableAtHour: availableAtHour,
    history: [],
  };
  intel.units[key] = unit;
  return working;
}

export function seedIntelligence(state: CampaignState, seed: IntelSeed): CampaignState {
  let working = structuredClone(state);
  ensureIntelligenceState(working);
  for (const unit of seed.units ?? []) {
    working = createIntelUnit(working, unit);
  }
  for (const draft of seed.reports ?? []) {
    applyReport(
      working,
      { ...draft, source: draft.source ?? { type: "initial" } },
      { type: "initial" },
    );
  }
  return working;
}
