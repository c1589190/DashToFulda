import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { seatSide } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { ensureIntelligenceState, intelUnitKey, validateRecipients, buildSnapshot, defaultSideRecipients } from "./state-helpers.js";
import { IntelligenceError, type IntelIdLink, type IntelligenceReport, type IntelligenceUnit, type IntelUnitSnapshot, type PrivateIntelLink, type ReportRecipient } from "./types.js";
import { realTargetExists } from "./operations.js";

export interface IntelLinkInput {
  operationId?: string;
  side: Side;
  intelUnitId: string;
  targetUnitIds: string[];
  kind: PrivateIntelLink["kind"];
  reportIds?: string[];
  note?: string;
}

export function setIntelUnitLinks(
  state: CampaignState,
  input: IntelLinkInput,
): CampaignState {
  const working = structuredClone(state);
  const intel = ensureIntelligenceState(working);
  const unit = intel.units[intelUnitKey(input.side, input.intelUnitId)];
  if (!unit) throw new IntelligenceError("UNKNOWN_INTEL_UNIT", "情报单位不存在");
  if (input.operationId && intel.operations[input.operationId]) return working;
  const targets = [...new Set(input.targetUnitIds)];
  for (const targetId of targets) {
    if (!realTargetExists(working, targetId)) {
      throw new IntelligenceError("INVALID_INTEL_LINK", `私有对应目标不存在：${targetId}`);
    }
  }
  const linkId =
    input.operationId ?? `manual:${input.side}:${input.intelUnitId}:${digestOf(input).slice(0, 12)}`;
  if (intel.links.some((link) => link.id === linkId)) return working;
  intel.links.push({
    id: linkId,
    intelUnitId: input.intelUnitId,
    side: input.side,
    targetUnitIds: targets,
    kind: input.kind,
    reportIds: [...(input.reportIds ?? [])],
    ...(input.note ? { note: input.note } : {}),
  });
  if (input.operationId) intel.operations[input.operationId] = linkId;
  return working;
}

export interface MergeIntelInput {
  operationId?: string;
  side: Side;
  targetIntelUnitId: string;
  sourceIntelUnitIds: string[];
  atHour: number;
  note?: string;
}

export function mergeIntelUnits(state: CampaignState, input: MergeIntelInput): CampaignState {
  const working = structuredClone(state);
  const intel = ensureIntelligenceState(working);
  const opId =
    input.operationId ??
    `merge:${input.side}:${input.targetIntelUnitId}:${input.sourceIntelUnitIds.join(",")}:${input.atHour}`;
  if (intel.operations[opId]) return working;
  const target = intel.units[intelUnitKey(input.side, input.targetIntelUnitId)];
  if (!target) throw new IntelligenceError("UNKNOWN_INTEL_UNIT", "合并目标情报单位不存在");
  const sources = [...new Set(input.sourceIntelUnitIds)].filter(
    (id) => id !== input.targetIntelUnitId,
  );
  if (sources.length === 0) {
    throw new IntelligenceError("INVALID_INTEL_INPUT", "合并至少需要一个不同来源情报单位");
  }
  for (const sourceId of sources) {
    const source = intel.units[intelUnitKey(input.side, sourceId)];
    if (!source) throw new IntelligenceError("UNKNOWN_INTEL_UNIT", "合并来源情报单位不存在");
    if (source.side !== input.side) {
      throw new IntelligenceError("INVALID_INTEL_INPUT", "不能跨阵营合并情报单位");
    }
    source.status = "merged";
    source.mergedInto = input.targetIntelUnitId;
    source.history.push({
      atHour: input.atHour,
      effectiveAtHour: input.atHour,
      change: `合并入 ${input.targetIntelUnitId}${input.note ? `：${input.note}` : ""}`,
      snapshot: structuredClone(source.current),
      status: "merged",
    });
    intel.idLinks.push({
      fromIntelUnitId: sourceId,
      toIntelUnitId: input.targetIntelUnitId,
      relation: "merged",
      atHour: input.atHour,
    });
  }
  target.history.push({
    atHour: input.atHour,
    effectiveAtHour: input.atHour,
    change: `合并 ${sources.join(",")}${input.note ? `：${input.note}` : ""}`,
    snapshot: structuredClone(target.current),
    status: target.status,
  });
  intel.operations[opId] = opId;
  return working;
}

export interface SplitIntelInput {
  operationId?: string;
  side: Side;
  sourceIntelUnitId: string;
  newIntelUnitId: string;
  atHour: number;
  snapshot?: Partial<IntelUnitSnapshot>;
  recipients?: ReportRecipient[];
  note?: string;
}

export function splitIntelUnit(state: CampaignState, input: SplitIntelInput): CampaignState {
  const working = structuredClone(state);
  const intel = ensureIntelligenceState(working);
  const opId =
    input.operationId ??
    `split:${input.side}:${input.sourceIntelUnitId}:${input.newIntelUnitId}:${input.atHour}`;
  if (intel.operations[opId]) return working;
  const source = intel.units[intelUnitKey(input.side, input.sourceIntelUnitId)];
  if (!source) throw new IntelligenceError("UNKNOWN_INTEL_UNIT", "拆分来源情报单位不存在");
  const newKey = intelUnitKey(input.side, input.newIntelUnitId);
  if (!input.newIntelUnitId || intel.units[newKey]) {
    throw new IntelligenceError("DUPLICATE_INTEL_UNIT", "拆分新情报单位编号已存在");
  }
  const snapshot = buildSnapshot(source.current, {
    ...input.snapshot,
    lastObservedHour: input.snapshot?.lastObservedHour ?? input.atHour,
  }, input.newIntelUnitId);
  const inheritedRecipients = source.initialRecipients.map((recipient) => ({
    ...recipient,
    availableAtHour: Math.max(recipient.availableAtHour, input.atHour),
    deliveredAtHour: undefined,
    deliveredAt: undefined,
    deliveryRecordedAtHour: undefined,
  }));
  const recipients = validateRecipients(
    input.side,
    input.recipients && input.recipients.length > 0
      ? input.recipients
      : inheritedRecipients,
    input.atHour,
  );
  const split: IntelligenceUnit = {
    id: input.newIntelUnitId,
    side: input.side,
    initial: structuredClone(snapshot),
    current: structuredClone(snapshot),
    status: "active",
    initialRecipients: recipients,
    initialAvailableAtHour: input.atHour,
    splitFrom: [input.sourceIntelUnitId],
    history: [
      {
        atHour: input.atHour,
        effectiveAtHour: input.atHour,
        change: `由 ${input.sourceIntelUnitId} 拆分${input.note ? `：${input.note}` : ""}`,
        snapshot: structuredClone(snapshot),
        status: "active",
      },
    ],
  };
  intel.units[newKey] = split;
  source.history.push({
    atHour: input.atHour,
    effectiveAtHour: input.atHour,
    change: `拆分出 ${input.newIntelUnitId}${input.note ? `：${input.note}` : ""}`,
    snapshot: structuredClone(source.current),
    status: source.status,
  });
  intel.idLinks.push({
    fromIntelUnitId: input.sourceIntelUnitId,
    toIntelUnitId: input.newIntelUnitId,
    relation: "split",
    atHour: input.atHour,
  });
  intel.operations[opId] = opId;
  return working;
}

export function listPrivateIntelLinks(state: CampaignState): PrivateIntelLink[] {
  return structuredClone(state.intelligence?.links ?? []);
}

export function listIntelIdLinks(state: CampaignState): IntelIdLink[] {
  return structuredClone(state.intelligence?.idLinks ?? []);
}

export function allIntelReports(state: CampaignState): IntelligenceReport[] {
  return structuredClone(state.intelligence?.reports ?? []);
}

export function querySideSeats(side: Side, tree?: CampaignState['formations']): ReportRecipient[] {
  return defaultSideRecipients(side, 0, tree).map((recipient) => ({
    ...recipient,
    seat: recipient.seat,
  }));
}

export function validateSeatForSide(seat: string, side: Side): void {
  if (seatSide(seat as never) !== side) {
    throw new IntelligenceError("UNAUTHORIZED_INTEL_QUERY", "席位与情报阵营不一致");
  }
}
