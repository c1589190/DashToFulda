import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { isSide } from "../model/types.js";
import { applyLoss, validGeoPoint } from "./ground-loss.js";
import { applyReport } from "../intelligence/operations.js";
import { IntelligenceError, type ReportDraft } from "../intelligence/types.js";
import { TrialError } from "./errors.js";
import { assertDecisionTime, type GroundPhaseConstraints } from "./phase-constraints.js";
import { fromGameSeconds, toGameSeconds, validatePointTime, validateTimeInterval } from "./r1-time.js";
import { assertShareOverlap } from "./r1-air-window.js";
import { resolveR1Rules } from "./r1-rules.js";
import { updateR1CombatPower, ensureR1UnitProfile } from "./r1-units.js";
import { applyPreparedEvent, type PreparedReforgerEvent } from "../reforger/events.js";
import type {
  R1AirDefenseInput,
  R1EffectInput,
  R1OrderReceipt,
  R1Rules,
  R1StrikeExtension,
} from "./r1-types.js";
import type {
  FacilityDamage,
  FrozenAirShare,
  RefereeInput,
  StrikeInput,
  StrikePhaseOutcome,
  TimeWindow,
} from "./types.js";

export interface R1StrikeRuntime {
  appliedEffectIds: Set<string>;
  appliedRefKeys: Set<string>;
  appliedInterceptions: Set<string>;
  facilityDamages: FacilityDamage[];
  airLosses: Array<Record<string, unknown>>;
  parkedLosses: Array<Record<string, unknown>>;
  unitLosses: NonNullable<StrikePhaseOutcome["unitLosses"]>;
  releasedShareIds: string[];
  reportsApplied: string[];
  interceptionsApplied: Array<Record<string, unknown>>;
  depotDamages: NonNullable<StrikePhaseOutcome["depotDamages"]>;
}

export function createR1StrikeRuntime(): R1StrikeRuntime {
  return {
    appliedEffectIds: new Set(),
    appliedRefKeys: new Set(),
    appliedInterceptions: new Set(),
    facilityDamages: [],
    airLosses: [],
    parkedLosses: [],
    unitLosses: [],
    releasedShareIds: [],
    reportsApplied: [],
    interceptionsApplied: [],
    depotDamages: [],
  };
}

export interface R1StrikeOptions {
  rules?: R1Rules;
  runtime?: R1StrikeRuntime;
  receipts?: Map<string, R1OrderReceipt>;
  prelistedInterceptions?: R1AirDefenseInput[];
  beforeStrike?: (
    state: CampaignState,
    strike: StrikeInput & R1StrikeExtension,
    effectiveHour: number,
  ) => void;
}

function normalizeStatus(strike: StrikeInput & R1StrikeExtension): string {
  const raw = strike.status ?? "completed";
  switch (raw) {
    case "canceled":
      return "cancelled";
    case "in_flight":
      return "in-transit";
    default:
      return raw;
  }
}

function strikeEffectiveHour(strike: StrikeInput & R1StrikeExtension): number {
  const value = strike.effectiveHour ?? strike.endHour ?? strike.startHour;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TrialError("INVALID_TIME_WINDOW", "3C", `空袭 ${strike.id} 生效时间无效`);
  }
  return fromGameSeconds(validatePointTime(value, strike, "3C", { allowWindowEnd: true }));
}

/** 提前回放和正式核销必须使用相同的实际出动口径。 */
function flownCount(strike: StrikeInput): number | undefined {
  const status = normalizeStatus(strike);
  const count = strike.flownSorties ?? strike.actualSorties;
  if (count !== undefined && (!Number.isInteger(count) || count < 0 ||
    (strike.actualSorties !== undefined && strike.actualSorties !== count))) {
    throw new TrialError("INVALID_STRIKE", "3C", "已出动架次无效或不一致");
  }
  if (strike.cancelledBeforeStart && count) {
    throw new TrialError("INVALID_STRIKE", "3C", "出动前取消的任务不能有已出动架次");
  }
  if (strike.cancelledBeforeStart || status === "cancelled" || status === "aborted") return count ?? 0;
  return count;
}

function damageHours(
  raw: { repairHours?: number; severity?: "light" | "heavy" },
  rules: R1Rules,
  strikeId: string,
  label: string,
): number {
  if (raw.repairHours !== undefined) {
    if (!Number.isFinite(raw.repairHours) || raw.repairHours < 0) {
      throw new TrialError("INVALID_STRIKE", "3C", `${label} 修复工时无效`);
    }
    return raw.repairHours;
  }
  if (raw.severity === "light") return rules.air?.repairLightHours ?? 4;
  if (raw.severity === "heavy") return rules.air?.repairHeavyHours ?? 8;
  throw new TrialError("NEEDS_RULING", "3C", `空袭 ${strikeId} 缺少损伤程度`, {
    missing: [`strikes.${strikeId}.${label}.severity`],
  });
}

function lossEffectParts(effect: R1EffectInput): {
  unitId?: string;
  personnel: number;
  equipment: Record<string, number>;
} {
  const unitId = effect.unitId ?? effect.targetId;
  const personnel = Math.max(0, effect.personnel ?? (effect.resourceType === "personnel" ? effect.amount ?? effect.quantity ?? 0 : 0));
  const equipment: Record<string, number> = {};
  if (effect.equipment) {
    for (const [model, count] of Object.entries(effect.equipment)) {
      if (count > 0) equipment[model] = count;
    }
  }
  if (effect.resourceType?.startsWith("equipment:")) {
    const model = effect.resourceType.slice("equipment:".length);
    const count = effect.amount ?? effect.quantity ?? 0;
    if (model && count > 0) equipment[model] = (equipment[model] ?? 0) + count;
  }
  return { ...(unitId ? { unitId } : {}), personnel, equipment };
}

function applyStrikeUnitEffects(
  state: CampaignState,
  referee: RefereeInput,
  rules: R1Rules,
  runtime: R1StrikeRuntime,
  strike: StrikeInput & R1StrikeExtension,
  hour: number,
): void {
  if (flownCount(strike) === 0) return;
  const effects: R1EffectInput[] = [];
  const rawEffects = Array.isArray(strike.effects) ? strike.effects : [];
  rawEffects.forEach((effect, index) => {
    effects.push({
      ...effect,
      effectId: effect.effectId || `strike:${strike.id}:effect:${index + 1}`,
    });
  });
  const rawLosses = Array.isArray(strike.losses) ? strike.losses : [];
  rawLosses.forEach((raw, index) => {
    const item = raw as Record<string, unknown>;
    const unitId =
      (typeof item.unitId === "string" && item.unitId) ||
      (typeof item.targetId === "string" && item.targetId) ||
      (strike.targetKind === "unit" ? strike.targetId : undefined);
    effects.push({
      effectId:
        (typeof item.effectId === "string" && item.effectId) ||
        `strike:${strike.id}:loss:${index + 1}`,
      type: "loss",
      ...(unitId ? { unitId } : {}),
      ...(typeof item.personnel === "number" ? { personnel: item.personnel } : {}),
      ...(item.equipment && typeof item.equipment === "object"
        ? { equipment: item.equipment as Record<string, number> }
        : {}),
      ...(typeof item.resourceType === "string" ? { resourceType: item.resourceType } : {}),
      ...(typeof item.amount === "number" ? { amount: item.amount } : {}),
      ...(typeof item.assumedAvailable === "number"
        ? { assumedAvailable: item.assumedAvailable }
        : {}),
      ...(typeof item.refKey === "string" ? { refKey: item.refKey } : {}),
      ...(typeof item.basis === "string" ? { basis: item.basis } : {}),
    });
  });
  for (const effect of effects) {
    if (effect.type !== "loss") continue;
    if (runtime.appliedEffectIds.has(effect.effectId)) continue;
    if (effect.refKey && runtime.appliedRefKeys.has(effect.refKey)) continue;
    const parts = lossEffectParts(effect);
    if (!parts.unitId) {
      throw new TrialError("INVALID_STRIKE", "3C", `空袭损失效果 ${effect.effectId} 缺少单位`);
    }
    const unit = state.units[parts.unitId];
    if (!unit) {
      throw new TrialError("UNKNOWN_UNIT", "3C", `空袭损失引用未知单位：${parts.unitId}`);
    }
    if (effect.assumedAvailable !== undefined) {
      const resourceType = effect.resourceType;
      const model = resourceType?.startsWith("equipment:")
        ? resourceType.slice("equipment:".length)
        : Object.keys(parts.equipment)[0];
      const available =
        model !== undefined
          ? unit.equipment[model] ?? 0
          : unit.personnel;
      if (available !== effect.assumedAvailable) {
        throw new TrialError("STALE_DEPENDENCY", "3C", `空袭 ${strike.id} 依赖的余额已变化`, {
          details: {
            eventIds: [strike.id],
            expected: effect.assumedAvailable,
            actual: available,
          },
        });
      }
    }
    let delta: { personnel: number; equipment: Record<string, number> };
    try {
      delta = applyLoss(
        parts.unitId,
        { personnel: parts.personnel, equipment: parts.equipment },
        state,
        `r1-strike:${effect.effectId}`,
        hour,
      );
    } catch (error) {
      if (error instanceof TrialError) throw error;
      throw error;
    }
    runtime.appliedEffectIds.add(effect.effectId);
    if (effect.refKey) runtime.appliedRefKeys.add(effect.refKey);
    if (delta.personnel > 0 || Object.keys(delta.equipment).length > 0) {
      runtime.unitLosses.push({
        strikeId: strike.id,
        effectId: effect.effectId,
        unitId: parts.unitId,
        personnel: delta.personnel,
        equipment: { ...delta.equipment },
      });
      const profile = ensureR1UnitProfile(state, parts.unitId, rules, referee);
      if (profile.initialCombatPower !== undefined) {
        updateR1CombatPower(state, parts.unitId, rules, referee);
      }
    }
  }
}

/** 在 3B 每场交战前调用：应用生效时刻不晚于交战的 3C 单位/装备损失。 */
export function applyDueR1StrikeLossesUpTo(
  state: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  rules: R1Rules,
  runtime: R1StrikeRuntime,
  upToHour: number,
  beforeStrike?: (
    state: CampaignState,
    strike: StrikeInput & R1StrikeExtension,
    hour: number,
  ) => void,
): void {
  const sorted = [...(referee.strikes ?? [])]
    .map((item) => item as StrikeInput & R1StrikeExtension)
    .sort(
      (a, b) =>
        strikeEffectiveHour(a) - strikeEffectiveHour(b) ||
        String(a.id).localeCompare(String(b.id)),
    );
  const upTo = toGameSeconds(upToHour);
  for (const strike of sorted) {
    validateTimeInterval(strike.startHour, strike.endHour, window, "3C");
    const effectiveHour = strikeEffectiveHour(strike);
    if (toGameSeconds(effectiveHour) > upTo) break;
    beforeStrike?.(state, strike, effectiveHour);
    applyStrikeUnitEffects(state, referee, rules, runtime, strike, effectiveHour);
  }
}

function validateTarget(
  state: CampaignState,
  strike: StrikeInput & R1StrikeExtension,
): {
  targetAirbaseId?: string;
  targetDepotId?: string;
  targetKind: string;
  target?: Record<string, unknown>;
} {
  const targetAirbaseId = strike.targetAirbaseId ?? strike.target?.airbaseId;
  const explicitDepotId =
    strike.targetDepotId ??
    strike.target?.depotId ??
    (strike.targetKind === "depot" || strike.target?.kind === "depot"
      ? strike.targetId ?? strike.target?.id
      : undefined);
  const targetKind =
    strike.targetKind ??
    strike.target?.kind ??
    (explicitDepotId ? "depot" : targetAirbaseId ? "airbase" : "other");
  if (targetKind === "depot" || explicitDepotId !== undefined) {
    const depotId = explicitDepotId ?? strike.targetId;
    if (!depotId || !state.reforger?.depots[depotId]) {
      throw new TrialError("UNKNOWN_DEPOT", "3C", `空袭目标仓库不存在：${depotId ?? "(缺失)"}`);
    }
    const group = state.reforger.plan.groups.find((item) => item.siteIds.includes(depotId));
    const depotSide = group?.side ?? "blue";
    if (depotSide === strike.side) {
      throw new TrialError("INVALID_STRIKE", "3C", "不能空袭本方仓库");
    }
    return {
      targetDepotId: depotId,
      targetKind: "depot",
      target: { kind: "depot", id: depotId, depotId },
    };
  }
  if (targetKind === "airbase" || targetAirbaseId !== undefined) {
    if (!targetAirbaseId || !state.airbases[targetAirbaseId]) {
      throw new TrialError("UNKNOWN_AIRBASE", "3C", "空袭目标机场不存在");
    }
    if (state.airbases[targetAirbaseId]!.side === strike.side) {
      throw new TrialError("INVALID_STRIKE", "3C", "不能空袭本方机场");
    }
    return { targetAirbaseId, targetKind: "airbase" };
  }
  const targetObj = strike.target
    ? { ...strike.target }
    : strike.targetId
      ? { kind: targetKind, id: strike.targetId }
      : undefined;
  if (!targetObj || (!targetObj.id && !targetObj.description)) {
    throw new TrialError("INVALID_STRIKE", "3C", "空袭目标缺少编号或说明");
  }
  if (targetObj.location !== undefined && !validGeoPoint(targetObj.location)) {
    throw new TrialError("INVALID_STRIKE", "3C", "空袭目标位置无效");
  }
  return { targetKind, target: targetObj };
}

export function runR1StrikePhase(
  candidate: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  shareIndex: Map<string, FrozenAirShare>,
  constraints: StrikePhaseConstraintsLike = {},
  options: R1StrikeOptions = {},
): StrikePhaseOutcome {
  const rules = options.rules ?? resolveR1Rules(referee).rules;
  const runtime = options.runtime ?? createR1StrikeRuntime();
  const receipts = options.receipts ?? new Map<string, R1OrderReceipt>();
  const receiptSnapshot = new Map(
    [...receipts.entries()].map(([key, value]) => [key, structuredClone(value)]),
  );
  const shareSnapshot = [...shareIndex.values()].map((share) => ({
    share,
    consumed: share.consumed,
    consumedPhase: share.consumedPhase,
    status: share.status,
    executedSorties: share.executedSorties,
    releasedSorties: share.releasedSorties,
  }));
  const working = structuredClone(candidate);
  try {
    const rawStrikes = referee.strikes;
    if (!Array.isArray(rawStrikes)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3C", "3C 缺少独立空袭输入");
    }
    const sorted = rawStrikes
      .map((item) => item as StrikeInput & R1StrikeExtension)
      .sort(
        (a, b) =>
          strikeEffectiveHour(a) - strikeEffectiveHour(b) ||
          String(a.id).localeCompare(String(b.id)),
      );
    const seenIds = new Set<string>();
    const strikesOut: StrikePhaseOutcome["strikes"] = [];
    const consumedShareIds: string[] = [];
    const releasedShareIds: string[] = [];
    const prelistedInterceptions = options.prelistedInterceptions ??
      referee.air.interceptions ??
      [];
    const interceptionById = new Map<string, R1AirDefenseInput>();
    for (const item of prelistedInterceptions) {
      if (!item?.interceptionId || interceptionById.has(item.interceptionId)) {
        throw new TrialError("INVALID_STRIKE", "3C", "防空拦截编号重复或缺失");
      }
      interceptionById.set(item.interceptionId, item);
    }

    for (const strike of sorted) {
      if (!strike.id || seenIds.has(strike.id)) {
        throw new TrialError("DUPLICATE_STRIKE", "3C", "空袭编号重复或缺失");
      }
      seenIds.add(strike.id);
      validateTimeInterval(strike.startHour, strike.endHour, window, "3C");
      const effectiveHour = strikeEffectiveHour(strike);
      assertDecisionTime(strike.startHour, false, constraints, "3C");
      if (!strike.side || !isSide(strike.side)) {
        throw new TrialError("INVALID_STRIKE", "3C", "空袭阵营无效");
      }
      if (strike.theater !== "fulda" && strike.theater !== "northag" && strike.theater !== "south") {
        throw new TrialError("INVALID_STRIKE", "3C", "空袭战区无效");
      }
      const target = validateTarget(working, strike);
      const status = normalizeStatus(strike);
      if (!["completed", "cancelled", "aborted", "in-transit", "in-progress"].includes(status)) {
        throw new TrialError("INVALID_STRIKE", "3C", `空袭状态无效：${status}`);
      }
      if (!Array.isArray(strike.shareIds) || strike.shareIds.length === 0) {
        throw new TrialError("INVALID_STRIKE", "3C", "独立空袭必须引用已分配份额");
      }
      const seenShareIds = new Set<string>();
      let totalShareEffective = 0;
      const shareObjects: FrozenAirShare[] = [];
      for (const shareId of strike.shareIds) {
        if (typeof shareId !== "string" || !shareId.trim() || seenShareIds.has(shareId)) {
          throw new TrialError("DUPLICATE_ALLOCATION", "3C", "空袭份额编号重复或无效", { shareId });
        }
        seenShareIds.add(shareId);
        const share = shareIndex.get(shareId);
        if (!share) {
          throw new TrialError("UNKNOWN_SHARE", "3C", `未知空中份额：${shareId}`, { shareId });
        }
        if (share.mission !== "independent-strike") {
          throw new TrialError(
            "SHARE_MISSION_MISMATCH",
            "3C",
            `空中份额 ${shareId} 任务类型不适用于 3C 独立空袭`,
            { shareId },
          );
        }
        if (share.side !== strike.side) {
          throw new TrialError("INVALID_STRIKE", "3C", "空袭阵营与份额阵营不一致", { shareId });
        }
        if (share.theater !== strike.theater) {
          throw new TrialError("INVALID_STRIKE", "3C", "空袭份额与任务战区不一致", { shareId });
        }
        if (share.consumed) {
          throw new TrialError(
            "DUPLICATE_ALLOCATION",
            "3C",
            `空中份额 ${shareId} 已在 ${share.consumedPhase ?? "3C"} 核销`,
            { shareId, conflictPhase: share.consumedPhase ?? "3C" },
          );
        }
        if (share.status === "released") {
          throw new TrialError("INVALID_STRIKE", "3C", "已释放份额不能再次执行", { shareId });
        }
        if (!Number.isInteger(share.effectiveSorties) || share.effectiveSorties <= 0) {
          throw new TrialError("INVALID_STRIKE", "3C", "空中份额有效架次无效", { shareId });
        }
        totalShareEffective += share.effectiveSorties;
        shareObjects.push(share);
      }

      const executedSorties = flownCount(strike) ?? totalShareEffective;
      const cancelledBeforeStart = strike.cancelledBeforeStart === true ||
        (status === "cancelled" && executedSorties === 0);
      if (executedSorties > totalShareEffective) {
        throw new TrialError("INVALID_STRIKE", "3C", "已出动架次超过份额容量");
      }

      // 份额核销/释放（先记录到临时数组，全部成功后才实际改变）。
      const strikeConsumed: FrozenAirShare[] = [];
      const strikeReleased: FrozenAirShare[] = [];
      const partialShares: Array<{ share: FrozenAirShare; executed: number; released: number }> = [];
      let remainingExecuted = executedSorties;
      for (const share of shareObjects) {
        if (remainingExecuted > 0) assertShareOverlap(share, strike, "3C");
        if (remainingExecuted >= share.effectiveSorties) {
          strikeConsumed.push(share);
          remainingExecuted -= share.effectiveSorties;
        } else if (remainingExecuted > 0) {
          partialShares.push({
            share,
            executed: remainingExecuted,
            released: share.effectiveSorties - remainingExecuted,
          });
          remainingExecuted = 0;
        } else {
          strikeReleased.push(share);
        }
      }
      for (const share of strikeConsumed) {
        share.consumed = true;
        share.consumedPhase = "3C";
        share.status = "executed";
        share.executedSorties = share.effectiveSorties;
        share.releasedSorties = 0;
        consumedShareIds.push(share.shareId);
      }
      for (const item of partialShares) {
        item.share.consumed = true;
        item.share.consumedPhase = "3C";
        item.share.status = "executed";
        item.share.executedSorties = item.executed;
        item.share.releasedSorties = item.released;
        consumedShareIds.push(item.share.shareId);
        runtime.releasedShareIds.push(item.share.shareId);
        releasedShareIds.push(item.share.shareId);
      }
      for (const share of strikeReleased) {
        share.status = "released";
        share.consumed = false;
        share.consumedPhase = null;
        share.executedSorties = 0;
        share.releasedSorties = share.effectiveSorties;
        runtime.releasedShareIds.push(share.shareId);
        releasedShareIds.push(share.shareId);
      }

      if (!cancelledBeforeStart) {
        options.beforeStrike?.(working, strike, effectiveHour);
      }

      const depotTargetId = target.targetDepotId;
      let depotDamageInfo: NonNullable<StrikePhaseOutcome["depotDamages"]>[number] | undefined;
      if (depotTargetId) {
        const prelisted = prelistedInterceptions.filter((item) =>
          item.targetEventId === strike.id ||
          (strike.actionId !== undefined && item.targetActionId === strike.actionId),
        );
        const allRefsForInterception = [
          ...new Set([
            ...(strike.interceptionRefs ?? []),
            ...(strike.interceptionIds ?? []),
            ...prelisted.map((item) => item.interceptionId),
          ]),
        ];
        let fullIntercepted = false;
        for (const interceptionId of allRefsForInterception) {
          const interception = interceptionById.get(interceptionId);
          if (!interception) continue;
          const aircraft = interception.losses?.aircraft ?? 0;
          const full =
            (interception as R1AirDefenseInput & { fullyIntercepted?: boolean }).fullyIntercepted === true ||
            ["full", "all", "intercepted"].includes(
              String((interception as R1AirDefenseInput & { outcome?: string }).outcome ?? "").toLowerCase(),
            ) ||
            (aircraft > 0 && executedSorties > 0 && aircraft >= executedSorties);
          if (full) {
            fullIntercepted = true;
            break;
          }
        }
        const outcomeLower = String(strike.outcome ?? "").toLowerCase();
        const inactiveOutcome = [
          "missed", "miss", "no-damage", "none", "observation", "cancelled", "canceled", "aborted",
        ].includes(outcomeLower);
        const damageInput = strike.damage;
        if (
          !cancelledBeforeStart &&
          executedSorties > 0 &&
          !fullIntercepted &&
          !inactiveOutcome &&
          damageInput &&
          damageInput.status !== "none"
        ) {
          const rawRate =
            damageInput.damageRateBps ??
            damageInput.rateBps ??
            strike.depotDamageRateBps ??
            (damageInput.status === "destroyed" ? 10000 : undefined);
          if (rawRate === undefined || !Number.isInteger(rawRate) || rawRate < 0 || rawRate > 10000) {
            if (rawRate === undefined) {
              throw new TrialError("NEEDS_RULING", "3C", `空袭 ${strike.id} 命中仓库缺少损毁率`, {
                missing: [`strikes.${strike.id}.damage.damageRateBps`],
              });
            }
            throw new TrialError("INVALID_RULING", "3C", `空袭 ${strike.id} 仓库损毁率无效`, {
              details: { strikeId: strike.id, rawRate },
            });
          }
          if (rawRate > 0) {
            const event: PreparedReforgerEvent = {
              eventId: `depot-damage:${strike.id}`,
              type: "depotDamage",
              side: strike.side,
              depotId: depotTargetId,
              effectiveHour,
              sourceRef: `strike:${strike.id}`,
              eventKind: "strike",
              ...(strike.actionId ? { actionId: strike.actionId } : {}),
              ...(strike.basis ? { basis: strike.basis } : {}),
              ...(strike.rulingVersion !== undefined ? { rulingVersion: strike.rulingVersion } : {}),
              damageRateBps: rawRate,
              phase: "3C",
              origin: "strike",
            };
            let destroyed: number | undefined;
            if (working.reforger && !working.reforger.appliedEvents[event.eventId]) {
              const applied = applyPreparedEvent(working, event, { refreshSegments: true });
              if (applied.record && applied.record.type === "depotDamage") {
                destroyed = applied.record.totals.destroyed;
              }
            }
            depotDamageInfo = {
              strikeId: strike.id,
              eventId: event.eventId,
              depotId: depotTargetId,
              damageRateBps: rawRate,
              status: damageInput.status,
              ...(destroyed !== undefined ? { destroyed } : {}),
            };
            runtime.depotDamages.push(depotDamageInfo);
          }
        }
      }

      let facilityDamage: FacilityDamage | undefined;
      const damageInput = strike.damage;
      if (
        !cancelledBeforeStart &&
        executedSorties > 0 &&
        damageInput &&
        damageInput.status !== "none" &&
        (damageInput.status === "damaged" || damageInput.status === "destroyed")
      ) {
        const base = target.targetAirbaseId ?? target.target?.airbaseId;
        if (typeof base === "string" && base && working.airbases[base]) {
          const repairHours =
            damageInput.status === "destroyed"
              ? damageInput.repairHours ?? 0
              : damageHours(
                  {
                    ...(damageInput.repairHours !== undefined
                      ? { repairHours: damageInput.repairHours }
                      : {}),
                    ...(damageInput.severity ?? strike.severity
                      ? { severity: damageInput.severity ?? strike.severity }
                      : {}),
                  },
                  rules,
                  strike.id,
                  "damage",
                );
          if (!Number.isFinite(repairHours) || repairHours < 0) {
            throw new TrialError("INVALID_STRIKE", "3C", "空袭设施修复工时无效");
          }
          facilityDamage = {
            airbaseId: base,
            status: damageInput.status,
            repairHours,
            strikeId: strike.id,
            eventId: strike.id,
            source: "strike",
            ...(damageInput.status === "damaged" && (damageInput.severity ?? strike.severity)
              ? { severity: damageInput.severity ?? strike.severity }
              : {}),
            ...(strike.basis ? { basis: strike.basis } : {}),
          };
          runtime.facilityDamages.push(facilityDamage);
        } else if (target.targetKind !== "airbase") {
          // 其他剧本目标不虚构机场损伤，仅保留任务结果。
        } else {
          throw new TrialError("UNKNOWN_AIRBASE", "3C", "空袭目标机场不存在");
        }
      }

      // 单位/装备损失：若时间轴钩子已应用则跳过，否则在此应用。
      if (!cancelledBeforeStart) {
        applyStrikeUnitEffects(
          working,
          referee,
          rules,
          runtime,
          strike,
          effectiveHour,
        );
      }

      // 防空拦截核销（取消任务跳过；同一拦截只登记一次）。
      const interceptionRefs = [
        ...(strike.interceptionRefs ?? []),
        ...(strike.interceptionIds ?? []),
      ];
      const autoInterceptions = prelistedInterceptions
        .filter(
          (item) =>
            item.targetEventId === strike.id ||
            (strike.actionId && item.targetActionId === strike.actionId),
        )
        .map((item) => item.interceptionId);
      const allRefs = [...new Set([...interceptionRefs, ...autoInterceptions])];
      for (const interceptionId of allRefs) {
        const interception = interceptionById.get(interceptionId);
        if (!interception) {
          throw new TrialError("INVALID_STRIKE", "3C", `未知防空拦截：${interceptionId}`);
        }
        if (cancelledBeforeStart || executedSorties === 0) continue;
        if (runtime.appliedInterceptions.has(interceptionId)) continue;
        const losses = interception.losses;
        if (losses && ((losses.aircraft ?? 0) > 0 || (losses.parkedAircraft ?? 0) > 0 || losses.facility)) {
          if (!interception.basis?.trim()) {
            throw new TrialError("NEEDS_RULING", "3C", `拦截 ${interceptionId} 缺少损失依据`, {
              missing: [`interceptions.${interceptionId}.basis`],
            });
          }
        }
        if (losses) {
          const aircraft = losses.aircraft ?? 0;
          const parked = losses.parkedAircraft ?? 0;
          if (!Number.isInteger(aircraft) || aircraft < 0 || !Number.isInteger(parked) || parked < 0) {
            throw new TrialError("INVALID_STRIKE", "3C", "拦截损失数量无效");
          }
          if (aircraft > 0) {
            runtime.airLosses.push({
              interceptionId,
              strikeId: strike.id,
              side: interception.side,
              aircraft,
              altitude: interception.altitude,
              basis: interception.basis,
            });
          }
          if (parked > 0) {
            runtime.parkedLosses.push({
              interceptionId,
              strikeId: strike.id,
              side: interception.side,
              parkedAircraft: parked,
              basis: interception.basis,
            });
          }
          if (losses.facility && losses.facility.status !== "none") {
            const facility = losses.facility;
            if (!working.airbases[facility.airbaseId]) {
              throw new TrialError("UNKNOWN_AIRBASE", "3C", "拦截设施损伤目标不存在");
            }
            const hours =
              facility.status === "destroyed"
                ? facility.repairHours ?? 0
                : damageHours(
                    {
                      ...(facility.repairHours !== undefined
                        ? { repairHours: facility.repairHours }
                        : {}),
                      ...(facility.severity ? { severity: facility.severity } : {}),
                    },
                    rules,
                    interceptionId,
                    "facility",
                  );
            runtime.facilityDamages.push({
              airbaseId: facility.airbaseId,
              status: facility.status === "destroyed" ? "destroyed" : "damaged",
              repairHours: hours,
              strikeId: interceptionId,
              eventId: interceptionId,
              source: "interception",
              ...(facility.severity ? { severity: facility.severity } : {}),
              ...(interception.basis ? { basis: interception.basis } : {}),
            });
          }
        }
        runtime.appliedInterceptions.add(interceptionId);
        runtime.interceptionsApplied.push({
          interceptionId,
          side: interception.side,
          ...(interception.altitude ? { altitude: interception.altitude } : {}),
          ...(interception.targetEventId ? { targetEventId: interception.targetEventId } : {}),
          ...(aircraftRecord(losses) ? { aircraft: losses?.aircraft ?? 0 } : {}),
          ...(losses?.parkedAircraft !== undefined
            ? { parkedAircraft: losses.parkedAircraft }
            : {}),
          ...(losses?.facility ? { facility: structuredClone(losses.facility) } : {}),
          ...(interception.basis ? { basis: interception.basis } : {}),
          ...(interception.rulingId ? { rulingId: interception.rulingId } : {}),
        });
      }

      const reports = executedSorties > 0 ? strike.reports ?? [] : [];
      for (const rawDraft of reports as ReportDraft[]) {
        try {
          const report = applyReport(
            working,
            rawDraft,
            rawDraft.source ?? { type: "strike", phase: "3C", strikeId: strike.id },
          );
          runtime.reportsApplied.push(report.id);
        } catch (error) {
          if (error instanceof IntelligenceError) {
            throw new TrialError("INVALID_REFEREE_INPUT", "3C", "3C 战果报告无效");
          }
          throw error;
        }
      }

      const strikeRecord: StrikePhaseOutcome["strikes"][number] = {
        id: strike.id,
        theater: strike.theater,
        side: strike.side,
        ...(target.targetAirbaseId ? { targetAirbaseId: target.targetAirbaseId } : {}),
        ...(target.targetDepotId ? { targetDepotId: target.targetDepotId } : {}),
        ...(depotDamageInfo ? { depotDamage: { ...depotDamageInfo } } : {}),
        shareIds: [...strike.shareIds],
        startHour: strike.startHour,
        endHour: strike.endHour,
        effectiveSorties: executedSorties,
        status,
        ...(strike.outcome !== undefined ? { outcome: strike.outcome } : {}),
        flownSorties: executedSorties,
        releasedSorties: totalShareEffective - executedSorties,
        targetKind: target.targetKind,
        ...(target.target ? { target: target.target } : {}),
        ...(strike.basis ? { basis: strike.basis } : {}),
        ...(allRefs.length > 0 ? { interceptionRefs: allRefs } : {}),
        ...(strike.actionId ? { actionId: strike.actionId } : {}),
        ...(facilityDamage ? { damage: { status: facilityDamage.status, repairHours: facilityDamage.repairHours, ...(facilityDamage.severity ? { severity: facilityDamage.severity } : {}) } } : {}),
      };
      strikesOut.push(strikeRecord);

      if (strike.actionId) {
        const receipt = receipts.get(strike.actionId);
        if (receipt) {
          const eventId = `strike:${strike.id}`;
          if (!receipt.eventIds.includes(eventId)) receipt.eventIds.push(eventId);
          if (cancelledBeforeStart) {
            receipt.status = "not-executed";
            receipt.reason = "cancelled";
          } else if (status === "in-transit" || status === "in-progress") {
            receipt.status = "in-progress";
          } else if (status === "aborted" || status === "cancelled" || executedSorties < totalShareEffective) {
            receipt.status = executedSorties > 0 ? "partial" : "not-executed";
            receipt.reason = status === "aborted" ? "aborted" : receipt.reason;
          } else {
            receipt.status = "executed";
          }
          receipt.actualSorties = {
            ...(receipt.actualSorties ?? {}),
            [strike.id]: executedSorties,
          };
        }
      }
    }

    Object.assign(candidate, working);
    return {
      window: { ...window },
      strikes: strikesOut,
      consumedShareIds,
      releasedShareIds: [...new Set(releasedShareIds)],
      facilityDamages: runtime.facilityDamages.map((item) => ({ ...item })),
      reportsApplied: [...runtime.reportsApplied],
      interceptions: runtime.interceptionsApplied.map((item) => ({ ...item })),
      airLosses: runtime.airLosses.map((item) => ({ ...item })),
      parkedLosses: runtime.parkedLosses.map((item) => ({ ...item })),
      unitLosses: runtime.unitLosses.map((item) => ({
        ...item,
        ...(item.equipment ? { equipment: { ...item.equipment } } : {}),
      })),
      depotDamages: runtime.depotDamages.map((item) => ({ ...item })),
    };
  } catch (error) {
    for (const snapshot of shareSnapshot) {
      snapshot.share.consumed = snapshot.consumed;
      snapshot.share.consumedPhase = snapshot.consumedPhase;
      snapshot.share.status = snapshot.status;
      snapshot.share.executedSorties = snapshot.executedSorties;
      snapshot.share.releasedSorties = snapshot.releasedSorties;
    }
    for (const [key, value] of receiptSnapshot) receipts.set(key, value);
    throw error;
  }
}

function aircraftRecord(losses: R1AirDefenseInput["losses"] | undefined): boolean {
  return !!losses && (losses.aircraft !== undefined || losses.parkedAircraft !== undefined);
}

export interface StrikePhaseConstraintsLike {
  decisionEffectiveHour?: number;
}
