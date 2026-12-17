import type { Logger } from "../logging/logger.js";
import type { AirPhaseOutcome, GroundPhaseOutcome, StrikePhaseOutcome, TimeWindow, TrialEvent } from "./types.js";

export function recordAirEvent(
  events: TrialEvent[],
  outcome: AirPhaseOutcome,
  window: TimeWindow,
): void {
  events.push({
    type: "air",
    phase: "3A",
    startHour: window.startHour,
    endHour: window.endHour,
    summary: {
      superiorityFulda: outcome.superiority.fulda,
      superiorityNorthag: outcome.superiority.northag,
      redBalance: outcome.balance.red,
      blueBalance: outcome.balance.blue,
    },
  });
}

export function recordGroundEvents(
  events: TrialEvent[],
  outcome: GroundPhaseOutcome,
): void {
  for (const movement of outcome.movements) {
    events.push({
      type: "movement",
      phase: "3B",
      startHour: movement.startHour,
      endHour: movement.endHour,
      summary: { unitId: movement.unitId, toLon: movement.to.lon, toLat: movement.to.lat },
    });
  }
  for (const engagement of outcome.engagements) {
    events.push({
      type: "engagement",
      phase: "3B",
      startHour: engagement.startHour,
      endHour: engagement.endHour,
      summary: {
        engagementId: engagement.id,
        theater: engagement.theater,
        shareCount: engagement.shareIds.length,
      },
    });
    if (engagement.intelligence) {
      events.push({
        type: "intelligence",
        phase: "3B",
        startHour: engagement.startHour,
        endHour: engagement.endHour,
        summary: {
          engagementId: engagement.id,
          advantage: engagement.intelligence.advantage.side ?? "none",
          rating: engagement.intelligence.advantage.rating,
          effects: engagement.intelligence.effects.length,
        },
      });
    }
  }
}

export function recordStrikeEvents(
  events: TrialEvent[],
  outcome: StrikePhaseOutcome,
  window: TimeWindow,
): void {
  for (const damage of outcome.facilityDamages) {
    events.push({
      type: "facility",
      phase: "3C",
      startHour: window.startHour,
      endHour: window.endHour,
      summary: {
        airbaseId: damage.airbaseId,
        status: damage.status,
        repairHours: damage.repairHours,
      },
    });
  }
}

export function logCombatIntel(
  logger: Logger | undefined,
  logBase: { campaignId: string; gameHour: number; trialId: string },
  outcome: GroundPhaseOutcome,
): void {
  const assessed = outcome.engagements.filter((item) => item.intelligence);
  if (assessed.length === 0) return;
  logger?.info("combat.intel_assessed", {
    ...logBase,
    operation: "combat",
    result: "ok",
    phase: "3B",
    counts: {
      engagements: assessed.length,
      advantaged: assessed.filter((item) => item.intelligence?.advantage.side).length,
      effects: assessed.reduce(
        (sum, item) => sum + (item.intelligence?.effects.length ?? 0),
        0,
      ),
    },
  });
}
