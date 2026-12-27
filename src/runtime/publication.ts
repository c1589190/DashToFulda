import { seatSide, type SeatId } from "../model/types.js";
import { computeResultDigest, verifySignature } from "../simulation/signing.js";
import { commitTrial, type CommitOutcome } from "../storage/commit.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import { loadPublishedChain, readCurrentPointer } from "../storage/campaign-store.js";
import { verifyExternalReview } from './external-review.js';
import { projectR2Receipts } from "../review/r2-projection.js";
import { projectR1ForSeat } from "../review/r1-projection.js";
import { requireFrozenOrders, requireRoundVersion } from "./workflow.js";
import type { RunContext } from "./core.js";
import { requireSeatId } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { ReportDeliveryRecord, RoundWorkFile } from "./work-types.js";

export interface PublishRoundInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
}

function signerStillAuthorized(ctx: RunContext, participantId: string): boolean {
  const participant = ctx.campaign.participants[participantId];
  if (!participant || participant.status !== "active") return false;
  return ctx.campaign.appointments.some(
    (item) =>
      item.participantId === participantId &&
      item.status === "active" &&
      (item.role === "host" || item.role === "gm"),
  );
}

import { requireApproval } from './review.js';

export function publishRound(
  ctx: RunContext,
  input: PublishRoundInput,
  round: RoundWorkFile,
) {
  ctx.auth.require("round.publish");
  if (round.phase === "published" || round.published) {
    throw new RuntimeError("ROUND_ALREADY_PUBLISHED", "本轮已正式发布");
  }
  if (round.phase !== "signed" || !round.signed) {
    throw new RuntimeError("ROUND_NOT_SIGNED", "试算尚未完成授权签署");
  }
  requireRoundVersion(round, input.expectedVersion);
  const signed = round.signed;
  if (ctx.campaign.externalCommand) {
    const last=readCurrentPointer(ctx.deps.saveDir).lastCommit;
    // 已签轮次可能已提交但工作收据丢失。这时只让 commitTrial 核对原摘要、补回收据。
    if (last?.openingHour!==round.openingHour || last.digest!==signed.digest) {
      verifyExternalReview(ctx,round,'orders');
    }
  }
  requireApproval(ctx,round,signed.trialId,signed.digest);
  if (signed.signerId === "gm-synthetic" || signed.signerParticipantId === "gm-synthetic") {
    throw new RuntimeError("SYNTHETIC_SIGNER_FORBIDDEN", "演示默认签署人不能正式发布");
  }
  if (!signerStillAuthorized(ctx, signed.signerParticipantId)) {
    throw new RuntimeError("SIGNER_NOT_AUTHORIZED", "签署人当前授权已失效");
  }
  const frozenOrders = requireFrozenOrders(round);
  const trialFile = ctx.deps.store.readTrial(round.openingHour, signed.trialId);
  if (!trialFile) throw new RuntimeError("TRIAL_NOT_COMPLETED", "已签署试算结果缺失");
  if (trialFile.frozenOrdersDigest !== frozenOrders.digest) {
    throw new RuntimeError("TRIAL_DIGEST_MISMATCH", "试算与冻结原令不一致");
  }
  let verified = false;
  try {
    verifySignature(trialFile.result, signed.signature);
    verified = true;
  } catch {
    verified = false;
  }
  if (
    !verified ||
    computeResultDigest(trialFile.result) !== signed.digest ||
    signed.signature.digest !== signed.digest
  ) {
    throw new RuntimeError("SIGNATURE_INVALID", "签署摘要与当前试算不一致");
  }
  let reconPublication: ReturnType<typeof loadPublishedRecon> | undefined;
  if (round.reconPublication) {
    reconPublication = loadPublishedRecon(ctx.deps.saveDir, round.openingHour);
    if (!reconPublication || reconPublication.publication.signature.digest !== round.reconPublication.digest) {
      throw new RuntimeError("SIGNATURE_INVALID", "侦察发布节点与签署记录不一致");
    }
  }
  let outcome: CommitOutcome;
  try {
    outcome = commitTrial({
      saveDir: ctx.deps.saveDir,
      result: trialFile.result,
      signature: signed.signature,
      frozenOrders,
      refereeInput: trialFile.refereeInput,
      ...(round.frozenRecon ? { frozenRecon: round.frozenRecon } : {}),
      ...(round.reconRefereeInput ? { reconRefereeInput: round.reconRefereeInput } : {}),
      ...(reconPublication ? { reconPublication: reconPublication.publication } : {}),
      ...(ctx.deps.logger ? { logger: ctx.deps.logger } : {}),
      now: ctx.deps.now,
      faultInjector: ctx.deps.commitFaultInjector,
    });
  } catch (error) {
    const runtime = error as { code?: string; message?: string };
    throw new RuntimeError(
      typeof runtime.code === "string" ? runtime.code : "PUBLISH_FAILED",
      typeof runtime.message === "string" ? runtime.message : "正式发布失败",
    );
  }
  round.published = {
    digest: outcome.receipt.digest,
    status: outcome.status,
    closingHour: outcome.receipt.closingHour,
    committedAt: outcome.receipt.committedAt,
    ...(outcome.historyPath ? { historyPath: outcome.historyPath } : {}),
    ...(outcome.statePath ? { statePath: outcome.statePath } : {}),
    receipt: outcome.receipt,
    clockAdvanced: outcome.clockAdvanced,
    diagnostics: outcome.diagnostics,
  };
  round.phase = "published";
  return {
    phase: round.phase,
    status: outcome.status,
    digest: outcome.receipt.digest,
    openingHour: outcome.receipt.openingHour,
    closingHour: outcome.receipt.closingHour,
    clockAdvanced: outcome.clockAdvanced,
    diagnostics: outcome.diagnostics,
    counts: {
      historyRecords: outcome.pointer.historyPaths.length,
      clockAdvanced: outcome.clockAdvanced ? 1 : 0,
    },
  };
}

export interface ReportDeliverInput {
  operationId: string;
  openingHour?: number;
  expectedVersion?: number;
  seat: SeatId;
  reportId: string;
  recipientParticipantId?: string;
  channel?: string;
  note?: string;
}

export function deliverReport(
  ctx: RunContext,
  input: ReportDeliverInput,
  round: RoundWorkFile,
) {
  const seat = requireSeatId(input.seat);
  ctx.auth.require("report.deliver", { seat });
  if (round.phase !== "published" || !round.published) {
    throw new RuntimeError("ROUND_NOT_PUBLISHED", "只有正式发布后才能登记战报送达");
  }
  requireRoundVersion(round, input.expectedVersion);
  if (typeof input.reportId !== "string" || !input.reportId.trim()) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少战报编号");
  }
  const activeDms = ctx.auth.activeDmParticipantIds(seat);
  if (activeDms.length === 0) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "该席位没有在任 DM");
  }
  const recipientParticipantId = input.recipientParticipantId ?? activeDms[0]!;
  if (!activeDms.includes(recipientParticipantId)) {
    throw new RuntimeError("UNAUTHORIZED_RECIPIENT", "战报接收人不是该席位在任 DM");
  }
  const signed = round.signed;
  if (!signed) throw new RuntimeError("TRIAL_NOT_COMPLETED", "缺少已发布试算记录");
  const trialFile = ctx.deps.store.readTrial(round.openingHour, signed.trialId);
  if (!trialFile) throw new RuntimeError("TRIAL_NOT_COMPLETED", "已发布试算结果缺失");
  const reports = trialFile.result.r1?.reports ?? [];
  const side = seatSide(seat);
  if (reports.length > 0) {
    const report = reports.find(
      (item) => item.reportId === input.reportId && item.side === side,
    );
    if (!report) {
      throw new RuntimeError("REPORT_NOT_FOUND", "战报不存在或不属于该阵营", {
        reportId: input.reportId,
      });
    }
  } else if (input.reportId.trim().length > 128) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "战报编号过长");
  }
  const duplicate = round.reportDeliveries.find(
    (item) =>
      item.seat === seat &&
      item.reportId === input.reportId &&
      item.recipientParticipantId === recipientParticipantId,
  );
  if (duplicate) {
    throw new RuntimeError("REPORT_ALREADY_DELIVERED", "该战报已登记送达该接收人");
  }
  const sequence = round.nextSequence + 1;
  round.nextSequence = sequence;
  const now = ctx.deps.now();
  const record: ReportDeliveryRecord = {
    deliveryId: `delivery-${sequence}`,
    seat,
    side,
    reportId: input.reportId,
    recipientParticipantId,
    ...(input.channel ? { channel: input.channel } : {}),
    deliveredAt: now,
    gameHour: trialFile.result.closingHour,
    recordedBy: {
      participantId: ctx.auth.participant.id,
      actorId: ctx.auth.participant.id,
      role: ctx.auth.host ? "host" : ctx.auth.roles.has("gm") ? "gm" : "ga",
      ...(ctx.auth.delegationFor("report.deliver", seat)
        ? { delegationId: ctx.auth.delegationFor("report.deliver", seat)!.delegationId }
        : {}),
    },
    ...(input.note ? { note: input.note } : {}),
  };
  round.reportDeliveries.push(record);
  return {
    deliveryId: record.deliveryId,
    seat,
    side,
    reportId: record.reportId,
    recipientParticipantId,
    deliveredAt: now,
    gameHour: record.gameHour,
    counts: { deliveries: round.reportDeliveries.length },
  };
}

export function seatReport(
  ctx: Pick<RunContext, "auth" | "deps">,
  input: { openingHour?: number; seat: SeatId; expectedDigest?: string },
) {
  const seat = requireSeatId(input.seat);
  ctx.auth.require("context.read", { seat });
  const chain = loadPublishedChain(ctx.deps.saveDir);
  const history =
    input.openingHour !== undefined
      ? chain.rounds.find((item) => item.history.openingHour === input.openingHour)
      : chain.rounds[chain.rounds.length - 1];
  if (!history) {
    throw new RuntimeError("ROUND_NOT_PUBLISHED", "找不到已发布的回合记录");
  }
  if (input.expectedDigest !== undefined && input.expectedDigest !== history.history.digest) {
    throw new RuntimeError("VERSION_CONFLICT", "战报已过期，请按当前正式线重新生成");
  }
  const round = ctx.deps.store.readRound(history.history.openingHour);
  const projection = projectR1ForSeat(
    history.history.stateAfter,
    seat,
    history.history.closingHour,
    {
      ...(history.history.r1?.reports ? { reports: history.history.r1.reports } : {}),
      ...(history.history.r1?.receipts ? { receipts: history.history.r1.receipts } : {}),
      ...(history.history.r1?.news ? { news: history.history.r1.news } : {}),
      ...(history.history.stateAfter.r1?.objectives
        ? { objectives: history.history.stateAfter.r1.objectives }
        : {}),
    },
  );
  const r2Actions = history.history.r2 ? projectR2Receipts(history.history.r2, seat) : undefined;
  return {
    ...projection,
    publishedDigest: history.history.digest,
    ...(r2Actions ? { r2Actions } : {}),
    deliveries: (round?.reportDeliveries ?? [])
      .filter((item) => item.seat === seat)
      .map((item) => structuredClone(item)),
    counts: {
      ownUnits: projection.ownUnits.length,
      reports: projection.reports.length,
      receipts: projection.receipts.length + (r2Actions?.length ?? 0),
    },
  };
}
