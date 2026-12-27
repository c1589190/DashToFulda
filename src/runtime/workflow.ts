import type { Logger } from "../logging/logger.js";
import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import {
  freezeOrders,
  type FrozenOrders,
  type OrderCandidate,
  type OrderConfirmation,
} from "../orders/index.js";
import {
  computeReconRequestDigest,
  createReconPublication,
  freezeReconOrders,
  runReconnaissance,
  signReconResult,
  type FrozenReconOrders,
  type ReconConfirmation,
  type ReconRequestCandidate,
  type ReconRefereeInput,
  type ReconRules,
} from "../reconnaissance/index.js";
import { loadPublishedRecon, publishReconResult } from "../storage/recon-store.js";
import type { RunContext } from "./core.js";
import { loadOfficialState } from "./core.js";
import { RuntimeError } from "./errors.js";
import { intakeCandidates, markIntakeFrozen } from "./intake.js";
import { markCommandIntentsFrozen } from "./command-intent.js";
import { verifyConfirmedOrderTactics } from "./order-tactics.js";
import { verifyExternalReview } from './external-review.js';
import type { RoundWorkFile } from "./work-types.js";

export function requireRoundVersion(round: RoundWorkFile, expected: unknown): void {
  if (expected === undefined) return;
  if (typeof expected !== "number" || expected !== round.version) {
    throw new RuntimeError("VERSION_CONFLICT", "回合工作版本已改变", {
      expectedVersion: expected,
      currentVersion: round.version,
    });
  }
}

export interface FreezeReconInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  deadlineHour?: number;
  rules?: ReconRules;
  supportRequestIds?: string[];
  availableSorties?: Partial<Record<Side, number>>;
}

export function freezeReconRound(
  ctx: RunContext,
  input: FreezeReconInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("round.control");
  if (round.phase !== "recon_intake") {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前阶段不能冻结侦察决定", {
      phase: round.phase,
    });
  }
  requireRoundVersion(round, input.expectedVersion);
  const state = loadOfficialState(ctx.deps.saveDir);
  const materialized = intakeCandidates(ctx, round, "recon");
  const rules = input.rules ?? round.reconConfig.rules;
  const deadlineHour =
    input.deadlineHour ?? round.reconConfig.deadlineHour ?? round.openingHour + 1;
  const availableSorties =
    input.availableSorties ?? round.reconConfig.availableSorties;
  const supportApprovals = (input.supportRequestIds ?? []).map((requestId) => ({
    requestId,
    approvedBy: { id: ctx.auth.participant.id, role: "gm" as const },
  }));
  const frozen: FrozenReconOrders = freezeReconOrders(
    {
      campaignId: round.campaignId,
      turn: round.openingHour,
      candidates: materialized.candidates as unknown as ReconRequestCandidate[],
      confirmations: materialized.confirmations as unknown as ReconConfirmation[],
      state,
      deadlineHour,
      ...(rules ? { rules } : {}),
      ...(availableSorties ? { availableSorties } : {}),
      ...(supportApprovals.length > 0 ? { supportApprovals } : {}),
    },
    ctx.deps.logger,
  );
  const now = ctx.deps.now();
  round.frozenRecon = frozen;
  round.phase = "recon_frozen";
  markIntakeFrozen(round, "recon", frozen.digest, now);
  markCommandIntentsFrozen(round, "recon", now);
  return {
    phase: round.phase,
    frozenDigest: frozen.digest,
    reconItems: Object.values(frozen.items).filter((item) => item.kind === "recon").length,
    noneItems: Object.values(frozen.items).filter((item) => item.kind === "none").length,
    counts: {
      seats: Object.keys(frozen.decisions).length,
      reconItems: Object.values(frozen.items).filter((item) => item.kind === "recon").length,
    },
  };
}

export interface PublishReconInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  referee: ReconRefereeInput;
  rules?: ReconRules;
  availableSorties?: Partial<Record<Side, number>>;
}

export function publishReconRound(
  ctx: RunContext,
  input: PublishReconInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("round.control");
  ctx.auth.require("trial.sign");
  if (round.phase !== "recon_frozen") {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前阶段不能发布侦察结果", {
      phase: round.phase,
    });
  }
  requireRoundVersion(round, input.expectedVersion);
  if (!round.frozenRecon) {
    throw new RuntimeError("INVALID_ROUND_STATE", "缺少冻结侦察原令");
  }
  if (ctx.auth.participant.id === "gm-synthetic") {
    throw new RuntimeError("SYNTHETIC_SIGNER_FORBIDDEN", "真人主持流程不能使用演示默认签署人");
  }
  if (!input.referee || typeof input.referee !== "object") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少侦察裁定输入");
  }
  const state = loadOfficialState(ctx.deps.saveDir);
  const rules = input.rules ?? round.reconConfig.rules ?? input.referee.rules;
  const availableSorties =
    input.availableSorties ?? round.reconConfig.availableSorties ?? input.referee.availableSorties;
  const referee = structuredClone(input.referee);
  const requestDigest = computeReconRequestDigest({
    campaignId: round.campaignId,
    openingHour: round.openingHour,
    openingDigest: digestOf(state),
    frozenRecon: round.frozenRecon,
    referee,
    ...(rules ? { rules } : {}),
  });
  const existing = loadPublishedRecon(ctx.deps.saveDir, round.openingHour);
  let publication: NonNullable<ReturnType<typeof loadPublishedRecon>>["publication"];
  let status: "published" | "recovered" | "duplicate";
  if (existing) {
    if (existing.publication.requestDigest !== requestDigest) {
      throw new RuntimeError(
        "RECON_ALREADY_PUBLISHED",
        "该轮侦察结果已发布，不能覆盖已披露版本",
      );
    }
    publication = existing.publication;
    status = "recovered";
  } else {
    verifyExternalReview(ctx,round,'recon');
    const result = runReconnaissance(state, round.frozenRecon, referee, {
      ...(rules ? { rules } : {}),
      ...(availableSorties ? { availableSorties } : {}),
      ...(ctx.deps.logger ? { logger: ctx.deps.logger } : {}),
    });
    const timestamp = ctx.deps.now();
    const signature = signReconResult(
      result,
      { id: ctx.auth.participant.id, role: "gm" },
      () => timestamp,
      ctx.deps.logger,
    );
    publication = createReconPublication(result, requestDigest, signature, timestamp);
    const published = publishReconResult({
      saveDir: ctx.deps.saveDir,
      publication,
      ...(ctx.deps.logger ? { logger: ctx.deps.logger } : {}),
    });
    status = published.status === "published" ? "published" : "recovered";
  }
  round.reconRefereeInput = structuredClone(referee);
  round.reconPublication = {
    digest: publication.signature.digest,
    requestDigest: publication.requestDigest,
    publishedAt: publication.publishedAt,
    signerId: publication.signature.signerId,
    signerParticipantId: publication.signature.signerId,
    status,
    taskCount: publication.result.tasks.length,
    deliveryCount: publication.result.deliveries.length,
  };
  round.phase = "orders_intake";
  return {
    phase: round.phase,
    status,
    publicationDigest: publication.signature.digest,
    requestDigest: publication.requestDigest,
    publishedAt: publication.publishedAt,
    tasks: publication.result.tasks.length,
    deliveries: publication.result.deliveries.length,
    counts: {
      tasks: publication.result.tasks.length,
      deliveries: publication.result.deliveries.length,
    },
  };
}

export interface FreezeOrdersInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
}

export function freezeOrdersRound(
  ctx: RunContext,
  input: FreezeOrdersInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("round.control");
  if (round.phase !== "orders_intake") {
    throw new RuntimeError("INVALID_ROUND_STATE", "当前阶段不能冻结正式命令", {
      phase: round.phase,
    });
  }
  requireRoundVersion(round, input.expectedVersion);
  const frozen = previewFrozenOrders(ctx, round);
  const reconDigest = frozen.reconDigest!;
  const now = ctx.deps.now();
  round.frozenOrders = frozen;
  round.phase = "orders_frozen";
  delete round.signed;
  markIntakeFrozen(round, "orders", frozen.digest, now);
  markCommandIntentsFrozen(round, "orders", now);
  return {
    phase: round.phase,
    frozenDigest: frozen.digest,
    reconDigest,
    seats: Object.keys(frozen.decisions).length,
    counts: { seats: Object.keys(frozen.decisions).length },
  };
}

export function previewFrozenOrders(ctx: RunContext, round: RoundWorkFile) {
  const state = loadOfficialState(ctx.deps.saveDir);
  const materialized = intakeCandidates(ctx, round, "orders");
  const candidates = materialized.candidates as unknown as OrderCandidate[];
  for (const candidate of candidates) verifyConfirmedOrderTactics(ctx.deps.saveDir, state, candidate);
  const reconDigest =
    round.reconPublication?.digest ??
    loadPublishedRecon(ctx.deps.saveDir, round.openingHour)?.publication.signature.digest;
  if (!reconDigest) {
    throw new RuntimeError("RECON_NOT_PUBLISHED", "正式命令冻结前必须先发布前置侦察");
  }
  const frozen: FrozenOrders = freezeOrders(
    {
      campaignId: round.campaignId,
      turn: round.openingHour,
      candidates,
      confirmations: materialized.confirmations as unknown as OrderConfirmation[],
      tree: state.formations,
      assignments: state.commandAssignments,
      airbases: state.airbases,
      state,
      reconDigest,
    },
    ctx.deps.logger,
  );
  return frozen;
}

export function requireFrozenOrders(round: RoundWorkFile): FrozenOrders {
  if (!round.frozenOrders) {
    throw new RuntimeError("INVALID_ROUND_STATE", "本轮尚未冻结正式命令");
  }
  return round.frozenOrders;
}

export type { CampaignState };
