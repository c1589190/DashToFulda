import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { effectiveDeliveryHour, intelUnitKey, visibleRecipientForSeat } from "./state-helpers.js";
import { IntelligenceError, type IntelligenceReport } from "./types.js";
import type {
  IntelligenceDeliveryRecord, IntelligenceQueryInput, IntelligenceQueryResult,
  PublicIntelReport, PublicIntelUnit,
} from "./query-types.js";
import {
  applyReportToUnit, effectiveReportStatus, publicSource, publicUnit,
  reportVisibleToSeat, type WorkingUnit,
} from "./query-model.js";

export function queryIntelligence(
  state: CampaignState,
  query: IntelligenceQueryInput,
): IntelligenceQueryResult {
  if (seatSide(query.seat) !== query.side) {
    throw new IntelligenceError("UNAUTHORIZED_INTEL_QUERY", "席位与查询阵营不一致");
  }
  if (!Number.isFinite(query.atHour) || query.atHour < 0) {
    throw new IntelligenceError("INVALID_INTEL_INPUT", "情报查询时刻无效");
  }
  const intel = state.intelligence;
  if (!intel) {
    return {
      campaignId: state.campaignId,
      side: query.side,
      seat: query.seat,
      atHour: query.atHour,
      units: [],
      reports: [],
      deliveries: [],
      history: [],
    };
  }
  const visibleByThread = new Map<string, IntelligenceReport[]>();
  for (const report of intel.reports) {
    if (report.side !== query.side) continue;
    if (!reportVisibleToSeat(report, query.seat, query.atHour)) continue;
    const list = visibleByThread.get(report.reportId) ?? [];
    list.push(report);
    visibleByThread.set(report.reportId, list);
  }
  const selected: IntelligenceReport[] = [];
  for (const versions of visibleByThread.values()) {
    versions.sort((a, b) => a.version - b.version);
    selected.push(versions[versions.length - 1]!);
  }
  selected.sort((a, b) => {
    if (a.availableAtHour !== b.availableAtHour) return a.availableAtHour - b.availableAtHour;
    if (a.observedAtHour !== b.observedAtHour) return a.observedAtHour - b.observedAtHour;
    if (a.reportId !== b.reportId) return a.reportId.localeCompare(b.reportId);
    return a.version - b.version;
  });

  const units = new Map<string, WorkingUnit>();
  for (const unit of Object.values(intel.units)) {
    if (unit.side !== query.side) continue;
    if (unit.initialAvailableAtHour > query.atHour) continue;
    const recipient = visibleRecipientForSeat(unit.initialRecipients, query.seat, query.atHour);
    if (!recipient) continue;
    const working: WorkingUnit = {
      id: unit.id,
      side: unit.side,
      snapshot: structuredClone(unit.initial),
      status: "active",
      sourceReportIds: [],
      history: [],
      ...(unit.splitFrom ? { splitFrom: [...unit.splitFrom] } : {}),
    };
    for (const entry of unit.history) {
      if (entry.effectiveAtHour > query.atHour) continue;
      if (entry.change === "report" || entry.change.startsWith("correction")) continue;
      working.history.push({
        atHour: entry.atHour,
        effectiveAtHour: entry.effectiveAtHour,
        ...(entry.reportId ? { reportId: entry.reportId } : {}),
        change: entry.change,
        status: entry.status,
        ...(entry.snapshot.description
          ? { description: entry.snapshot.description }
          : {}),
        ...(entry.snapshot.estimatedPosition
          ? { estimatedPosition: { ...entry.snapshot.estimatedPosition } }
          : {}),
      });
      const merged = /^合并入 ([^：\s]+)/.exec(entry.change);
      if (merged) {
        working.status = "merged";
        working.mergedInto = merged[1];
      }
    }
    units.set(unit.id, working);
  }

  const publicReports: PublicIntelReport[] = [];
  const deliveries: IntelligenceDeliveryRecord[] = [];
  const history: IntelligenceQueryResult["history"] = [];
  for (const report of selected) {
    if (report.intelUnitId) {
      let unit = units.get(report.intelUnitId);
      if (!unit) {
        unit = {
          id: report.intelUnitId,
          side: report.side,
          snapshot: report.unitSnapshot ?? {
            description: report.description ?? `未识别敌情 ${report.intelUnitId}`,
            confidence: report.confidence,
            lastObservedHour: report.observedAtHour,
          },
          status: "active",
          sourceReportIds: [],
          history: [],
        };
        units.set(report.intelUnitId, unit);
      }
      applyReportToUnit(unit, report);
    }
    const recipient = reportVisibleToSeat(report, query.seat, query.atHour)!;
    const deliveredAtHour = effectiveDeliveryHour(recipient);
    if (deliveredAtHour === null) continue;
    const status = effectiveReportStatus(report, report.reportId, selected);
    publicReports.push({
      id: report.id,
      reportId: report.reportId,
      version: report.version,
      side: report.side,
      ...(report.intelUnitId ? { intelUnitId: report.intelUnitId } : {}),
      source: publicSource(report.source),
      observedAtHour: report.observedAtHour,
      availableAtHour: report.availableAtHour,
      ...(report.estimatedPosition
        ? { estimatedPosition: { ...report.estimatedPosition } }
        : {}),
      ...(report.attributes ? { attributes: { ...report.attributes } } : {}),
      ...(report.description ? { description: report.description } : {}),
      ...(report.possibleActivityArea
        ? { possibleActivityArea: structuredClone(report.possibleActivityArea) }
        : {}),
      confidence: report.confidence,
      ...(report.seenAttributes ? { seenAttributes: [...report.seenAttributes] } : {}),
      ...(report.identification ? { identification: report.identification } : {}),
      status,
      ...(report.supersedes ? { supersedes: report.supersedes } : {}),
      ...(report.correctionReason ? { correctionReason: report.correctionReason } : {}),
      ...(report.validUntilHour !== undefined ? { validUntilHour: report.validUntilHour } : {}),
      expired: report.validUntilHour !== undefined && query.atHour > report.validUntilHour,
      deliveredAtHour,
      ...(recipient.deliveredAt ? { deliveredAt: recipient.deliveredAt } : {}),
    });
    deliveries.push({
      reportVersionId: report.id,
      reportId: report.reportId,
      side: report.side,
      seat: query.seat,
      availableAtHour: report.availableAtHour,
      deliveredAtHour,
      ...(recipient.deliveredAt ? { deliveredAt: recipient.deliveredAt } : {}),
    });
    history.push({
      hour: report.availableAtHour,
      reportVersionId: report.id,
      change: report.source.type === "correction" ? "correction" : "report",
    });
  }

  const result: IntelligenceQueryResult = {
    campaignId: state.campaignId,
    side: query.side,
    seat: query.seat,
    atHour: query.atHour,
    units: [...units.values()]
      .map((unit) => publicUnit(unit, query.atHour))
      .sort((a, b) => a.id.localeCompare(b.id)),
    reports: publicReports,
    deliveries,
    history,
  };
  query.logger?.info("intel.query", {
    operation: "intel",
    result: "ok",
    campaignId: state.campaignId,
    gameHour: query.atHour,
    counts: {
      units: result.units.length,
      reports: result.reports.length,
      deliveries: result.deliveries.length,
    },
  });
  return result;
}

export function intelligenceQuery(
  stateOrInput: CampaignState | (IntelligenceQueryInput & { state: CampaignState }),
  maybeQuery?: IntelligenceQueryInput,
): IntelligenceQueryResult {
  if ("campaignId" in stateOrInput) {
    return queryIntelligence(stateOrInput, maybeQuery!);
  }
  const { state, ...query } = stateOrInput;
  return queryIntelligence(state, query);
}

export function unitSnapshotForSeat(
  state: CampaignState,
  side: Side,
  intelUnitId: string,
  seat: SeatId,
  atHour: number,
): PublicIntelUnit | undefined {
  const key = intelUnitKey(side, intelUnitId);
  if (!state.intelligence?.units[key]) return undefined;
  return queryIntelligence(state, { side, seat, atHour }).units.find(
    (unit) => unit.id === intelUnitId,
  );
}
