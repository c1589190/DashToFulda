import type { Logger } from "../logging/logger.js";
import { digestOf } from "../storage/digest.js";
import { SigningError } from "../storage/errors.js";
import type { CampaignState } from "../model/campaign.js";
import { assertCombatPublishable } from "./combat-selection.js";
import type {
  PhaseOutcomeByPhase,
  TimeWindow,
  TrialEvent,
  TrialPhase,
  TrialResult,
} from "./types.js";

export interface GmSigner {
  id: string;
  role: string;
}

export interface GmSignature {
  signerId: string;
  role: "gm";
  trialId: string;
  campaignId: string;
  openingHour: number;
  digest: string;
  signedAt: string;
}

export const EMPTY_SIGNATURE_DIGEST = "";

/**
 * 稳定摘要覆盖期初、冻结原令、裁判输入、三阶段结果与候选盘面；
 * 明确排除试算编号、阶段耗时和签署时间等诊断/运行标识。
 */
export interface DigestableTrial {
  campaignId: string;
  openingHour: number;
  closingHour: number;
  window: TimeWindow;
  openingDigest: string;
  ordersDigest: string;
  refereeDigest: string;
  reconDigest?: string;
  phases: ReadonlyArray<{
    phase: TrialPhase;
    window: TimeWindow;
    outcome: PhaseOutcomeByPhase[TrialPhase];
  }>;
  candidateState: CampaignState;
  combatAdjudication?: TrialResult["combatAdjudication"];
  events: TrialEvent[];
  rulesVersion?: string;
  rulesDigest?: string;
  r1?: import("./r1-types.js").R1TrialSummary;
  r2?: TrialResult["r2"];
}

export function computeResultDigest(result: DigestableTrial): string {
  const phases = result.phases.map((phase) => ({
    phase: phase.phase,
    window: phase.window,
    outcome: phase.outcome,
  }));
  return digestOf({
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    closingHour: result.closingHour,
    window: result.window,
    openingDigest: result.openingDigest,
    ordersDigest: result.ordersDigest,
    refereeDigest: result.refereeDigest,
    ...(result.reconDigest ? { reconDigest: result.reconDigest } : {}),
    phases,
    candidateState: result.candidateState,
    ...(result.combatAdjudication ? { combatAdjudication: result.combatAdjudication } : {}),
    events: result.events,
    ...(result.rulesVersion ? { rulesVersion: result.rulesVersion } : {}),
    ...(result.rulesDigest ? { rulesDigest: result.rulesDigest } : {}),
    ...(result.r1 ? { r1: result.r1 } : {}),
    ...(result.r2 ? { r2: result.r2 } : {}),
  });
}

const verifiedR2 = new WeakMap<TrialResult, string>();
export function markVerifiedR2Trial(result: TrialResult): void {
  verifiedR2.set(result, computeResultDigest(result));
}

export function signTrial(
  result: TrialResult,
  signer: GmSigner,
  now: () => string = () => new Date().toISOString(),
  logger?: Logger,
): GmSignature {
  if (signer.role !== "gm" || !signer.id || (result.rulesVersion === "R2" && signer.id === "gm-synthetic")) {
    const error = new SigningError("ONLY_GM_CAN_SIGN", "只有 GM 可以签署试算版本");
    logger?.warn("trial.sign_rejected", {
      operation: "sign",
      result: "rejected",
      campaignId: result.campaignId,
      gameHour: result.openingHour,
      trialId: result.trialId,
      errorCode: error.code,
      counts: { officialStateChanged: false },
    });
    throw error;
  }
  assertCombatPublishable(result);
  if (result.rulesVersion === "R2" && verifiedR2.get(result) !== computeResultDigest(result)) {
    throw new SigningError("SIGNATURE_DIGEST_MISMATCH", "R2 候选未以独立期初及已锁定骰稿复核");
  }
  const signature: GmSignature = {
    signerId: signer.id,
    role: "gm",
    trialId: result.trialId,
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    digest: computeResultDigest(result),
    signedAt: now(),
  };
  logger?.info("trial.signed", {
    operation: "sign",
    result: "ok",
    campaignId: result.campaignId,
    gameHour: result.openingHour,
    trialId: result.trialId,
    counts: { signed: 1 },
  });
  return signature;
}

export function verifySignature(result: TrialResult, signature: GmSignature): void {
  if (!signature) {
    throw new SigningError("MISSING_SIGNATURE", "缺少 GM 签署");
  }
  if (signature.role !== "gm" || !signature.signerId) {
    throw new SigningError("ONLY_GM_CAN_SIGN", "签署人不具备 GM 权限");
  }
  if (
    signature.campaignId !== result.campaignId ||
    signature.openingHour !== result.openingHour
  ) {
    throw new SigningError("SIGNATURE_SCOPE_MISMATCH", "签署范围与试算版本不一致");
  }
  const expected = computeResultDigest(result);
  if (signature.digest !== expected) {
    throw new SigningError(
      "SIGNATURE_DIGEST_MISMATCH",
      "试算摘要已改变，旧签署不能授权新结果",
    );
  }
}
