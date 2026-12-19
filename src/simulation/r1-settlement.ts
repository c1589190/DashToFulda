import type { CampaignState } from "../model/campaign.js";
import type { Side, SeatId } from "../model/types.js";
import { isSide, SEAT_IDS } from "../model/types.js";
import { projectR1ForSeat, unitMobilizationView } from "../review/r1-projection.js";
import { settleMorale } from "./r1-morale.js";
import { enterReinforcements } from './reinforcement-entry.js';
import { actionGateForUnit, assertReforgerActionGate } from '../reforger/guards.js';
import { unitReforgerView } from '../reforger/projection.js';
import { settleSupply } from "./r1-supply.js";
import { ensureR1UnitProfile, moraleModifier } from "./r1-units.js";
import { TrialError } from "./errors.js";
import type {
  R1BattleReport,
  R1ObjectiveState,
  R1OrderReceipt,
  R1Rules,
  R1SettlementSummary,
} from "./r1-types.js";
import type { MobilizationRoundResult } from "../mobilization/types.js";
import type { ReforgerRoundResult } from "../reforger/types.js";
import type {
  AirPhaseOutcome,
  GroundPhaseOutcome,
  RefereeInput,
  StrikePhaseOutcome,
  TimeWindow,
} from "./types.js";

function hasSupplyConfig(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.roadKmToNode !== undefined ||
    record.nodeId !== undefined ||
    record.available !== undefined ||
    record.basis !== undefined ||
    record.enabled === true
  );
}

export function applyReinforcementSchedule(
  state: CampaignState,
  referee: RefereeInput,
): void {
  const raw = referee.r1?.reinforcements;
  if (!Array.isArray(raw) || raw.length === 0) return;
  if (!state.r1) state.r1 = { schemaVersion: 1 };
  if (!state.r1.units) state.r1.units = {};
  for (const item of raw) {
    const record = item as Record<string, unknown>;
    const unitId =
      typeof record.unitId === "string"
        ? record.unitId
        : typeof record.id === "string"
          ? record.id
          : undefined;
    const arriveHour = record.arriveHour ?? record.availableAtHour;
    if (!unitId || typeof arriveHour !== "number" || !Number.isFinite(arriveHour)) {
      throw new TrialError("NEEDS_RULING", "summary", "增援记录缺少单位或到场时刻", {
        missing: [`reinforcements.${unitId ?? "?"}.arriveHour`],
      });
    }
    if (state.reforger?.recipients[unitId]) continue;
    if (state.units[unitId]) {
      const profile = ensureR1UnitProfile(state, unitId, { version: "R1" } as R1Rules);
      const previous =
        typeof profile.availableFromHour === "number"
          ? profile.availableFromHour
          : state.r1.units[unitId]?.availableFromHour;
      profile.availableFromHour =
        typeof previous === "number" ? Math.min(previous, arriveHour) : arriveHour;
      state.r1.units[unitId] = profile;
    }
  }
}

export function assertUnitAvailableAtHour(
  state: CampaignState,
  unitId: string,
  hour: number,
  phase: "3B" | "3C",
): void {
  const gate = actionGateForUnit(state, unitId, hour);
  assertReforgerActionGate(state, gate, unitId, hour, phase);
  const availableFrom = state.r1?.units?.[unitId]?.availableFromHour;
  if (typeof availableFrom === "number" && hour < availableFrom - 1e-9) {
    throw new TrialError("INVALID_REFEREE_INPUT", phase, `单位 ${unitId} 增援尚未到场`, {
      details: { reason: "reinforcement-not-arrived", unitId, arriveHour: availableFrom },
    });
  }
}

function settleReinforcements(
  state: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  rules: R1Rules,
): Array<Record<string, unknown>> {
  const raw = referee.r1?.reinforcements;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const outcomes: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    const record = item as Record<string, unknown>;
    const unitId =
      typeof record.unitId === "string"
        ? record.unitId
        : typeof record.id === "string"
          ? record.id
          : "";
    if (state.reforger?.recipients[unitId]) continue;
    const arriveHour = Number(record.arriveHour ?? record.availableAtHour);
    const unit = state.units[unitId];
    const arrived = !!unit && arriveHour <= window.endHour + 1e-9;
    if (unit) {
      const profile = ensureR1UnitProfile(state, unitId, rules, referee);
      profile.availableFromHour =
        typeof profile.availableFromHour === "number"
          ? Math.min(profile.availableFromHour, arriveHour)
          : arriveHour;
      if (arrived) {
        profile.reinforcedAtHour = arriveHour;
        state.r1!.units![unitId] = profile;
      }
    }
    outcomes.push({
      unitId,
      arriveHour,
      status: !unit ? "unresolved" : arrived ? "arrived" : "scheduled",
      hour: window.endHour,
    });
  }
  state.r1!.reinforcements = structuredClone(outcomes) as unknown as never;
  return outcomes;
}

function pointInCriteria(state: CampaignState, unitId: string, criteria: Record<string, unknown>): boolean | undefined {
  const unit = state.units[unitId];
  if (!unit) return undefined;
  const bbox = criteria.bbox as
    | { minLon?: number; maxLon?: number; minLat?: number; maxLat?: number }
    | undefined;
  if (bbox) {
    return (
      typeof bbox.minLon === "number" &&
      typeof bbox.maxLon === "number" &&
      typeof bbox.minLat === "number" &&
      typeof bbox.maxLat === "number" &&
      unit.location.lon >= bbox.minLon &&
      unit.location.lon <= bbox.maxLon &&
      unit.location.lat >= bbox.minLat &&
      unit.location.lat <= bbox.maxLat
    );
  }
  const point = criteria.point as { lon?: number; lat?: number } | undefined;
  const radiusKm = typeof criteria.radiusKm === "number" ? criteria.radiusKm : undefined;
  if (point && radiusKm !== undefined && typeof point.lon === "number" && typeof point.lat === "number") {
    const toRad = (deg: number): number => (deg * Math.PI) / 180;
    const dLat = toRad(unit.location.lat - point.lat);
    const dLon = toRad(unit.location.lon - point.lon);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(point.lat)) * Math.cos(toRad(unit.location.lat)) * Math.sin(dLon / 2) ** 2;
    const distance = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
    return distance <= radiusKm + 1e-9;
  }
  return undefined;
}

function evaluateCriteria(
  state: CampaignState,
  criteria: unknown,
): { achieved?: boolean; ownerSide?: Side | null } {
  if (!criteria || typeof criteria !== "object") return {};
  const record = criteria as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : "";
  const unitId = typeof record.unitId === "string" ? record.unitId : undefined;
  if (type === "unit-eliminated" || type === "unit-destroyed") {
    if (!unitId) return {};
    const unit = state.units[unitId];
    return { achieved: !unit || unit.personnel <= 0 };
  }
  if (type === "airbase-status" || type === "airbase-normal") {
    const airbaseId = typeof record.airbaseId === "string" ? record.airbaseId : undefined;
    if (!airbaseId) return {};
    const base = state.airbases[airbaseId];
    if (type === "airbase-normal") return { achieved: base?.status === "normal" };
    return { achieved: base?.status === record.status };
  }
  if ((type === "location" || type === "unit-entered") && unitId) {
    const achieved = pointInCriteria(state, unitId, record);
    return achieved !== undefined ? { achieved } : {};
  }
  if (typeof record.heldBy === "string" && isSide(record.heldBy)) {
    return { ownerSide: record.heldBy };
  }
  return {};
}

export function settleObjectives(
  state: CampaignState,
  referee: RefereeInput,
  rules: R1Rules,
  window: TimeWindow,
): R1ObjectiveState[] {
  const worksheet = referee.r1 ?? {};
  const rawObjectives = Array.isArray(worksheet.objectives)
    ? worksheet.objectives
    : Array.isArray((rules.objectives as { items?: unknown[] } | undefined)?.items)
      ? ((rules.objectives as { items: unknown[] }).items)
      : [];
  const rawOutcomes = Array.isArray(worksheet.objectiveOutcomes)
    ? worksheet.objectiveOutcomes
    : [];
  if (rawObjectives.length === 0 && rawOutcomes.length === 0) {
    return [];
  }
  const outcomeById = new Map<string, Record<string, unknown>>();
  rawOutcomes.forEach((item, index) => {
    const record = item as Record<string, unknown>;
    const id =
      typeof record.objectiveId === "string"
        ? record.objectiveId
        : typeof record.id === "string"
          ? record.id
          : undefined;
    if (!id) {
      throw new TrialError("NEEDS_RULING", "summary", "目标结果缺少目标编号", {
        missing: [`objectiveOutcomes[${index}].objectiveId`],
      });
    }
    if (!record.basis || typeof record.basis !== "string" || !record.basis.trim()) {
      if (!record.criteria && !record.description) {
        throw new TrialError("NEEDS_RULING", "summary", `目标 ${id} 的结果缺少 GM 依据`, {
          missing: [`objectiveOutcomes.${id}.basis`],
        });
      }
    }
    outcomeById.set(id, record);
  });
  const objectiveList =
    rawObjectives.length > 0
      ? rawObjectives
      : rawOutcomes.map((item) => {
          const record = item as Record<string, unknown>;
          return {
            objectiveId: record.objectiveId ?? record.id,
            description: record.description,
            basis: record.basis,
          };
        });
  const previous = new Map(
    (state.r1?.objectives ?? []).map((item) => [item.objectiveId, item]),
  );
  const outcomes: R1ObjectiveState[] = [];
  for (const raw of objectiveList) {
    const record = raw as Record<string, unknown>;
    const objectiveId =
      typeof record.objectiveId === "string"
        ? record.objectiveId
        : typeof record.id === "string"
          ? record.id
          : undefined;
    if (!objectiveId) {
      throw new TrialError("NEEDS_RULING", "summary", "目标缺少编号", {
        missing: ["objectives.objectiveId"],
      });
    }
    const outcome = outcomeById.get(objectiveId);
    const criteria = record.criteria ?? record.criterion;
    const basis =
      (typeof outcome?.basis === "string" && outcome.basis) ||
      (typeof record.basis === "string" && record.basis) ||
      undefined;
    if (!criteria && !outcome && !basis && !record.description) {
      throw new TrialError("NEEDS_RULING", "summary", `目标 ${objectiveId} 缺少判据或 GM 说明`, {
        missing: [`objectives.${objectiveId}.criteria`],
      });
    }
    const evaluated = criteria ? evaluateCriteria(state, criteria) : {};
    let achieved: boolean | undefined;
    if (outcome && typeof outcome.achieved === "boolean") achieved = outcome.achieved;
    else if (outcome && typeof outcome.status === "string") {
      const statusLower = outcome.status.toLowerCase();
      if (["achieved", "success", "完成", "达成"].includes(statusLower)) achieved = true;
      else if (["not-achieved", "failed", "未达成", "未完成"].includes(statusLower)) achieved = false;
    }
    if (achieved === undefined) achieved = evaluated.achieved;
    let status =
      typeof outcome?.status === "string"
        ? outcome.status
        : typeof record.status === "string"
          ? record.status
          : achieved === true
            ? "achieved"
            : achieved === false
              ? "not-achieved"
              : "unchanged";
    if (achieved === undefined && !outcome && !basis) {
      throw new TrialError("NEEDS_RULING", "summary", `目标 ${objectiveId} 缺少可判定依据`, {
        missing: [`objectives.${objectiveId}.criteria`],
      });
    }
    if (achieved === undefined && outcome && typeof outcome.status !== "string" && !basis) {
      throw new TrialError("NEEDS_RULING", "summary", `目标 ${objectiveId} 缺少 GM 说明`, {
        missing: [`objectives.${objectiveId}.basis`],
      });
    }
    const ownerRaw = outcome?.ownerSide ?? record.ownerSide ?? evaluated.ownerSide;
    let ownerSide: Side | null = null;
    if (typeof ownerRaw === "string") {
      if (!isSide(ownerRaw)) {
        throw new TrialError("INVALID_RULING", "summary", `目标 ${objectiveId} 归属阵营无效`);
      }
      ownerSide = ownerRaw;
    }
    const item: R1ObjectiveState = {
      objectiveId,
      ...(typeof record.description === "string"
        ? { description: record.description.slice(0, 300) }
        : outcome && typeof outcome.description === "string"
          ? { description: outcome.description.slice(0, 300) }
          : {}),
      status,
      ownerSide,
      hour: window.endHour,
      ...(criteria !== undefined ? { criteria: structuredClone(criteria) as Record<string, unknown> } : {}),
      ...(basis ? { basis: basis.slice(0, 300) } : {}),
    };
    outcomes.push(item);
    const previousItem = previous.get(objectiveId);
    if (previousItem) {
      previous.set(objectiveId, item);
    } else {
      previous.set(objectiveId, item);
    }
    const endsCampaign =
      outcome?.endsCampaign === true ||
      outcome?.victory === true ||
      record.endsCampaign === true ||
      record.victory === true;
    if (endsCampaign && status === "achieved") {
      if (!ownerSide) {
        throw new TrialError("NEEDS_RULING", "summary", `目标 ${objectiveId} 触发终局但缺少获胜方`, {
          missing: [`objectives.${objectiveId}.winner`],
        });
      }
      if (!state.victory) {
        state.victory = {
          hour: window.endHour,
          unitIds: Array.isArray(outcome?.unitIds)
            ? outcome.unitIds.filter((item): item is string => typeof item === "string")
            : [],
          winner: ownerSide,
        };
      }
    }
  }
  state.r1 = state.r1 ?? { schemaVersion: 1 };
  state.r1.objectives = [...previous.values()].sort((a, b) =>
    a.objectiveId.localeCompare(b.objectiveId),
  );
  return outcomes;
}

export interface SettleR1RoundInput {
  state: CampaignState;
  openingState: CampaignState;
  referee: RefereeInput;
  rules: R1Rules;
  window: TimeWindow;
  airOutcome: AirPhaseOutcome;
  groundOutcome: GroundPhaseOutcome;
  strikeOutcome: StrikePhaseOutcome;
  receipts: Map<string, R1OrderReceipt>;
  rulings?: Array<Record<string, unknown>>;
  auditLog?: Array<Record<string, string | number | boolean>>;
  mobilization?: MobilizationRoundResult;
  reforger?: ReforgerRoundResult;
}

function buildReports(
  state: CampaignState,
  input: SettleR1RoundInput,
): { reports: R1BattleReport[]; news: string[] } {
  const reports: R1BattleReport[] = [];
  const airSituation = input.airOutcome.airSituation ?? state.r1?.airSituation;
  const news: string[] = [
    `H+${input.window.endHour} 推演结束：地面交战 ${input.groundOutcome.engagements.length} 场，独立空袭 ${input.strikeOutcome.strikes.length} 次。`,
  ];
  const objectives = state.r1?.objectives ?? [];
  if (objectives.length > 0) {
    news.push(
      `目标状态：${objectives
        .map((item) => `${item.objectiveId}=${item.status ?? "unknown"}`)
        .join("，")}`,
    );
  }
  for (const theater of ["fulda", "northag"] as const) {
    for (const side of ["red", "blue"] as const) {
      const ownUnitIds = new Set(
        Object.values(state.units)
          .filter((unit) => unit.side === side)
          .map((unit) => unit.id),
      );
      const ownLosses = input.groundOutcome.losses
        .filter((loss) => ownUnitIds.has(loss.unitId))
        .map((loss) => ({
          unitId: loss.unitId,
          personnel: loss.personnel,
          equipment: Object.values(loss.equipment).reduce((a, b) => a + b, 0),
        }));
      const ownEngagements = input.groundOutcome.engagements.filter(
        (engagement) =>
          engagement.theater === theater &&
          (ownUnitIds.has(engagement.attackerUnit) || ownUnitIds.has(engagement.defenderUnit)),
      ).length;
      const ownStrikes = input.strikeOutcome.strikes.filter(
        (strike) => strike.theater === theater && strike.side === side,
      ).length;
      const ownAirbases = Object.values(state.airbases)
        .filter((airbase) => airbase.side === side)
        .map((airbase) => ({
          id: airbase.id,
          status: airbase.status,
          repairHoursRemaining: airbase.repairHoursRemaining,
        }));
      const tier =
        theater === "fulda"
          ? side === "red"
            ? airSituation?.theaters.fulda.redTier
            : airSituation?.theaters.fulda.blueTier
          : side === "red"
            ? airSituation?.theaters.northag.redTier
            : airSituation?.theaters.northag.blueTier;
      const facts: Array<Record<string, string | number | boolean>> = [
        { kind: "own-engagements", theater, count: ownEngagements },
        { kind: "own-strikes", theater, count: ownStrikes },
        { kind: "own-loss-units", theater, count: ownLosses.length },
      ];
      if (tier) facts.push({ kind: "own-air-status", theater, status: tier });
      for (const airbase of ownAirbases) {
        facts.push({
          kind: "own-airbase",
          theater,
          airbaseId: airbase.id,
          status: airbase.status,
        });
        facts.push({
          kind: "own-airbase-repair",
          theater,
          airbaseId: airbase.id,
          repairHoursRemaining: airbase.repairHoursRemaining,
        });
      }
      for (const loss of ownLosses) {
        facts.push({
          kind: "own-loss",
          theater,
          unitId: loss.unitId,
          personnel: loss.personnel,
          equipment: loss.equipment,
        });
      }
      const ownMobilization = Object.values(state.units)
        .filter((unit) => unit.side === side)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((unit) => ({ unit, view: unitMobilizationView(state, unit.formationNodeId) }))
        .filter((item) => item.view !== undefined);
      for (const { unit, view } of ownMobilization) {
        const mobilizing = view!;
        facts.push({
          kind: "own-mobilization",
          theater,
          unitId: unit.id,
          status: mobilizing.status,
          progressPercent: Math.round(mobilizing.progressPercent * 10) / 10,
          personnel: unit.personnel,
          equipment: Object.values(unit.equipment).reduce((sum, value) => sum + value, 0),
          ...(mobilizing.expectedCompletionHour !== undefined
            ? { expectedCompletionHour: mobilizing.expectedCompletionHour }
            : {}),
          ...(mobilizing.reductionThisRound !== undefined
            ? { reductionThisRound: mobilizing.reductionThisRound }
            : {}),
          ...(mobilizing.stopReason ? { stopReason: mobilizing.stopReason } : {}),
        });
      }
      for (const recipient of Object.values(state.reforger?.recipients ?? {})) {
        if (recipient.side !== side) continue;
        const unit = state.units[recipient.unitId];
        const view = unitReforgerView(state, recipient.unitId, input.window.endHour);
        if (!view) continue;
        facts.push({
          kind: "own-reforger",
          theater,
          unitId: recipient.unitId,
          status: view.status,
          arrivalHour: view.arrivalHour,
          refitEndHour: view.refitEndHour,
          assemblyHour: view.assemblyHour,
          availableHour: view.availableHour,
          issued: JSON.stringify(view.issued),
          target: JSON.stringify(view.target),
          mobilizationAllowed: view.mobilizationAllowed,
          actionAllowed: view.actionAllowed,
          ...(view.shortageReason ? { shortageReason: view.shortageReason } : {}),
          ...(unit ? { personnel: unit.personnel } : {}),
        });
      }
      reports.push({
        reportId: `${theater}-${side}-H${input.window.endHour}`,
        theater,
        side,
        title: `${theater === "fulda" ? "富尔达" : "北德"}战区 ${side === "red" ? "红方" : "蓝方"}战报`,
        summary: `${theater === "fulda" ? "富尔达" : "北德"}方向本轮交战 ${ownEngagements} 场，执行独立空袭 ${ownStrikes} 次。`,
        facts,
        issuedAtHour: input.window.endHour,
        classifications: ["side-only", "synthetic-r1"],
      });
    }
  }
  return { reports, news };
}

export function settleR1Round(input: SettleR1RoundInput): R1SettlementSummary {
  const { state, referee, rules, window } = input;
  state.r1 = state.r1 ?? { schemaVersion: 1 };
  const arrivals = enterReinforcements(state, window.endHour);
  const reinforcements = settleReinforcements(state, referee, window, rules)
    .filter(row => !arrivals.some(arrival => arrival.unitId === row.unitId));
  for (const arrival of arrivals) {
    const profile = ensureR1UnitProfile(state, arrival.unitId, rules, referee);
    profile.availableFromHour = arrival.arriveHour;
    profile.reinforcedAtHour = arrival.arriveHour;
    reinforcements.push(arrival);
  }
  for (const reforgerArrival of input.reforger?.arrivals ?? []) {
    const recipient = state.reforger?.recipients[reforgerArrival.unitId];
    if (!recipient) continue;
    const unit = state.units[reforgerArrival.unitId];
    if (unit) {
      const profile = ensureR1UnitProfile(state, reforgerArrival.unitId, rules, referee);
      profile.availableFromHour = recipient.availableHour;
      profile.reinforcedAtHour = reforgerArrival.hour;
      state.r1.units![reforgerArrival.unitId] = profile;
    }
    reinforcements.push({
      unitId: reforgerArrival.unitId,
      arriveHour: reforgerArrival.hour,
      availableHour: recipient.availableHour,
      refitEndHour: recipient.refitEndHour,
      status: unit ? "arrived" : "unresolved",
      hour: window.endHour,
      phase: "reforger",
    });
  }
  if (arrivals.length || state.reinforcementPlan || state.reforger) {
    state.r1.reinforcements = structuredClone(reinforcements);
  }
  const objectives = settleObjectives(state, referee, rules, window);
  const airSituation = input.airOutcome.airSituation ?? state.r1.airSituation;
  const supply = settleSupply(state, referee, rules, window, airSituation);
  const moraleChanges = settleMorale(state, referee, rules);
  for (const [unitId, profile] of Object.entries(state.r1.units ?? {})) {
    const base = profile.baseCombatPower ?? profile.initialCombatPower;
    if (base === undefined) continue;
    const current = Math.max(
      0,
      base *
        (1 + moraleModifier(rules, profile.morale ?? "high")) *
        (1 + (profile.temporaryModifiers?.supply ?? 0)),
    );
    profile.currentCombatPower = current;
    state.r1.units![unitId] = profile;
    const unit = state.units[unitId];
    if (unit) (unit as unknown as Record<string, unknown>).currentCombatPower = current;
  }
  const facilityEvents: Array<Record<string, unknown>> = [];
  for (const damage of input.strikeOutcome.facilityDamages) {
    const finalBase = state.airbases[damage.airbaseId];
    facilityEvents.push({
      type: "new-damage",
      airbaseId: damage.airbaseId,
      status: damage.status,
      ...(damage.severity ? { severity: damage.severity } : {}),
      repairHours: damage.repairHours,
      strikeId: damage.strikeId,
      ...(damage.eventId ? { eventId: damage.eventId } : {}),
      ...(damage.source ? { source: damage.source } : {}),
      repairHoursRemainingAfter: finalBase?.repairHoursRemaining ?? 0,
    });
  }
  for (const [airbaseId, openingBase] of Object.entries(input.openingState.airbases)) {
    const finalBase = state.airbases[airbaseId];
    if (!finalBase) continue;
    if (
      openingBase.status !== finalBase.status ||
      openingBase.repairHoursRemaining !== finalBase.repairHoursRemaining
    ) {
      if (!input.strikeOutcome.facilityDamages.some((damage) => damage.airbaseId === airbaseId)) {
        facilityEvents.push({
          type: "repair-advance",
          airbaseId,
          fromStatus: openingBase.status,
          toStatus: finalBase.status,
          repairHoursBefore: openingBase.repairHoursRemaining,
          repairHoursRemainingAfter: finalBase.repairHoursRemaining,
        });
      }
    }
  }
  const { reports, news } = buildReports(state, input);
  const auditLog = [
    ...(input.auditLog ?? []),
    {
      type: "settlement-summary",
      hour: window.endHour,
      moraleChanges: moraleChanges.length,
      supplyUnits: supply.length,
      objectives: objectives.length,
      reinforcements: reinforcements.length,
      reports: reports.length,
      facilityEvents: facilityEvents.length,
      ...(input.mobilization ? { mobilizationNodes: input.mobilization.totals.nodes } : {}),
      ...(input.reforger ? { reforgerEvents: input.reforger.totals.events } : {}),
    },
  ];
  const seatProjections: Record<string, unknown> = {};
  for (const seat of SEAT_IDS) {
    seatProjections[seat] = projectR1ForSeat(state, seat as SeatId, window.endHour, {
      reports,
      receipts: input.receipts,
      news,
      objectives: state.r1.objectives ?? [],
    });
  }
  return {
    hour: window.endHour,
    ...(state.victory ? { victories: structuredClone(state.victory) } : {}),
    ...(input.mobilization ? { mobilization: structuredClone(input.mobilization) } : {}),
    ...(input.reforger ? { reforger: structuredClone(input.reforger) } : {}),
    objectives: objectives.map((item) => ({ ...item })),
    moraleChanges: moraleChanges.map((item) => ({ ...item })),
    supply,
    reinforcements,
    facilityEvents,
    reports,
    news,
    auditLog,
    seatProjections,
  };
}
