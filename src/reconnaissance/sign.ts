import type { Logger } from "../logging/logger.js";
import { digestOf } from "../storage/digest.js";
import type {
  FrozenReconOrders,
  ReconDeliveryLog,
  ReconPublication,
  ReconRefereeInput,
  ReconResult,
  ReconRules,
  ReconSignature,
} from "./types.js";
import { ReconError } from "./types.js";

export interface ReconSigner {
  id: string;
  role: string;
}

export function computeReconDigest(result: ReconResult): string {
  return digestOf({
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    closingHour: result.closingHour,
    deadlineHour: result.deadlineHour,
    decisionEffectiveHour: result.decisionEffectiveHour,
    openingDigest: result.openingDigest,
    reconOrdersDigest: result.reconOrdersDigest,
    refereeDigest: result.refereeDigest,
    rulesDigest: result.rulesDigest,
    tasks: result.tasks,
    naturalObservations: result.naturalObservations,
    resourceSummary: result.resourceSummary,
    deliveries: result.deliveries,
    events: result.events,
    stateAfter: result.stateAfter,
  });
}

export function computeReconRequestDigest(input: {
  campaignId: string;
  openingHour: number;
  openingDigest: string;
  frozenRecon: FrozenReconOrders;
  referee: ReconRefereeInput;
  rules?: ReconRules;
}): string {
  return digestOf({
    campaignId: input.campaignId,
    openingHour: input.openingHour,
    openingDigest: input.openingDigest,
    frozenDigest: input.frozenRecon.digest,
    refereeDigest: digestOf(input.referee),
    rules: input.rules ?? input.referee.rules ?? {},
  });
}

export function signReconResult(
  result: ReconResult,
  signer: ReconSigner,
  now: () => string = () => new Date().toISOString(),
  logger?: Logger,
): ReconSignature {
  if (signer.role !== "gm" || !signer.id) {
    const error = new ReconError("RECON_SIGNATURE_INVALID", "只有 GM 可以签署侦察结果");
    logger?.warn("recon.sign_rejected", {
      operation: "recon",
      result: "rejected",
      campaignId: result.campaignId,
      gameHour: result.openingHour,
      phase: "recon",
      errorCode: error.code,
      counts: { officialStateChanged: false },
    });
    throw error;
  }
  const digest = computeReconDigest(result);
  const signature: ReconSignature = {
    signerId: signer.id,
    role: "gm",
    trialId: `recon-${result.campaignId}-H${result.openingHour}-${digest.slice(0, 8)}`,
    campaignId: result.campaignId,
    openingHour: result.openingHour,
    digest,
    signedAt: now(),
  };
  logger?.info("recon.signed", {
    operation: "recon",
    result: "ok",
    campaignId: result.campaignId,
    gameHour: result.openingHour,
    phase: "recon",
    counts: { signed: 1 },
  });
  return signature;
}

export function verifyReconSignature(result: ReconResult, signature: ReconSignature): void {
  if (!signature) {
    throw new ReconError("RECON_SIGNATURE_INVALID", "缺少侦察 GM 签署");
  }
  if (signature.role !== "gm" || !signature.signerId) {
    throw new ReconError("RECON_SIGNATURE_INVALID", "侦察签署人不具备 GM 权限");
  }
  if (
    signature.campaignId !== result.campaignId ||
    signature.openingHour !== result.openingHour
  ) {
    throw new ReconError("RECON_SIGNATURE_INVALID", "侦察签署范围与结果不一致");
  }
  if (signature.digest !== computeReconDigest(result)) {
    throw new ReconError("RECON_SIGNATURE_INVALID", "侦察结果摘要已改变，旧签署不能授权新结果");
  }
}

export function createReconPublication(
  result: ReconResult,
  requestDigest: string,
  signature: ReconSignature,
  publishedAt: string,
): ReconPublication {
  verifyReconSignature(result, signature);
  if (!requestDigest) {
    throw new ReconError("INVALID_RECON_ADJUDICATION", "侦察发布缺少请求摘要");
  }
  const deliveryLog: ReconDeliveryLog[] = result.deliveries.map((delivery) => ({
    ...delivery,
    ...(delivery.deliveredAtHour <= result.decisionEffectiveHour
      ? { deliveredAt: publishedAt }
      : {}),
  }));
  return {
    schemaVersion: 1,
    requestDigest,
    result,
    signature,
    publishedAt,
    deliveryLog,
  };
}

export function verifyReconPublication(publication: ReconPublication): void {
  if (!publication || publication.schemaVersion !== 1) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布结构无效");
  }
  if (!publication.requestDigest || typeof publication.publishedAt !== "string") {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布缺少请求摘要或发布时间");
  }
  verifyReconSignature(publication.result, publication.signature);
  if (publication.signature.digest !== computeReconDigest(publication.result)) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布摘要不一致");
  }
  if (publication.result.openingHour !== publication.signature.openingHour) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布期初不一致");
  }
  if (
    !Array.isArray(publication.deliveryLog) ||
    publication.deliveryLog.length !== publication.result.deliveries.length
  ) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察交付记录与结果不一致");
  }
  for (let i = 0; i < publication.result.deliveries.length; i += 1) {
    const expected = publication.result.deliveries[i]!;
    const actual = publication.deliveryLog[i]!;
    if (
      actual.reportVersionId !== expected.reportVersionId ||
      actual.seat !== expected.seat ||
      actual.availableAtHour !== expected.availableAtHour ||
      actual.deliveredAtHour !== expected.deliveredAtHour
    ) {
      throw new ReconError("RECON_STORAGE_ERROR", "侦察交付记录与结果不一致");
    }
  }
}
