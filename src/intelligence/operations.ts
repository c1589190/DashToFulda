import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { isSide } from "../model/types.js";
import {
  buildSnapshot,
  ensureIntelligenceState,
  intelUnitKey,
  validateRecipients,
} from "./state-helpers.js";
import { validPoint, validateIntelArea } from "./areas.js";
import {
  IntelligenceError,
  type IntelConfidence,
  type IntelUnitSnapshot,
  type IntelligenceReport,
  type IntelligenceState,
  type IntelligenceUnit,
  type PrivateIntelLink,
  type ReportDraft,
  type ReportSource,
} from "./types.js";

export function realTargetExists(state: CampaignState, targetId: string): boolean {
  if (state.units[targetId]) return true;
  if (state.airbases[targetId]) return true;
  if (state.formations.nodes.some((node) => node.id === targetId)) return true;
  if (state.deployments?.entities.some((entity) => entity.id === targetId)) return true;
  return false;
}

export function getIntelUnit(
  state: CampaignState,
  side: Side,
  intelUnitId: string,
): IntelligenceUnit | undefined {
  return state.intelligence?.units[intelUnitKey(side, intelUnitId)];
}

export function findReportVersion(
  state: CampaignState,
  reportVersionId: string,
): IntelligenceReport | undefined {
  const intel = state.intelligence;
  if (!intel) return undefined;
  return intel.reports.find((report) => report.id === reportVersionId);
}

export function latestReportByThread(
  intel: IntelligenceState,
  side: Side,
  reportId: string,
): IntelligenceReport | undefined {
  const versions = intel.reports
    .filter((report) => report.side === side && report.reportId === reportId)
    .sort((a, b) => a.version - b.version);
  return versions[versions.length - 1];
}

function nextGeneratedReportId(state: CampaignState, side: Side): string {
  const intel = ensureIntelligenceState(state);
  const existing = new Set(intel.reports.map((report) => report.reportId));
  let n = (intel.reportCounter ?? 0) + 1;
  while (existing.has(`rpt-${side}-${n}`)) n += 1;
  intel.reportCounter = n;
  return `rpt-${side}-${n}`;
}

function patchFromDraft(draft: ReportDraft): {
  description?: string;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  estimatedPosition?: ReportDraft["estimatedPosition"];
  possibleActivityArea?: ReportDraft["possibleActivityArea"];
  confidence?: IntelConfidence;
  lastObservedHour: number;
  identification?: IntelUnitSnapshot["identification"];
  knownMobilityKmPerHour?: number;
  attributes?: Record<string, string>;
} {
  if (!Number.isFinite(draft.observedAtHour) || draft.observedAtHour < 0) {
    throw new IntelligenceError("INVALID_REPORT", "情报观察时间无效");
  }
  if (draft.estimatedPosition) {
    if (!validPoint(draft.estimatedPosition)) {
      throw new IntelligenceError("INVALID_REPORT", "情报估计位置无效");
    }
  }
  if (draft.possibleActivityArea) validateIntelArea(draft.possibleActivityArea);
  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(draft.attributes ?? {})) {
    if (typeof value !== "string") {
      throw new IntelligenceError("INVALID_REPORT", "情报属性必须为文本");
    }
    attributes[key] = value.slice(0, 240);
  }
  return {
    ...(draft.description !== undefined ? { description: draft.description.slice(0, 500) } : {}),
    ...(draft.suspectedArm !== undefined ? { suspectedArm: draft.suspectedArm } : {}),
    ...(draft.size !== undefined ? { size: draft.size } : {}),
    ...(draft.designation !== undefined ? { designation: draft.designation } : {}),
    ...(draft.movement !== undefined ? { movement: draft.movement } : {}),
    ...(draft.estimatedPosition ? { estimatedPosition: { ...draft.estimatedPosition } } : {}),
    ...(draft.possibleActivityArea
      ? { possibleActivityArea: structuredClone(draft.possibleActivityArea) }
      : {}),
    ...(draft.confidence !== undefined ? { confidence: draft.confidence } : {}),
    lastObservedHour: draft.observedAtHour,
    ...(draft.identification !== undefined ? { identification: draft.identification } : {}),
    ...(draft.knownMobilityKmPerHour !== undefined
      ? { knownMobilityKmPerHour: draft.knownMobilityKmPerHour }
      : {}),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
  };
}

function statusOfReport(draft: ReportDraft): IntelligenceReport["status"] {
  return draft.status ?? "active";
}

function unitStatusFromReport(status: IntelligenceReport["status"]): IntelligenceUnit["status"] {
  if (status === "destroyed") return "destroyed";
  if (status === "false") return "false-report";
  if (status === "withdrawn") return "historical";
  return "active";
}

function appendHistory(
  unit: IntelligenceUnit,
  report: IntelligenceReport,
  change: string,
): void {
  unit.current = report.unitSnapshot ?? unit.current;
  unit.history.push({
    atHour: report.observedAtHour,
    effectiveAtHour: report.availableAtHour,
    reportId: report.id,
    change,
    snapshot: structuredClone(unit.current),
    status: unitStatusFromReport(report.status),
  });
  unit.status = unitStatusFromReport(report.status);
}

/** 在已克隆的工作状态上追加报告版本；调用方负责原子提交。 */
export function applyReport(
  state: CampaignState,
  draft: ReportDraft,
  source: ReportSource = { type: "natural" },
): IntelligenceReport {
  if (!isSide(draft.side)) {
    throw new IntelligenceError("INVALID_REPORT", "报告阵营无效");
  }
  const intel = ensureIntelligenceState(state);
  if (draft.operationId && intel.operations[draft.operationId]) {
    const existing = findReportVersion(state, intel.operations[draft.operationId]);
    if (existing && (!draft.reportId || existing.reportId === draft.reportId)) {
      return existing;
    }
    throw new IntelligenceError("DUPLICATE_OPERATION", "情报操作编号重复且内容不同");
  }
  const reportId = draft.reportId || nextGeneratedReportId(state, draft.side);
  if (!reportId || typeof reportId !== "string") {
    throw new IntelligenceError("INVALID_REPORT", "报告编号无效");
  }
  const existingThread = intel.reports.filter(
    (report) => report.side === draft.side && report.reportId === reportId,
  );
  if (existingThread.length > 0) {
    throw new IntelligenceError("REPORT_DUPLICATE", "报告编号重复", { reportId });
  }
  const version = 1;
  const reportVersionId = `${reportId}@v${version}`;
  const observedAtHour = draft.observedAtHour;
  const availableAtHour = draft.availableAtHour ?? observedAtHour;
  if (!Number.isFinite(availableAtHour) || availableAtHour < observedAtHour) {
    throw new IntelligenceError("INVALID_REPORT", "报告可获知时间无效");
  }
  if (
    draft.validUntilHour !== undefined &&
    (!Number.isFinite(draft.validUntilHour) || draft.validUntilHour < observedAtHour)
  ) {
    throw new IntelligenceError("INVALID_REPORT", "报告有效期无效");
  }
  const recipients = validateRecipients(draft.side, draft.recipients, observedAtHour, state.formations).map(
    (recipient) => ({
      ...recipient,
      availableAtHour: Math.max(recipient.availableAtHour, availableAtHour),
    }),
  );
  if (recipients.some((recipient) => recipient.availableAtHour < observedAtHour)) {
    throw new IntelligenceError("INVALID_REPORT", "收件获知时间早于观察时间");
  }
  const status = statusOfReport(draft);
  let intelUnitId = draft.intelUnitId;
  let unit: IntelligenceUnit | undefined;
  if (intelUnitId) {
    const key = intelUnitKey(draft.side, intelUnitId);
    unit = intel.units[key];
    if (unit && unit.side !== draft.side) {
      throw new IntelligenceError("INVALID_INTEL_INPUT", "情报单位阵营不一致");
    }
  }
  const patch = patchFromDraft(draft);
  const report: IntelligenceReport = {
    id: reportVersionId,
    reportId,
    version,
    side: draft.side,
    ...(intelUnitId ? { intelUnitId } : {}),
    source: { ...source },
    observedAtHour,
    availableAtHour,
    ...(draft.estimatedPosition
      ? { estimatedPosition: { ...draft.estimatedPosition } }
      : {}),
    ...(draft.attributes ? { attributes: { ...draft.attributes } } : {}),
    ...(draft.description !== undefined ? { description: draft.description } : {}),
    ...(draft.possibleActivityArea
      ? { possibleActivityArea: structuredClone(draft.possibleActivityArea) }
      : {}),
    confidence: draft.confidence ?? unit?.current.confidence ?? "medium",
    ...(draft.seenAttributes ? { seenAttributes: [...draft.seenAttributes] } : {}),
    ...(draft.identification ? { identification: draft.identification } : {}),
    status,
    recipients,
    ...(draft.validUntilHour !== undefined ? { validUntilHour: draft.validUntilHour } : {}),
    ...(draft.privateNote ? { privateNote: draft.privateNote } : {}),
  };
  if (intelUnitId) {
    const key = intelUnitKey(draft.side, intelUnitId);
    if (!unit) {
      const snapshot = buildSnapshot(undefined, patch, intelUnitId);
      unit = {
        id: intelUnitId,
        side: draft.side,
        initial: structuredClone(snapshot),
        current: structuredClone(snapshot),
        status: unitStatusFromReport(status),
        initialRecipients: structuredClone(recipients),
        initialAvailableAtHour: availableAtHour,
        createdByReportId: reportVersionId,
        history: [],
      };
      intel.units[key] = unit;
    }
    const snapshot = buildSnapshot(unit.current, patch, intelUnitId);
    report.unitSnapshot = snapshot;
    appendHistory(unit, report, "report");
  }
  intel.reports.push(report);
  if (draft.operationId) intel.operations[draft.operationId] = reportVersionId;

  if (draft.targetUnitIds !== undefined || draft.linkKind !== undefined) {
    if (!intelUnitId) {
      throw new IntelligenceError("INVALID_INTEL_LINK", "报告缺少情报单位，无法建立私有对应");
    }
    const targetUnitIds = [...new Set(draft.targetUnitIds ?? [])];
    for (const targetId of targetUnitIds) {
      if (!realTargetExists(state, targetId)) {
        throw new IntelligenceError("INVALID_INTEL_LINK", `私有对应目标不存在：${targetId}`);
      }
    }
    const kind: PrivateIntelLink["kind"] =
      draft.linkKind ??
      (status === "false" ? "false-report" : status === "destroyed" ? "true" : "true");
    intel.links.push({
      id: `link:${reportVersionId}`,
      intelUnitId,
      side: draft.side,
      targetUnitIds,
      kind,
      reportIds: [reportVersionId],
      ...(draft.privateNote ? { note: draft.privateNote } : {}),
    });
  }
  return report;
}

export function addReport(
  state: CampaignState,
  draft: ReportDraft,
  options: { logger?: Logger; source?: ReportSource } = {},
): { state: CampaignState; report: IntelligenceReport } {
  const working = structuredClone(state);
  const report = applyReport(working, draft, options.source ?? draft.source);
  options.logger?.info("intel.report_added", {
    operation: "intel",
    result: "ok",
    campaignId: working.campaignId,
    gameHour: report.observedAtHour,
    counts: {
      reports: 1,
      links: working.intelligence?.links.length ?? 0,
    },
  });
  return { state: working, report };
}
