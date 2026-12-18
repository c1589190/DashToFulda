import type { CampaignState } from "../model/campaign.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import type { WorkStore } from "./store.js";
import type { RoundWorkFile } from "./work-types.js";
import { loadOfficialState } from "./core.js";

export interface IntelStateDeps {
  saveDir: string;
  store: WorkStore;
}

/**
 * 读取某席位查询时点的状态：本轮已发布侦察节点在正式提交前保存在独立节点，
 * 查询与引用校验都必须读取它，不能只看正式期初快照。
 */
export function loadStateAtTime(
  deps: IntelStateDeps,
  atHour: number,
  roundHint?: RoundWorkFile | null,
): CampaignState {
  const official = loadOfficialState(deps.saveDir);
  const officialHour = official.hour;
  const tryRound = (round: RoundWorkFile): CampaignState | undefined => {
    if (!round.reconPublication) return undefined;
    if (atHour < round.openingHour || atHour > round.targetHour) return undefined;
    if (atHour >= round.targetHour && officialHour >= round.targetHour) return undefined;
    const published = loadPublishedRecon(deps.saveDir, round.openingHour);
    if (!published || published.publication.signature.digest !== round.reconPublication.digest) {
      return undefined;
    }
    return published.publication.result.stateAfter;
  };
  if (roundHint) {
    const state = tryRound(roundHint);
    if (state) return state;
  }
  for (const hour of deps.store.listRoundHours().reverse()) {
    if (hour > atHour) continue;
    if (roundHint && hour === roundHint.openingHour) continue;
    const round = deps.store.readRound(hour);
    if (!round) continue;
    const state = tryRound(round);
    if (state) return state;
  }
  return official;
}

export function loadStateForRoundTime(
  deps: IntelStateDeps,
  round: RoundWorkFile,
  atHour: number,
): CampaignState {
  return loadStateAtTime(deps, atHour, round);
}

export function currentRoundForHour(
  store: WorkStore,
  officialHour: number,
  requestedOpeningHour?: number,
): RoundWorkFile | null {
  if (requestedOpeningHour !== undefined) return store.readRound(requestedOpeningHour);
  const exact = store.readRound(officialHour);
  if (exact) return exact;
  const latest = store
    .listRoundHours()
    .reverse()
    .map((hour) => store.readRound(hour))
    .find((round) => round?.phase === "published" && round.targetHour === officialHour);
  return latest ?? null;
}
