import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import {
  buildSnapshot,
  ensureIntelligenceState,
  intelUnitKey,
  validateRecipients,
} from "./state-helpers.js";
import { validateIntelArea } from "./areas.js";
import {
  applyReport,
  findReportVersion,
  latestReportByThread,
  realTargetExists,
} from "./operations.js";
import {
  IntelligenceError,
  type IntelArea,
  type IntelConfidence,
  type IntelIdentification,
  type IntelligenceReport,
  type ReportRecipient,
} from "./types.js";

export type CorrectionKind = "update" | "confirm-destroyed" | "false-report" | "withdraw";

export interface CorrectionInput {
  operationId?: string;
  reportId: string;
  side: Side;
  correctedAtHour: number;
  observedAtHour?: number;
  availableAtHour?: number;
  correctionKind: CorrectionKind;
  reason?: string;
  description?: string;
  estimatedPosition?: IntelReportPosition;
  possibleActivityArea?: IntelArea;
  attributes?: Record<string, string>;
  suspectedArm?: string;
  size?: string;
  designation?: string;
  movement?: string;
  confidence?: IntelConfidence;
  identification?: IntelIdentification;
  validUntilHour?: number;
  recipients?: ReportRecipient[];
  targetUnitIds?: string[];
  privateNote?: string;
}

type IntelReportPosition = NonNullable<IntelligenceReport["estimatedPosition"]>;

function correctionStatus(kind: CorrectionKind): IntelligenceReport["status"] {
  if (kind === "confirm-destroyed") return "destroyed";
  if (kind === "false-report") return "false";
  if (kind === "withdraw") return "withdrawn";
  return "active";
}

function unitStatus(status: IntelligenceReport["status"]) {
  if (status === "destroyed") return "destroyed" as const;
  if (status === "false") return "false-report" as const;
  if (status === "withdrawn") return "historical" as const;
  return "active" as const;
}

export function applyCorrection(
  state: CampaignState,
  input: CorrectionInput,
): IntelligenceReport {
  const intel = ensureIntelligenceState(state);
  const baseOp = input.operationId ?? `correct:${input.side}:${digestOf({
    reportId: input.reportId,
    correctedAtHour: input.correctedAtHour,
    correctionKind: input.correctionKind,
    reason: input.reason,
    description: input.description,
    estimatedPosition: input.estimatedPosition,
    attributes: input.attributes,
    movement: input.movement,
  })}`;
  if (intel.operations[baseOp]) {
    const existing = findReportVersion(state, intel.operations[baseOp]);
    if (!existing) {
      throw new IntelligenceError("UNKNOWN_REPORT", "更正操作引用的报告不存在");
    }
    return existing;
  }
  if (!["update", "confirm-destroyed", "false-report", "withdraw"].includes(input.correctionKind)) {
    throw new IntelligenceError("INVALID_CORRECTION", "更正类型无效");
  }
  if (!Number.isFinite(input.correctedAtHour) || input.correctedAtHour < 0) {
    throw new IntelligenceError("INVALID_CORRECTION", "更正时间无效");
  }
  const original = latestReportByThread(intel, input.side, input.reportId);
  if (!original) {
    throw new IntelligenceError("UNKNOWN_REPORT", "待更正报告不存在", {
      reportId: input.reportId,
    });
  }
  const observedAtHour = input.observedAtHour ?? input.correctedAtHour;
  const availableAtHour = input.availableAtHour ?? input.correctedAtHour;
  if (
    !Number.isFinite(observedAtHour) ||
    observedAtHour < 0 ||
    !Number.isFinite(availableAtHour) ||
    availableAtHour < observedAtHour ||
    availableAtHour < input.correctedAtHour
  ) {
    throw new IntelligenceError("INVALID_CORRECTION", "更正报告的观察或获知时间无效");
  }
  for (const targetId of input.targetUnitIds ?? []) {
    if (!realTargetExists(state, targetId)) {
      throw new IntelligenceError("INVALID_INTEL_LINK", `私有对应目标不存在：${targetId}`);
    }
  }
  const recipients = input.recipients
    ? validateRecipients(input.side, input.recipients, observedAtHour)
    : original.recipients.map((recipient) => ({
        ...recipient,
        availableAtHour: Math.max(recipient.availableAtHour, availableAtHour),
        deliveredAtHour: undefined,
        deliveredAt: undefined,
        deliveryRecordedAtHour: undefined,
      }));
  const status = correctionStatus(input.correctionKind);
  const nextVersion = original.version + 1;
  const versionId = `${original.reportId}@v${nextVersion}`;
  if (intel.reports.some((report) => report.id === versionId)) {
    throw new IntelligenceError("REPORT_DUPLICATE", "更正版本已存在");
  }
  const unit = original.intelUnitId
    ? intel.units[intelUnitKey(input.side, original.intelUnitId)]
    : undefined;
  if (original.intelUnitId && !unit) {
    throw new IntelligenceError("UNKNOWN_INTEL_UNIT", "原报告关联情报单位不存在");
  }
  const patch = {
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.suspectedArm !== undefined ? { suspectedArm: input.suspectedArm } : {}),
    ...(input.size !== undefined ? { size: input.size } : {}),
    ...(input.designation !== undefined ? { designation: input.designation } : {}),
    ...(input.movement !== undefined ? { movement: input.movement } : {}),
    ...(input.estimatedPosition
      ? { estimatedPosition: { ...input.estimatedPosition } }
      : {}),
    ...(input.possibleActivityArea ? { possibleActivityArea: input.possibleActivityArea } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    ...(input.identification !== undefined ? { identification: input.identification } : {}),
    ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
    lastObservedHour: observedAtHour,
  };
  if (input.possibleActivityArea) validateIntelArea(input.possibleActivityArea);
  const snapshot = unit
    ? buildSnapshot(unit.current, patch, unit.id)
    : undefined;
  const correction: IntelligenceReport = {
    id: versionId,
    reportId: original.reportId,
    version: nextVersion,
    side: input.side,
    ...(original.intelUnitId ? { intelUnitId: original.intelUnitId } : {}),
    source: {
      type: "correction",
      ...(original.source.taskId ? { taskId: original.source.taskId } : {}),
      ...(original.source.requestId ? { requestId: original.source.requestId } : {}),
    },
    observedAtHour,
    availableAtHour,
    ...(input.estimatedPosition
      ? { estimatedPosition: { ...input.estimatedPosition } }
      : original.estimatedPosition
        ? { estimatedPosition: { ...original.estimatedPosition } }
        : {}),
    ...(input.attributes ?? original.attributes
      ? { attributes: { ...(input.attributes ?? original.attributes) } }
      : {}),
    ...(input.description ?? original.description
      ? { description: input.description ?? original.description }
      : {}),
    ...(
      input.possibleActivityArea
        ? { possibleActivityArea: structuredClone(input.possibleActivityArea) }
        : original.possibleActivityArea
          ? { possibleActivityArea: structuredClone(original.possibleActivityArea) }
          : {}
    ),
    confidence: input.confidence ?? original.confidence,
    ...(original.seenAttributes ? { seenAttributes: [...original.seenAttributes] } : {}),
    ...(input.identification ?? original.identification
      ? { identification: input.identification ?? original.identification }
      : {}),
    status,
    supersedes: original.id,
    ...(input.reason ? { correctionReason: input.reason } : {}),
    recipients,
    ...(input.validUntilHour !== undefined
      ? { validUntilHour: input.validUntilHour }
      : original.validUntilHour !== undefined
        ? { validUntilHour: original.validUntilHour }
        : {}),
    ...(snapshot ? { unitSnapshot: snapshot } : {}),
    ...(input.privateNote ? { privateNote: input.privateNote } : {}),
  };
  if (original.status !== "corrected") {
    original.statusBeforeCorrection = original.status === "active" || original.status === "false" || original.status === "withdrawn" || original.status === "destroyed"
      ? original.status
      : "active";
  }
  original.status = "corrected";
  original.supersededBy = versionId;
  if (unit && snapshot) {
    unit.current = snapshot;
    unit.status = unitStatus(status);
    unit.history.push({
      atHour: observedAtHour,
      effectiveAtHour: availableAtHour,
      reportId: versionId,
      change: `correction:${input.correctionKind}`,
      snapshot: structuredClone(snapshot),
      status: unitStatus(status),
    });
  }
  if (input.targetUnitIds !== undefined) {
    intel.links.push({
      id: `link:${versionId}`,
      intelUnitId: original.intelUnitId ?? original.reportId,
      side: input.side,
      targetUnitIds: [...new Set(input.targetUnitIds)],
      kind: input.correctionKind === "false-report" ? "false-report" : "true",
      reportIds: [versionId],
      ...(input.reason ? { note: input.reason } : {}),
    });
  }
  intel.reports.push(correction);
  intel.operations[baseOp] = versionId;
  return correction;
}

export function correctReport(
  state: CampaignState,
  input: CorrectionInput,
  logger?: Logger,
): { state: CampaignState; report: IntelligenceReport } {
  const working = structuredClone(state);
  const report = applyCorrection(working, input);
  logger?.info("intel.correction_applied", {
    operation: "intel",
    result: "ok",
    campaignId: working.campaignId,
    gameHour: report.observedAtHour,
    counts: {
      version: report.version,
      applied: 1,
    },
  });
  return { state: working, report };
}

export { applyReport };
