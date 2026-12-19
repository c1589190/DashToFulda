import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { activeTheaters, isSide } from "../model/types.js";
import { TrialError } from "./errors.js";
import { freezeOpeningCoefficients } from "./facilities.js";
import type {
  AirInput,
  AirPhaseOutcome,
  AirShare,
  AirSuperiority,
  FrozenAirShare,
  MissionType,
  RefereeInput,
  Theater,
  TimeWindow,
} from "./types.js";

const SUPERIORITY: readonly AirSuperiority[] = ["red", "blue", "contested"];
const MISSIONS: readonly MissionType[] = ["cap", "close-support", "independent-strike"];

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export interface AirPhaseConstraints {
  reconConsumedEffectiveSorties?: Partial<Record<Side, number>>;
  reconShareIds?: string[];
}

export function runAirPhase(
  referee: RefereeInput,
  state: CampaignState,
  window: TimeWindow,
  constraints: AirPhaseConstraints = {},
): AirPhaseOutcome {
  const air = (referee as Partial<RefereeInput>).air as Partial<AirInput> | undefined;
  if (!air || typeof air !== "object" || !air.adjudication || typeof air.adjudication !== "object") {
    throw new TrialError(
      "MISSING_AIR_ADJUDICATION",
      "3A",
      "缺少显式空中裁定，不能静默套用空闲规则",
    );
  }
  const adjudication = air.adjudication;
  const THEATERS: readonly Theater[] = activeTheaters(state.formations);
  if (
    !adjudication.superiority ||
    !adjudication.availableSorties ||
    !Array.isArray(air.shares)
  ) {
    throw new TrialError(
      "MISSING_AIR_ADJUDICATION",
      "3A",
      "空中裁定必须完整提供制空结果、可用架次与份额",
    );
  }
  for (const theater of THEATERS) {
    const status = adjudication.superiority[theater];
    if (theater === 'south' && status === undefined && !air.shares.some(s => s.theater === theater)) continue;
    if (!status || !SUPERIORITY.includes(status)) {
      throw new TrialError(
        "MISSING_AIR_ADJUDICATION",
        "3A",
        `缺少 ${theater} 战区制空裁定`,
      );
    }
  }
  const availableSorties: Record<Side, number> = { red: 0, blue: 0 };
  for (const side of ["red", "blue"] as const) {
    const value = adjudication.availableSorties[side];
    if (!isNonNegativeInteger(value)) {
      throw new TrialError(
        "MISSING_AIR_ADJUDICATION",
        "3A",
        `缺少 ${side} 可用架次裁定`,
      );
    }
    availableSorties[side] = value;
  }

  const openingCoefficients = freezeOpeningCoefficients(state.airbases);
  const reconConsumedSorties: Record<Side, number> = {
    red: constraints.reconConsumedEffectiveSorties?.red ?? 0,
    blue: constraints.reconConsumedEffectiveSorties?.blue ?? 0,
  };
  const openingAvailableSorties: Record<Side, number> = {
    red: availableSorties.red,
    blue: availableSorties.blue,
  };
  const reconShareIds = new Set(constraints.reconShareIds ?? []);
  for (const side of ["red", "blue"] as const) {
    if (!isNonNegativeInteger(reconConsumedSorties[side])) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "侦察已消耗架次无效");
    }
    if (reconConsumedSorties[side] > availableSorties[side]) {
      throw new TrialError("SORTIE_CAPACITY_EXCEEDED", "3A", "侦察已消耗架次超过可用资源");
    }
    availableSorties[side] -= reconConsumedSorties[side];
  }
  const seen = new Set<string>();
  const shares: FrozenAirShare[] = [];
  const allocated: Record<Side, number> = { red: 0, blue: 0 };

  for (const raw of air.shares) {
    const share = raw as Partial<AirShare>;
    if (!share.shareId || typeof share.shareId !== "string") {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额缺少编号");
    }
    if (seen.has(share.shareId)) {
      throw new TrialError("DUPLICATE_SHARE_ID", "3A", `空中份额编号重复：${share.shareId}`, {
        shareId: share.shareId,
      });
    }
    if (reconShareIds.has(share.shareId)) {
      throw new TrialError(
        "DUPLICATE_ALLOCATION",
        "3A",
        `空中份额 ${share.shareId} 已在前置侦察核销`,
        { shareId: share.shareId, conflictPhase: "recon" },
      );
    }
    seen.add(share.shareId);
    if (typeof share.side !== "string" || !isSide(share.side)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额阵营无效", {
        shareId: share.shareId,
      });
    }
    if (!share.theater || !THEATERS.includes(share.theater)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额战区无效", {
        shareId: share.shareId,
      });
    }
    if (!share.mission || !MISSIONS.includes(share.mission)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额任务类型无效", {
        shareId: share.shareId,
      });
    }
    if (!isNonNegativeInteger(share.sorties) || share.sorties <= 0) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额架次必须为正整数", {
        shareId: share.shareId,
      });
    }
    const base = share.baseId ? state.airbases[share.baseId] : undefined;
    if (!base) {
      throw new TrialError("UNKNOWN_AIRBASE", "3A", "空中份额所属机场不存在", {
        shareId: share.shareId,
      });
    }
    if (base.side !== share.side) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3A", "空中份额阵营与机场不一致", {
        shareId: share.shareId,
      });
    }
    const coefficient = openingCoefficients[base.id] ?? 0;
    const effectiveSorties = Math.floor(share.sorties * coefficient);
    allocated[share.side] += effectiveSorties;
    shares.push({
      shareId: share.shareId,
      side: share.side,
      theater: share.theater,
      mission: share.mission,
      sorties: share.sorties,
      baseId: base.id,
      coefficient,
      effectiveSorties,
      consumed: false,
      consumedPhase: null,
    });
  }

  for (const side of ["red", "blue"] as const) {
    if (allocated[side] > availableSorties[side]) {
      throw new TrialError(
        "SORTIE_CAPACITY_EXCEEDED",
        "3A",
        `${side} 分配的架次超过可用资源`,
      );
    }
  }

  return {
    window: { ...window },
    superiority: {
      fulda: adjudication.superiority.fulda,
      northag: adjudication.superiority.northag,
      ...(THEATERS.includes('south') ? { south: adjudication.superiority.south ?? 'contested' } : {}),
    },
    openingCoefficients,
    availableSorties,
    allocatedEffectiveSorties: allocated,
    balance: {
      red: availableSorties.red - allocated.red,
      blue: availableSorties.blue - allocated.blue,
    },
    shares,
    openingAvailableSorties,
    reconConsumedSorties,
    reconShareIds: [...reconShareIds],
  };
}



export * from "./r1-air-phase.js";
