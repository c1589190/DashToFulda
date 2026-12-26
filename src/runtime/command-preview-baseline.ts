import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import {
  loadPublishedCampaign,
  loadPublishedChain,
} from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { RuntimeError } from "./errors.js";
import type { ServiceDeps } from "./core.js";
import type { RoundWorkFile } from "./work-types.js";

export interface PreviewBaseline {
  state: CampaignState;
  openingHour: number;
  source: "current" | "opening" | "history";
  rulesVersion: string;
  rulesDigest: string;
}

function rulesFields(state: CampaignState) {
  if (state.combatRules) return { rulesVersion: state.combatRules.version, rulesDigest: state.combatRules.digest };
  const rulesVersion = state.r1?.rulesVersion ?? "R1";
  const rulesDigest = state.r1?.rulesDigest ?? rulesVersion;
  return { rulesVersion, rulesDigest };
}

/**
 * 预演基线必须来自指定回合的已发布期初节点，不能把当前盘面当作历史期初。
 */
export function loadPreviewBaseline(deps: ServiceDeps, round: RoundWorkFile): PreviewBaseline {
  let current: CampaignState;
  try {
    current = loadPublishedCampaign(deps.saveDir, { log: false }).state;
  } catch {
    throw new RuntimeError("PREVIEW_BASELINE_UNAVAILABLE", "无法读取当前正式盘面作为预演基线");
  }
  if (current.campaignId !== round.campaignId) {
    throw new RuntimeError("PREVIEW_BASELINE_UNAVAILABLE", "预演回合与正式战局不一致");
  }
  if (round.openingHour === current.hour) {
    return {
      state: cloneCampaignState(current),
      openingHour: round.openingHour,
      source: "current",
      ...rulesFields(current),
    };
  }
  let chain: ReturnType<typeof loadPublishedChain>;
  try {
    chain = loadPublishedChain(deps.saveDir);
  } catch {
    throw new RuntimeError("PREVIEW_BASELINE_UNAVAILABLE", "历史回合缺少可验证的正式期初节点");
  }
  const historyIndex = chain.rounds.findIndex(
    (item) => item.history.openingHour === round.openingHour,
  );
  if (historyIndex >= 0) {
    const history = chain.rounds[historyIndex]!.history;
    const baseline =
      historyIndex === 0
        ? cloneCampaignState(chain.openingState)
        : cloneCampaignState(chain.rounds[historyIndex - 1]!.history.stateAfter);
    if (
      baseline.hour !== round.openingHour ||
      digestOf(baseline) !== history.openingDigest
    ) {
      throw new RuntimeError("PREVIEW_BASELINE_UNAVAILABLE", "历史期初节点摘要不匹配，禁止实时重算");
    }
    return {
      state: baseline,
      openingHour: round.openingHour,
      source: historyIndex === 0 ? "opening" : "history",
      ...rulesFields(baseline),
    };
  }
  if (round.openingHour === 0) {
    const baseline = cloneCampaignState(chain.openingState);
    if (baseline.hour === 0) {
      return {
        state: baseline,
        openingHour: 0,
        source: "opening",
        ...rulesFields(baseline),
      };
    }
  }
  throw new RuntimeError("PREVIEW_BASELINE_UNAVAILABLE", "历史期初依据缺失，禁止套用当前盘面重算", {
    openingHour: round.openingHour,
  });
}
