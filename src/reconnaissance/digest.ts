import { digestOf } from "../storage/digest.js";
import type { ReconRequestCandidate } from "./types.js";

/** 侦察请求候选内容摘要；确认记录绑定版本与摘要，改稿后旧确认失效。 */
export function reconCandidateContentDigest(candidate: ReconRequestCandidate): string {
  return digestOf({
    id: candidate.id,
    campaignId: candidate.campaignId,
    turn: candidate.turn,
    seat: candidate.seat,
    kind: candidate.kind,
    version: candidate.version,
    ...(candidate.purpose !== undefined ? { purpose: candidate.purpose } : {}),
    ...(candidate.area !== undefined ? { area: candidate.area } : {}),
    ...(candidate.intelReference !== undefined
      ? { intelReference: candidate.intelReference }
      : {}),
    ...(candidate.method !== undefined ? { method: candidate.method } : {}),
    ...(candidate.force !== undefined ? { force: candidate.force } : {}),
    ...(candidate.priority !== undefined ? { priority: candidate.priority } : {}),
    ...(candidate.constraints !== undefined ? { constraints: candidate.constraints } : {}),
    feedbackScope: candidate.feedbackScope,
  });
}
