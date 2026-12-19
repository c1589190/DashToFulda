import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { seatSide } from "../model/types.js";
import type { FrozenOrders, FrozenSeatDecision, OrderAction, ReportCitation } from "../orders/index.js";
import { defaultSideRecipients, effectiveDeliveryHour, recipientVisibleAt } from "../intelligence/state-helpers.js";
import type { IntelligenceReport, ReportRecipient } from "../intelligence/types.js";
import { toGameSeconds } from "./r1-time.js";
import { TrialError } from "./errors.js";
import type {
  R1DecisionRecord,
  R1OrderReceipt,
} from "./r1-types.js";
import type { TimeWindow } from "./types.js";

export interface R1DecisionContext {
  openingHour: number;
  window: TimeWindow;
  reconDeadlineHour?: number;
  reconDecisionEffectiveHour?: number;
  requireDecisionMetadata?: boolean;
}

function recipientForSeat(report: IntelligenceReport, seat: SeatId): ReportRecipient | undefined {
  return report.recipients.find((item) => item.seat === seat);
}

function findCitationReport(
  state: CampaignState,
  side: Side,
  seat: SeatId,
  citation: ReportCitation,
  decisionHour: number,
): { report: IntelligenceReport; resolvedReportVersionId: string } {
  const reports = (state.intelligence?.reports ?? []).filter((report) => report.side === side);
  const exactId = citation.reportVersionId ?? (citation.reportId.includes("@v") ? citation.reportId : undefined);
  let found: IntelligenceReport | undefined;
  if (exactId) {
    found = reports.find((report) => report.id === exactId);
  } else {
    const candidates = reports.filter(
      (report) => report.reportId === citation.reportId || report.id === citation.reportId,
    );
    if (citation.version !== undefined) {
      found = candidates.find((report) => report.version === citation.version);
    } else {
      const visible = candidates.filter((report) => reportVisibleToSeatAt(report, seat, decisionHour));
      found = visible.sort((a, b) => b.version - a.version)[0] ??
        candidates.sort((a, b) => b.version - a.version)[0];
    }
  }
  if (!found) {
    throw new TrialError("UNKNOWN_REPORT", "summary", `决策引用了未知报告：${citation.reportId}`, {
      details: { seat, reportId: citation.reportId, decisionHour },
    });
  }
  if (found.status === "false" || found.status === "withdrawn") {
    throw new TrialError("INTEL_REPORT_FALSE", "summary", "决策引用了误报或撤回报告", {
      details: { seat, reportId: found.id, decisionHour },
    });
  }
  if (found.observedAtHour > decisionHour) {
    throw new TrialError("INTEL_REPORT_UNAVAILABLE", "summary", "决策引用了尚未观察的报告", {
      details: { seat, reportId: found.id, decisionHour, observedAtHour: found.observedAtHour },
    });
  }
  if (!reportVisibleToSeatAt(found, seat, decisionHour)) {
    throw new TrialError("INTEL_REPORT_UNAVAILABLE", "summary", "决策引用了尚未送达该席的报告", {
      details: { seat, reportId: found.id, decisionHour, seatAvailableAtHour: recipientForSeat(found, seat)?.availableAtHour },
    });
  }
  const newerVisible = reports.some(
    (report) =>
      report.reportId === found.reportId &&
      report.version > found.version &&
      reportVisibleToSeatAt(report, seat, decisionHour),
  );
  if (newerVisible) {
    throw new TrialError("INTEL_REPORT_SUPERSEDED", "summary", "决策引用的报告在该时点已被更正版本取代", {
      details: { seat, reportId: found.id, decisionHour },
    });
  }
  if (found.validUntilHour !== undefined && decisionHour > found.validUntilHour) {
    throw new TrialError("INTEL_REPORT_EXPIRED", "summary", "决策引用了已过期报告", {
      details: { seat, reportId: found.id, decisionHour },
    });
  }
  return { report: found, resolvedReportVersionId: found.id };
}

function reportVisibleToSeatAt(report: IntelligenceReport, seat: SeatId, atHour: number): boolean {
  if (report.observedAtHour > atHour || report.availableAtHour > atHour) return false;
  const recipient = recipientForSeat(report, seat);
  if (!recipient) return false;
  if (recipient.availableAtHour > atHour) return false;
  const delivered = effectiveDeliveryHour(recipient);
  if (delivered === null || delivered > atHour) return false;
  return recipientVisibleAt(recipient, atHour);
}

function validateDecisionTiming(
  decision: FrozenSeatDecision,
  context: R1DecisionContext,
): { decisionHour: number; confirmationHour: number; earliestEffectiveHour: number } {
  const fallback =
    context.reconDecisionEffectiveHour ??
    context.reconDeadlineHour ??
    context.openingHour;
  const decisionHour = decision.decisionHour ?? fallback;
  const confirmationHour = decision.confirmationHour ?? decisionHour;
  const earliestEffectiveHour = decision.earliestEffectiveHour ?? confirmationHour;
  for (const [label, value] of [
    ["decisionHour", decisionHour],
    ["confirmationHour", confirmationHour],
    ["earliestEffectiveHour", earliestEffectiveHour],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TrialError("INVALID_TIME_WINDOW", "summary", `决策 ${label} 无效`);
    }
  }
  const openingSecond = toGameSeconds(context.openingHour);
  const closingSecond = toGameSeconds(context.window.endHour);
  const decisionSecond = toGameSeconds(decisionHour);
  const confirmationSecond = toGameSeconds(confirmationHour);
  const earliestSecond = toGameSeconds(earliestEffectiveHour);
  if (decisionSecond < openingSecond) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", "summary", "决策早于本轮期初");
  }
  if (confirmationSecond < decisionSecond) {
    throw new TrialError("INVALID_TIME_WINDOW", "summary", "确认时刻不得早于决策时刻");
  }
  if (earliestSecond < confirmationSecond) {
    throw new TrialError("INVALID_TIME_WINDOW", "summary", "最早生效时刻不得早于确认时刻");
  }
  if (earliestSecond > closingSecond) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", "summary", "最早生效时刻晚于本轮期末");
  }
  if (context.reconDeadlineHour !== undefined) {
    const deadlineSecond = toGameSeconds(context.reconDeadlineHour);
    if (decisionSecond < deadlineSecond) {
      throw new TrialError("BEFORE_DECISION_EFFECTIVE", "summary", "正式决策早于侦察截止时刻");
    }
  }
  return { decisionHour, confirmationHour, earliestEffectiveHour };
}

function normalizeAction(
  decision: FrozenSeatDecision,
  action: OrderAction,
): OrderAction {
  if (!action || typeof action.actionId !== "string" || !action.actionId.trim()) {
    throw new TrialError("INVALID_ORDER", "summary", "事项缺少编号", {
      details: { seat: decision.seat },
    });
  }
  if (typeof action.type !== "string" || !action.type.trim()) {
    throw new TrialError("INVALID_ORDER", "summary", `事项 ${action.actionId} 缺少类型`);
  }
  return structuredClone(action);
}

function defaultAction(decision: FrozenSeatDecision): OrderAction {
  return {
    actionId: decision.candidateId,
    type: decision.kind,
    ...(decision.units.length > 0 ? { targetUnitIds: [...decision.units] } : {}),
    ...(decision.transfer
      ? { parameters: { transfer: { ...decision.transfer } } }
      : {}),
  };
}

export interface NormalizedR1Decisions {
  decisions: R1DecisionRecord[];
  receipts: Map<string, R1OrderReceipt>;
  actionEarliest: Map<string, number>;
  actionDecision: Map<string, R1DecisionRecord>;
}

export function normalizeR1Decisions(
  frozenOrders: FrozenOrders,
  openingState: CampaignState,
  context: R1DecisionContext,
): NormalizedR1Decisions {
  const decisions: R1DecisionRecord[] = [];
  const receipts = new Map<string, R1OrderReceipt>();
  const actionEarliest = new Map<string, number>();
  const actionDecision = new Map<string, R1DecisionRecord>();
  const seenActionIds = new Set<string>();
  const seatOrder = Object.keys(frozenOrders.decisions).sort();
  for (const seatKey of seatOrder) {
    const decision = frozenOrders.decisions[seatKey as SeatId];
    if (!decision) continue;
    const timing = validateDecisionTiming(decision, context);
    const side = seatSide(decision.seat);
    const citedReports: R1DecisionRecord["citedReports"] = [];
    for (const citation of decision.citedReports ?? []) {
      if (!citation || typeof citation.reportId !== "string" || !citation.reportId.trim()) {
        throw new TrialError("INVALID_ORDER", "summary", "决策报告引用无效", {
          details: { seat: decision.seat },
        });
      }
      const resolved = findCitationReport(
        openingState,
        side,
        decision.seat,
        citation,
        timing.decisionHour,
      );
      citedReports.push({
        ...citation,
        resolvedReportVersionId: resolved.resolvedReportVersionId,
      });
    }
    const actions = (decision.actions ?? [defaultAction(decision)]).map((action) =>
      normalizeAction(decision, action),
    );
    const record: R1DecisionRecord = {
      seat: decision.seat,
      side,
      candidateId: decision.candidateId,
      version: decision.version ?? 1,
      orderDigest: decision.orderDigest ?? "",
      confirmedBy: { ...decision.confirmedBy },
      decisionHour: timing.decisionHour,
      confirmationHour: timing.confirmationHour,
      earliestEffectiveHour: timing.earliestEffectiveHour,
      citedReports,
      actions,
      kind: decision.kind,
      units: [...decision.units],
      ...(decision.transfer
        ? {
            transfer: {
              ...decision.transfer,
            },
          }
        : {}),
      ...(decision.publicIntent ? { publicIntent: decision.publicIntent } : {}),
      ...(decision.text !== undefined ? { text: decision.text } : {}),
    };
    decisions.push(record);
    for (const action of actions) {
      if (seenActionIds.has(action.actionId)) {
        throw new TrialError("DUPLICATE_ACTION_ID", "summary", `事项编号重复：${action.actionId}`, {
          details: { actionId: action.actionId, seat: decision.seat },
        });
      }
      seenActionIds.add(action.actionId);
      const actionStart =
        action.earliestEffectiveHour !== undefined
          ? Math.max(action.earliestEffectiveHour, timing.earliestEffectiveHour)
          : timing.earliestEffectiveHour;
      actionEarliest.set(action.actionId, actionStart);
      actionDecision.set(action.actionId, record);
      const forActionUnits = action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : []);
      for (const unitId of forActionUnits) {
        if (!openingState.units[unitId] && !openingState.formations.nodes.some((node) => node.id === unitId)) {
          throw new TrialError("UNKNOWN_UNIT", "summary", `事项 ${action.actionId} 引用未知单位：${unitId}`);
        }
      }
      const defaultStatus: R1OrderReceipt["status"] =
        action.type === "hold" ? "executed" : "not-executed";
      const defaultReason =
        action.type === "hold"
          ? "hold"
          : action.type === "request"
            ? "request-not-approved"
            : "no-adjudicated-event";
      receipts.set(action.actionId, {
        actionId: action.actionId,
        candidateId: decision.candidateId,
        seat: decision.seat,
        side,
        sourceActionType: action.type,
        status: defaultStatus,
        ...(action.type === "hold" || action.type === "request"
          ? { reason: defaultReason }
          : { reason: defaultReason }),
        ...(forActionUnits.length > 0 ? { actualUnits: [...forActionUnits] } : {}),
        eventIds: [],
      });
    }
  }
  return { decisions, receipts, actionEarliest, actionDecision };
}


export interface ReportAccessEntry {
  id: string;
  reportId: string;
  version: number;
  side: Side;
  observedAtHour: number;
  availableAtHour: number;
  recipients: IntelligenceReport["recipients"];
  status: IntelligenceReport["status"];
  validUntilHour?: number;
}

export function collectDraftReportEntries(referee: {
  ground?: { observations?: unknown[]; engagements?: unknown[] };
  strikes?: unknown[];
}, tree?: CampaignState['formations']): ReportAccessEntry[] {
  const drafts: Array<Record<string, unknown>> = [];
  for (const raw of referee.ground?.observations ?? []) {
    if (raw && typeof raw === "object") drafts.push(raw as Record<string, unknown>);
  }
  for (const engagement of referee.ground?.engagements ?? []) {
    const record = engagement as Record<string, unknown>;
    if (Array.isArray(record.reports)) {
      for (const raw of record.reports) {
        if (raw && typeof raw === "object") drafts.push(raw as Record<string, unknown>);
      }
    }
  }
  for (const strike of referee.strikes ?? []) {
    const record = strike as Record<string, unknown>;
    if (Array.isArray(record.reports)) {
      for (const raw of record.reports) {
        if (raw && typeof raw === "object") drafts.push(raw as Record<string, unknown>);
      }
    }
  }
  const entries: ReportAccessEntry[] = [];
  let generated = 0;
  for (const draft of drafts) {
    const side = draft.side;
    if (side !== "red" && side !== "blue") continue;
    generated += 1;
    const observedRaw = draft.observedAtHour;
    if (typeof observedRaw !== "number" || !Number.isFinite(observedRaw)) continue;
    const availableAtHour =
      typeof draft.availableAtHour === "number" && Number.isFinite(draft.availableAtHour)
        ? draft.availableAtHour
        : observedRaw;
    const reportId =
      typeof draft.reportId === "string" && draft.reportId
        ? draft.reportId
        : typeof draft.id === "string"
          ? draft.id
          : `draft-report-${generated}`;
    const rawRecipients = Array.isArray(draft.recipients)
      ? (draft.recipients as Array<Record<string, unknown>>)
      : [];
    const recipients =
      rawRecipients.length > 0
        ? rawRecipients
            .filter(
              (item) =>
                typeof item.seat === "string" &&
                seatSide(item.seat as SeatId) === side &&
                typeof item.availableAtHour === "number",
            )
            .map((item) => ({
              seat: item.seat as SeatId,
              availableAtHour: Math.max(item.availableAtHour as number, availableAtHour),
              ...(typeof item.deliveredAtHour === "number" ||
              item.deliveredAtHour === null
                ? { deliveredAtHour: item.deliveredAtHour as number | null }
                : {}),
            }))
        : defaultSideRecipients(side, availableAtHour, tree);
    entries.push({
      id: `${reportId}@v1`,
      reportId,
      version: 1,
      side,
      observedAtHour: observedRaw,
      availableAtHour,
      recipients,
      status: ["active", "corrected", "false", "withdrawn", "destroyed"].includes(String(draft.status))
        ? (draft.status as IntelligenceReport["status"])
        : "active",
      ...(typeof draft.validUntilHour === "number"
        ? { validUntilHour: draft.validUntilHour }
        : {}),
    });
  }
  return entries;
}

export function conditionReportRefs(
  conditions: Array<Record<string, unknown>> | undefined,
): Array<{ reportId?: string; version?: number; reportVersionId?: string }> {
  if (!Array.isArray(conditions)) return [];
  const output: Array<{ reportId?: string; version?: number; reportVersionId?: string }> = [];
  for (const raw of conditions) {
    if (typeof raw === "string") {
      output.push({ reportId: raw });
      continue;
    }
    if (!raw || typeof raw !== "object") continue;
    const ref =
      raw.reportVersionId ??
      raw.reportId ??
      raw.report ??
      raw.onReport ??
      raw.triggerReport ??
      raw.afterReport ??
      raw.conditionReport;
    if (typeof ref !== "string" || !ref) continue;
    output.push({
      reportId: ref,
      ...(typeof raw.version === "number" ? { version: raw.version } : {}),
      ...(typeof raw.reportVersionId === "string"
        ? { reportVersionId: raw.reportVersionId }
        : {}),
    });
  }
  return output;
}

export function validateActionConditionReports(
  state: CampaignState,
  decision: R1DecisionRecord,
  action: OrderAction,
  atHour: number,
  extraEntries: ReportAccessEntry[],
  phase: import("./types.js").AnyTrialPhase,
): void {
  const refs = conditionReportRefs(action.conditions);
  if (refs.length === 0) return;
  const reports = state.intelligence?.reports ?? [];
  const entries: ReportAccessEntry[] = [
    ...reports.map((report) => ({
      id: report.id,
      reportId: report.reportId,
      version: report.version,
      side: report.side,
      observedAtHour: report.observedAtHour,
      availableAtHour: report.availableAtHour,
      recipients: report.recipients,
      status: report.status,
      ...(report.validUntilHour !== undefined ? { validUntilHour: report.validUntilHour } : {}),
    })),
    ...extraEntries,
  ];
  const side = decision.side;
  const seat = decision.seat;
  for (const ref of refs) {
    const exactId =
      ref.reportVersionId ?? (ref.reportId?.includes("@v") ? ref.reportId : undefined);
    const reportId = ref.reportId?.includes("@v")
      ? ref.reportId.split("@v")[0]
      : ref.reportId;
    let candidates = entries.filter((item) => item.side === side);
    if (exactId) {
      candidates = candidates.filter((item) => item.id === exactId);
    } else {
      candidates = candidates.filter((item) => item.reportId === reportId);
      if (ref.version !== undefined) {
        candidates = candidates.filter((item) => item.version === ref.version);
      }
    }
    const visible = candidates
      .filter((item) => {
        if (item.observedAtHour > atHour || item.availableAtHour > atHour) return false;
        const recipient = item.recipients.find((entry) => entry.seat === seat);
        if (!recipient || recipient.availableAtHour > atHour) return false;
        const delivered = effectiveDeliveryHour(recipient);
        return delivered !== null && delivered <= atHour && recipientVisibleAt(recipient, atHour);
      })
      .sort((a, b) => b.version - a.version);
    if (visible.length === 0) {
      throw new TrialError(
        "INTEL_REPORT_UNAVAILABLE",
        phase,
        `事项 ${action.actionId} 的条件报告在 ${atHour} 尚未向该席送达`,
        { details: { actionId: action.actionId, reportId: ref.reportId, hour: atHour } },
      );
    }
    const chosen = visible[0]!;
    if (chosen.status === "false" || chosen.status === "withdrawn") {
      throw new TrialError("INTEL_REPORT_FALSE", phase, "事项条件引用误报或撤回报告");
    }
    if (chosen.validUntilHour !== undefined && atHour > chosen.validUntilHour) {
      throw new TrialError("INTEL_REPORT_EXPIRED", phase, "事项条件引用过期报告");
    }
  }
}
