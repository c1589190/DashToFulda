import { digestOf } from "../storage/digest.js";
import type { OrderCandidate } from "./types.js";

/** 候选命令内容摘要；确认记录用它绑定具体版本，改稿后旧确认自动失效。 */
export function orderCandidateContentDigest(candidate: OrderCandidate): string {
  return digestOf({
    id: candidate.id,
    campaignId: candidate.campaignId,
    turn: candidate.turn,
    seat: candidate.seat,
    kind: candidate.kind,
    units: candidate.units,
    ...(candidate.airOrders !== undefined ? { airOrders: candidate.airOrders } : {}),
    ...(candidate.publicIntent !== undefined ? { publicIntent: candidate.publicIntent } : {}),
    ...(candidate.text !== undefined ? { text: candidate.text } : {}),
    ...(candidate.expiresAtHour !== undefined ? { expiresAtHour: candidate.expiresAtHour } : {}),
    ...(candidate.transfer !== undefined ? { transfer: candidate.transfer } : {}),
    ...(candidate.version !== undefined ? { version: candidate.version } : {}),
    ...(candidate.actions !== undefined ? { actions: candidate.actions } : {}),
    ...(candidate.decisionHour !== undefined ? { decisionHour: candidate.decisionHour } : {}),
    ...(candidate.confirmationHour !== undefined
      ? { confirmationHour: candidate.confirmationHour }
      : {}),
    ...(candidate.earliestEffectiveHour !== undefined
      ? { earliestEffectiveHour: candidate.earliestEffectiveHour }
      : {}),
    ...(candidate.citedReports !== undefined ? { citedReports: candidate.citedReports } : {}),
  });
}
