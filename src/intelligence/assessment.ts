import type { CampaignState } from "../model/campaign.js";
import { effectiveSeat } from "../formations/assignment.js";
import type { SeatId, Side } from "../model/types.js";
import { isSide, seatSide } from "../model/types.js";
import { effectiveDeliveryHour } from "./state-helpers.js";
import {
  IntelligenceError,
  type EngagementIntelEffectInput,
  type EngagementIntelInput,
  type EngagementIntelligenceOutcome,
  type EngagementSideIntelInput,
  type IntelAdvantageRating,
  type IntelLevel,
  type IntelligenceReport,
} from "./types.js";

const LEVEL_ORDER: readonly IntelLevel[] = ["I0", "I1", "I2", "I3", "I4"];
const RATINGS: Record<number, IntelAdvantageRating> = {
  0: "none",
  1: "slight",
  2: "clear",
  3: "significant",
  4: "overwhelming",
};

export function parseIntelLevel(value: IntelLevel | number): {
  level: IntelLevel;
  levelNumber: number;
} {
  if (typeof value === "number") {
    if (Number.isInteger(value) && value >= 0 && value <= 4) {
      return { level: LEVEL_ORDER[value]!, levelNumber: value };
    }
  } else if (typeof value === "string" && LEVEL_ORDER.includes(value)) {
    return { level: value, levelNumber: LEVEL_ORDER.indexOf(value) };
  }
  throw new IntelligenceError("INVALID_LEVEL", "情报等级必须为 I0 至 I4");
}

function recipientVisibleAtHour(
  recipient: IntelligenceReport["recipients"][number],
  atHour: number,
): boolean {
  if (recipient.availableAtHour > atHour) return false;
  const delivered = effectiveDeliveryHour(recipient);
  return delivered !== null && delivered <= atHour;
}

export function reportAvailableToSideAt(
  report: IntelligenceReport,
  side: Side,
  atHour: number,
  seat?: SeatId,
): boolean {
  if (report.side !== side) return false;
  if (report.observedAtHour > atHour || report.availableAtHour > atHour) return false;
  return report.recipients.some(
    (recipient) => (!seat || recipient.seat === seat) && seatSide(recipient.seat) === side && recipientVisibleAtHour(recipient, atHour),
  );
}

function findCitedReport(
  state: CampaignState,
  side: Side,
  ref: string,
  atHour: number,
  seat: SeatId,
): IntelligenceReport {
  const reports = state.intelligence?.reports ?? [];
  const exact = reports.find((report) => report.id === ref && report.side === side);
  if (exact) return exact;
  const versions = reports
    .filter((report) => report.side === side && report.reportId === ref)
    .sort((a, b) => b.version - a.version);
  const available = versions.find((report) => reportAvailableToSideAt(report, side, atHour, seat));
  const chosen = available ?? versions[0];
  if (!chosen) {
    throw new IntelligenceError("UNKNOWN_REPORT", `交战引用的报告不存在：${ref}`);
  }
  return chosen;
}

function relatedOpponentIds(state: CampaignState, side: Side, opponentUnits: string[]): Set<string> {
  const ids = new Set<string>();
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  for (const unitId of opponentUnits) {
    ids.add(unitId);
    const unit = state.units[unitId];
    if (!unit) continue;
    let cursor: string | null | undefined = unit.formationNodeId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      ids.add(cursor);
      cursor = nodes.get(cursor)?.parent_id ?? null;
    }
    if (unit.side === side) continue;
    const deployment = state.deployments?.entities.find(
      (entity) => entity.id === unit.id || entity.formationNodeId === unit.formationNodeId,
    );
    if (deployment) ids.add(deployment.id);
  }
  return ids;
}

function validateCitation(
  state: CampaignState,
  side: Side,
  ref: string,
  atHour: number,
  opponentUnits: string[],
  seat: SeatId,
): IntelligenceReport {
  const cited = findCitedReport(state, side, ref, atHour, seat);
  if (cited.status === "false" || cited.status === "withdrawn") {
    throw new IntelligenceError("INTEL_REPORT_FALSE", "误报或撤回报告不能授予情报等级", {
      reportId: cited.id,
    });
  }
  if (cited.validUntilHour !== undefined && atHour > cited.validUntilHour) {
    throw new IntelligenceError("INTEL_REPORT_EXPIRED", "过期报告不能授予情报等级", {
      reportId: cited.id,
    });
  }
  if (!reportAvailableToSideAt(cited, side, atHour, seat)) {
    throw new IntelligenceError("INTEL_REPORT_UNAVAILABLE", "报告尚未送达或晚于判定时刻", {
      reportId: cited.id,
    });
  }
  const newer = (state.intelligence?.reports ?? []).some(
    (report) =>
      report.side === side &&
      report.reportId === cited.reportId &&
      report.version > cited.version &&
      reportAvailableToSideAt(report, side, atHour, seat),
  );
  if (newer) {
    throw new IntelligenceError("INTEL_REPORT_SUPERSEDED", "报告已被更新版本取代", {
      reportId: cited.id,
    });
  }
  const links = (state.intelligence?.links ?? []).filter(
    (link) => link.side === side && link.reportIds.includes(cited.id),
  );
  if (links.some((link) => link.kind === "false-report")) {
    throw new IntelligenceError("INTEL_REPORT_FALSE", "误报链接不能授予情报等级", {
      reportId: cited.id,
    });
  }
  const related = relatedOpponentIds(state, side, opponentUnits);
  const hasExplicitTargets = links.some((link) => link.targetUnitIds.length > 0);
  if (hasExplicitTargets) {
    const matches = links.some((link) =>
      link.targetUnitIds.some((targetId) => related.has(targetId)),
    );
    if (!matches) {
      throw new IntelligenceError("INTEL_REPORT_UNRELATED", "报告与交战目标无关", {
        reportId: cited.id,
      });
    }
  }
  return cited;
}

function assessSide(
  state: CampaignState,
  side: Side,
  sideInput: EngagementSideIntelInput | undefined,
  defaultHour: number,
  opponentUnits: string[],
  ownNode: string,
): EngagementIntelligenceOutcome["sides"][Side] {
  if (!sideInput) {
    return { level: "I0", levelNumber: 0, reportIds: [], assessedAtHour: defaultHour };
  }
  const { level, levelNumber } = parseIntelLevel(sideInput.level);
  const assessedAtHour = sideInput.assessedAtHour ?? defaultHour;
  if (!Number.isFinite(assessedAtHour) || assessedAtHour < 0 || assessedAtHour > defaultHour) {
    throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "情报判定时刻无效");
  }
  const reportRefs = sideInput.reportIds ?? [];
  if (!Array.isArray(reportRefs) || reportRefs.some((ref) => typeof ref !== "string" || !ref)) {
    throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "报告引用列表无效");
  }
  if (levelNumber > 0 && reportRefs.length === 0) {
    throw new IntelligenceError("MISSING_INTEL_REPORTS", "非零情报等级必须引用有效报告");
  }
  if (levelNumber === 0) {
    return {
      level,
      levelNumber,
      reportIds: [],
      assessedAtHour,
      ...(sideInput.basis ? { basis: sideInput.basis.slice(0, 500) } : {}),
    };
  }
  const seat = effectiveSeat(state.formations, state.commandAssignments, ownNode);
  if (!seat) throw new IntelligenceError("INTEL_REPORT_UNAVAILABLE", "参战建制缺少有效指挥席位");
  const citedIds: string[] = [];
  for (const ref of reportRefs) {
    const cited = validateCitation(state, side, ref, assessedAtHour, opponentUnits, seat);
    if (!citedIds.includes(cited.id)) citedIds.push(cited.id);
  }
  return {
    level,
    levelNumber,
    reportIds: citedIds,
    assessedAtHour,
    ...(sideInput.basis ? { basis: sideInput.basis.slice(0, 500) } : {}),
  };
}

export interface AssessEngagementInput {
  id: string;
  startHour: number;
  attackerUnit: string;
  defenderUnit: string;
  intelligence?: EngagementIntelInput;
}

export function assessEngagementIntelligence(
  state: CampaignState,
  engagement: AssessEngagementInput,
): EngagementIntelligenceOutcome {
  const input = engagement.intelligence;
  if (!input || typeof input !== "object") {
    throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "缺少交战情报裁定");
  }
  const attacker = state.units[engagement.attackerUnit];
  const defender = state.units[engagement.defenderUnit];
  const redUnit = attacker?.side === "red" ? attacker : defender;
  const blueUnit = attacker?.side === "blue" ? attacker : defender;
  if (!redUnit || !blueUnit) {
    throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "无法确定交战双方单位");
  }
  const red = assessSide(state, "red", input.red, engagement.startHour, [blueUnit.id], redUnit.formationNodeId);
  const blue = assessSide(state, "blue", input.blue, engagement.startHour, [redUnit.id], blueUnit.formationNodeId);
  const difference = red.levelNumber - blue.levelNumber;
  const margin = Math.abs(difference);
  const advantageSide: Side | null = difference > 0 ? "red" : difference < 0 ? "blue" : null;
  const effects = input.effects ?? [];
  if (!Array.isArray(effects)) {
    throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "情报优势效果列表无效");
  }
  if (advantageSide === null && effects.length > 0) {
    throw new IntelligenceError("INTEL_ADVANTAGE_REQUIRED", "双方情报对等时不能附加优势效果");
  }
  const seenTypes = new Set<string>();
  const seenRefs = new Set<string>();
  let effectWithoutRef = 0;
  const normalizedEffects: EngagementIntelEffectInput[] = [];
  for (const effect of effects) {
    if (!effect || !isSide(effect.side) || typeof effect.type !== "string" || !effect.type.trim()) {
      throw new IntelligenceError("INVALID_INTEL_ASSESSMENT", "情报优势效果字段无效");
    }
    if (advantageSide !== null && effect.side !== advantageSide) {
      throw new IntelligenceError("ADVANTAGE_EFFECT_MISMATCH", "只有占优方可以应用情报优势效果");
    }
    const type = effect.type.trim().slice(0, 64);
    if (seenTypes.has(type)) {
      throw new IntelligenceError("DUPLICATE_ADVANTAGE_EFFECT", "同一优势效果不能重复叠加", {
        effectType: type,
      });
    }
    seenTypes.add(type);
    const refs = [
      effect.resource?.trim(),
      effect.observationId?.trim(),
      effect.observationKey?.trim(),
      ...(Array.isArray(effect.reportIds) ? effect.reportIds.map((item) => item?.trim()) : []),
    ].filter((item): item is string => typeof item === "string" && item.length > 0);
    let hasNewRef = false;
    for (const ref of refs) {
      if (seenRefs.has(ref)) {
        throw new IntelligenceError(
          "DUPLICATE_ADVANTAGE_EFFECT",
          "同一观察、报告或资源不能重复作为优势效果",
          { ref },
        );
      }
      seenRefs.add(ref);
      hasNewRef = true;
    }
    if (!hasNewRef) {
      effectWithoutRef += 1;
      if (effectWithoutRef > 1) {
        throw new IntelligenceError(
          "DUPLICATE_ADVANTAGE_EFFECT",
          "同一场交战只能应用一次优势效果",
        );
      }
    }
    normalizedEffects.push({
      side: effect.side,
      type,
      ...(effect.description ? { description: effect.description.slice(0, 240) } : {}),
      ...(effect.resource ? { resource: effect.resource.slice(0, 120) } : {}),
      ...(effect.observationId ? { observationId: effect.observationId.slice(0, 120) } : {}),
      ...(effect.observationKey ? { observationKey: effect.observationKey.slice(0, 120) } : {}),
      ...(effect.reportIds ? { reportIds: [...effect.reportIds] } : {}),
    });
  }
  return {
    sides: { red, blue },
    difference,
    advantage: {
      side: advantageSide,
      rating: RATINGS[margin]!,
      margin,
    },
    effects: normalizedEffects,
    ...(input.note ? { note: input.note.slice(0, 500) } : {}),
  };
}
