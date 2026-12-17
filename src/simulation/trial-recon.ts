import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/index.js";
import { digestOf } from "../storage/digest.js";
import {
  reconConstraintsFromOngoing,
  reconConstraintsFromPublication,
  verifyReconPublication,
} from "../reconnaissance/index.js";
import type { ReconPublication, ReconTrialConstraints } from "../reconnaissance/index.js";
import { TrialError } from "./errors.js";

export function resolveTrialRecon(
  openingState: CampaignState,
  frozenOrders: FrozenOrders,
  openingHour: number,
  publication: ReconPublication | undefined,
  explicitConstraints: ReconTrialConstraints | undefined,
): { working: CampaignState; constraints: ReconTrialConstraints | undefined } {
  const campaignId = openingState.campaignId;
  if (publication) {
    try {
      verifyReconPublication(publication);
    } catch {
      throw new TrialError(
        "RECON_VERSION_MISMATCH",
        "summary",
        "前置侦察发布签名无效或已被修改",
      );
    }
    if (
      publication.result.campaignId !== campaignId ||
      publication.result.openingHour !== openingHour ||
      publication.result.closingHour !== openingHour + 4 ||
      publication.result.openingDigest !== digestOf(openingState)
    ) {
      throw new TrialError(
        "RECON_VERSION_MISMATCH",
        "summary",
        "前置侦察发布与正式期初不一致",
      );
    }
    if (frozenOrders.reconDigest !== publication.signature.digest) {
      throw new TrialError(
        "RECON_VERSION_MISMATCH",
        "summary",
        "正式命令未绑定当前侦察发布版本",
      );
    }
    if (publication.result.stateAfter.hour !== openingHour) {
      throw new TrialError(
        "RECON_VERSION_MISMATCH",
        "summary",
        "侦察发布状态时钟未保持本轮期初",
      );
    }
  } else if (frozenOrders.reconDigest) {
    throw new TrialError(
      "RECON_VERSION_MISMATCH",
      "summary",
      "正式命令绑定了未提供的侦察发布版本",
    );
  }
  return {
    working: cloneCampaignState(
      publication ? publication.result.stateAfter : openingState,
    ),
    constraints: publication
      ? reconConstraintsFromPublication(publication)
      : explicitConstraints ?? reconConstraintsFromOngoing(openingState),
  };
}
