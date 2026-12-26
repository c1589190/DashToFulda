import { findDeploymentEntity } from "../deployment/deployments.js";
import { queryIntelligence } from "../intelligence/query.js";
import { effectiveDeliveryHour } from "../intelligence/state-helpers.js";
import type { CampaignState } from "../model/campaign.js";
import { seatSide, type GeoPoint, type SeatId } from "../model/types.js";
import { distanceToAreaKm } from "../reconnaissance/geometry.js";
import { advanceReadiness } from "../readiness/advance.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { digestOf } from "../storage/digest.js";
import { reviewR2Contact } from "./r2-contact-review.js";
import type { R2EngagementAuthorization } from "./r2-movement-orders.js";

export type CampaignContactAction = { seat: SeatId; id: string; deploymentId: string; authorization: R2EngagementAuthorization };
type Evidence = { basisRef: string; knownSecond: number; targetRef: string; level: "identified" };

export function contactReportChanges(state: CampaignState, seats: ReadonlySet<SeatId>) {
  return [...new Set((state.intelligence?.reports ?? []).filter(report => report.recipients.some(row => seats.has(row.seat))).flatMap(report => [
    ...(report.validUntilHour === undefined ? [] : [Math.ceil(report.validUntilHour * 3600)]),
    ...report.recipients.filter(row => seats.has(row.seat)).flatMap(row => {
      const release = effectiveDeliveryHour(row);
      return release === null || !Number.isFinite(release) ? [] :
        [Math.ceil(Math.max(release, row.availableAtHour, report.availableAtHour, report.observedAtHour) * 3600)];
    }),
  ]))].sort((a, b) => a - b);
}

/** Only a delivered, current intelligence thread can authorize initiation. The private link is not projected. */
export function campaignContactEvidence(state: CampaignState, actor: CampaignContactAction, target: string,
  second: number, targetPoint: GeoPoint): Evidence | undefined {
  const side = seatSide(actor.seat), atHour = second / 3600;
  const report = queryIntelligence(state, { seat: actor.seat, side, atHour }).reports.find(row => {
    if (row.status !== "active" || row.expired || row.identification !== "full" || row.deliveredAtHour === null ||
      row.deliveredAtHour > atHour || row.observedAtHour > atHour || !row.intelUnitId) return false;
    const estimate = row.estimatedPosition;
    if (!(row.possibleActivityArea && distanceToAreaKm(targetPoint, row.possibleActivityArea) === 0) &&
        !(estimate && distanceToAreaKm(targetPoint, { kind: "point", point: estimate }) <= estimate.errorRadiusKm)) return false;
    return state.intelligence?.links.some(link => link.kind === "true" && link.side === side &&
      link.intelUnitId === row.intelUnitId && link.targetUnitIds.includes(target));
  });
  return report && { basisRef: report.id, knownSecond: second, targetRef: target, level: "identified" };
}

export function checkCampaignContact(state: CampaignState, rules: ReadinessRules, action: CampaignContactAction,
  input: { second: number; encounter: boolean; underAttack?: boolean; observation: Evidence; mode: "direct" | "disturbance";
    durationSeconds: number; resourceRef: string }) {
  const unit = state.deployments && findDeploymentEntity(state.deployments, action.deploymentId);
  let readiness = unit?.readiness;
  if (readiness && readiness.settledSecond < input.second) readiness = advanceReadiness(readiness, rules, {
    fromSecond: readiness.settledSecond, toSecond: input.second, activity: "hold", id: `observe:${digestOf([unit!.id, input.second])}`,
  }).state;
  let seconds = input.durationSeconds;
  if (input.mode === "disturbance" && readiness?.settledSecond === input.second) {
    const estimate = advanceReadiness(readiness, rules, { id: `forecast:${digestOf([action.id, input.second])}`,
      fromSecond: input.second, toSecond: input.second + seconds, activity: "engage", intensity: "low", action: "attack" });
    seconds = estimate.state.settledSecond - input.second;
  }
  return reviewR2Contact({ source: input.observation.basisRef, seat: action.seat, actionId: action.id, second: input.second,
    authorization: action.authorization, observation: input.observation, screen: true, encounter: input.encounter,
    underAttack: input.underAttack ?? false, withinTask: true, readiness, rules,
    attempt: { mode: input.mode, targetRef: input.observation.targetRef, range: "inside", available: seconds > 0,
      resourceRef: input.resourceRef, durationSeconds: seconds },
  });
}
