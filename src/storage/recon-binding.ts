import type { FrozenOrders } from "../orders/index.js";
import type { TrialResult } from "../simulation/types.js";
import { verifyReconPublication } from "../reconnaissance/sign.js";
import type { ReconPublication } from "../reconnaissance/types.js";
import { CommitError } from "./errors.js";
import { loadPublishedRecon } from "./recon-store.js";
import type { RoundHistoryFile } from "./types.js";

export function verifyCommitReconBinding(input: {
  saveDir: string;
  result: TrialResult;
  frozenOrders: FrozenOrders;
  publication: ReconPublication | undefined;
}): void {
  const { saveDir, result, frozenOrders, publication } = input;
  if (result.reconDigest) {
    if (!publication) {
      throw new CommitError("INPUT_MISMATCH", "试算绑定侦察发布但未提供发布记录");
    }
    try {
      verifyReconPublication(publication);
    } catch {
      throw new CommitError("INPUT_MISMATCH", "侦察发布记录签名无效");
    }
    if (
      publication.signature.digest !== result.reconDigest ||
      publication.result.campaignId !== result.campaignId ||
      publication.result.openingHour !== result.openingHour ||
      publication.result.closingHour !== result.closingHour ||
      publication.result.openingDigest !== result.openingDigest ||
      frozenOrders.reconDigest !== publication.signature.digest
    ) {
      throw new CommitError("INPUT_MISMATCH", "侦察发布与试算或原令绑定不一致");
    }
    let stored: ReturnType<typeof loadPublishedRecon>;
    try {
      stored = loadPublishedRecon(saveDir, result.openingHour);
    } catch {
      throw new CommitError("RECON_NOT_PUBLISHED", "无法读取已持久化的侦察发布节点");
    }
    if (!stored || stored.publication.signature.digest !== result.reconDigest) {
      throw new CommitError("RECON_NOT_PUBLISHED", "侦察发布节点缺失或版本不一致");
    }
  } else if (frozenOrders.reconDigest || publication || loadPublishedRecon(saveDir, result.openingHour)) {
    throw new CommitError("INPUT_MISMATCH", "本轮侦察已绑定或发布，试算不能省略该节点");
  }
}

export function verifyHistoryReconBinding(history: RoundHistoryFile): void {
  if (history.reconDigest && !history.reconPublication) {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史缺少绑定的侦察发布记录");
  }
  if (!history.reconPublication) return;
  try {
    verifyReconPublication(history.reconPublication);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史侦察发布无效");
  }
  if (
    !history.reconDigest ||
    history.reconPublication.signature.digest !== history.reconDigest ||
    history.reconPublication.result.openingDigest !== history.openingDigest ||
    history.reconPublication.result.campaignId !== history.campaignId ||
    history.reconPublication.result.openingHour !== history.openingHour
  ) {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史侦察发布绑定不一致");
  }
}
