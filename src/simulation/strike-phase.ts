import type { CampaignState } from "../model/campaign.js";
import { isSide } from "../model/types.js";
import { TrialError } from "./errors.js";
import { assertWithinWindow } from "./ground-phase.js";
import { assertDecisionTime } from "./phase-constraints.js";
import { applyReport } from "../intelligence/operations.js";
import { IntelligenceError } from "../intelligence/types.js";
import type {
  FacilityDamage,
  FrozenAirShare,
  RefereeInput,
  StrikeInput,
  StrikePhaseOutcome,
  TimeWindow,
} from "./types.js";

function consumeStrikeShare(
  shareId: string,
  shareIndex: Map<string, FrozenAirShare>,
): FrozenAirShare {
  const share = shareIndex.get(shareId);
  if (!share) {
    throw new TrialError("UNKNOWN_SHARE", "3C", `未知空中份额：${shareId}`, { shareId });
  }
  if (share.consumed) {
    throw new TrialError(
      "DUPLICATE_ALLOCATION",
      "3C",
      `空中份额 ${shareId} 已在 ${share.consumedPhase ?? "3C"} 核销`,
      { shareId, conflictPhase: share.consumedPhase ?? "3C" },
    );
  }
  if (share.mission !== "independent-strike") {
    throw new TrialError(
      "SHARE_MISSION_MISMATCH",
      "3C",
      `空中份额 ${shareId} 任务类型不适用于 3C 独立空袭`,
      { shareId },
    );
  }
  share.consumed = true;
  share.consumedPhase = "3C";
  return share;
}

export interface StrikePhaseConstraints {
  decisionEffectiveHour?: number;
}

export function runStrikePhase(
  state: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  shareIndex: Map<string, FrozenAirShare>,
  constraints: StrikePhaseConstraints = {},
): StrikePhaseOutcome {
  const rawStrikes = (referee as Partial<RefereeInput>).strikes;
  if (!Array.isArray(rawStrikes)) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3C", "3C 缺少独立空袭输入");
  }
  const strikeIds = new Set<string>();
  const strikesOut: StrikePhaseOutcome["strikes"] = [];
  const facilityDamages: FacilityDamage[] = [];
  const consumedShareIds: string[] = [];
  const reportsApplied: string[] = [];

  for (const raw of rawStrikes) {
    const strike = raw as Partial<StrikeInput>;
    if (!strike.id || strikeIds.has(strike.id)) {
      throw new TrialError("DUPLICATE_STRIKE", "3C", "空袭编号重复或缺失");
    }
    strikeIds.add(strike.id);
    assertWithinWindow(strike.startHour, strike.endHour, window, "3C");
    assertDecisionTime(
      strike.startHour as number,
      strike.alreadyInProgress === true || strike.ongoing === true,
      constraints,
      "3C",
    );
    if (!strike.side || !isSide(strike.side)) {
      throw new TrialError("INVALID_STRIKE", "3C", "空袭阵营无效");
    }
    if (strike.theater !== "fulda" && strike.theater !== "northag" && strike.theater !== "south") {
      throw new TrialError("INVALID_STRIKE", "3C", "空袭战区无效");
    }
    if (!strike.targetAirbaseId || !state.airbases[strike.targetAirbaseId]) {
      throw new TrialError("UNKNOWN_AIRBASE", "3C", "空袭目标机场不存在");
    }
    if (!Array.isArray(strike.shareIds) || strike.shareIds.length === 0) {
      throw new TrialError("INVALID_STRIKE", "3C", "独立空袭必须引用已分配份额");
    }
    if (
      !strike.damage ||
      !["damaged", "destroyed"].includes(strike.damage.status) ||
      typeof strike.damage.repairHours !== "number" ||
      !Number.isFinite(strike.damage.repairHours) ||
      strike.damage.repairHours < 0
    ) {
      throw new TrialError("INVALID_STRIKE", "3C", "空袭设施损伤参数无效");
    }
    let effectiveSorties = 0;
    for (const shareId of strike.shareIds) {
      const share = consumeStrikeShare(shareId, shareIndex);
      effectiveSorties += share.effectiveSorties;
      consumedShareIds.push(shareId);
    }
    const targetId = strike.targetAirbaseId as string;
    facilityDamages.push({
      airbaseId: targetId,
      status: strike.damage.status as "damaged" | "destroyed",
      repairHours: strike.damage.repairHours,
      strikeId: strike.id,
    });
    strikesOut.push({
      id: strike.id,
      theater: strike.theater as StrikeInput["theater"],
      side: strike.side,
      targetAirbaseId: targetId,
      shareIds: [...strike.shareIds],
      startHour: strike.startHour as number,
      endHour: strike.endHour as number,
      effectiveSorties,
    });
    for (const draft of strike.reports ?? []) {
      const source = draft.source ?? {
        type: "strike" as const,
        phase: "3C",
        strikeId: strike.id,
      };
      try {
        const report = applyReport(state, draft, source);
        reportsApplied.push(report.id);
      } catch (error) {
        if (error instanceof IntelligenceError) {
          throw new TrialError("INVALID_REFEREE_INPUT", "3C", "3C 战果报告无效");
        }
        throw error;
      }
    }
  }

  return {
    window: { ...window },
    strikes: strikesOut,
    consumedShareIds,
    facilityDamages,
    ...(reportsApplied.length > 0 ? { reportsApplied } : {}),
  };
}

export * from "./r1-strike.js";
