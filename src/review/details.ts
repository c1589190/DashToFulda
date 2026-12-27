import { battleReviews, unopposedFronts } from './battle-location.js';
import { PUBLIC_INTENTS } from "../orders/types.js";
import type { RoundHistoryFile } from "../storage/types.js";
import type { CampaignState } from "../model/campaign.js";
import { effectiveSeat } from "../formations/assignment.js";

export function unitDetails(state: CampaignState, nodeId: string) {
  const tree = state.formations;
  const actual = tree.nodes.find((n) => n.id === nodeId);
  const ideal = tree.ideal?.nodes.find((n) => n.id === nodeId);
  return {
    nodeId,
    parentId: actual?.parent_id ?? null,
    seat: effectiveSeat(tree, state.commandAssignments, nodeId),
    parent: tree.nodes.find((n) => n.id === actual?.parent_id)?.name ?? null,
    children: tree.nodes.filter((n) => n.parent_id === nodeId).map((n) => n.name),
    template: ideal
      ? {
          personnel: ideal.direct.personnel.value ?? null,
          equipment: Object.fromEntries(
            Object.entries(ideal.direct.equipment ?? {}).map(([key, q]) => [key, q.value ?? null]),
          ),
        }
      : null,
  };
}

// Expose only the numeric and identifying fields required by the referee review.
type ReviewSource = Pick<RoundHistoryFile, 'phases'|'openingHour'|'closingHour'|'trialId'|'stateAfter'|'frozenOrders'|'r1'|'r2'|'reconPublication'|'reconDigest'|'digest'> & Partial<Pick<RoundHistoryFile,'signature'>>;
export function projectTrace(history: ReviewSource, refereeReview = false, privateOrders = refereeReview) {
  const air = history.phases.find((p) => p.phase === "3A")?.outcome;
  const ground = history.phases.find((p) => p.phase === "3B")?.outcome;
  const strike = history.phases.find((p) => p.phase === "3C")?.outcome;
  if (!air || !ground || !strike) return null;
  const reviews = battleReviews(history.r2, privateOrders ? history.frozenOrders : undefined, refereeReview);
  return {
    ...(refereeReview && history.r2?.coverage ? {groundContacts:unopposedFronts(history.r2)}:{}),
    from: history.openingHour,
    ...(history.reconPublication && history.reconPublication.signature.digest === history.reconDigest ?
      { reconHour: history.reconPublication.result.decisionEffectiveHour, ...(refereeReview ? {reconRef:history.reconDigest}:{}) } : {}),
    to: history.closingHour,
    trial: history.trialId,
    seats: refereeReview && !privateOrders ? undefined : Object.keys(history.frozenOrders.decisions).length,
    confirmations: refereeReview && !privateOrders ? [] : Object.values(history.frozenOrders.decisions).map(
      ({ seat, confirmedBy, kind, units, publicIntent }) => ({
        kind,
        units: units.filter((id) => Object.hasOwn(history.stateAfter.units, id)),
        ...(kind === "command" && publicIntent && PUBLIC_INTENTS.includes(publicIntent) ? { publicIntent } : {}),
        seat,
        dm: confirmedBy.role === "dm" && confirmedBy.seat === seat,
      }),
    ),
    gm: history.signature?.role === "gm",
    signed: history.signature?.digest === history.digest,
    superiority: { ...air.superiority },
    budgets: (["blue", "red"] as const).map((side) => ({
      side,
      available: air.availableSorties[side],
      allocated: air.allocatedEffectiveSorties[side],
      balance: air.balance[side],
    })),
    shares: air.shares.map(
      ({ shareId, side, baseId, mission, sorties, coefficient, effectiveSorties, consumedPhase }) => ({
        shareId,
        side,
        baseId,
        mission,
        sorties,
        coefficient,
        effectiveSorties,
        consumedPhase,
      }),
    ),
    moves: ground.movements.map(({ unitId, startHour, endHour, actualPosition }) => ({ unitId, startHour, endHour,
      ...(refereeReview && actualPosition ? {position:{lon:actualPosition.lon,lat:actualPosition.lat}} : {}) })),
    ...(refereeReview && history.r2 ? {tracks:history.r2.movement.map(({deploymentId,from,to,fromSecond,toSecond})=>
      ({deploymentId,from,to,fromSecond,toSecond}))} : {}),
    engagements: ground.engagements.map(
      ({ id, theater, attackerUnit, defenderUnit, startHour, endHour, shareIds, site, combatants }) => ({
        ...reviews.get(id),
        ...(site ? { site: { name: site.name, lon: site.lon, lat: site.lat } } : {}),
        ...(combatants
          ? {
              combatants: combatants.map(({ unitId, side, before, loss }) => ({
                unitId,
                side,
                before: { personnel: before.personnel, equipment: { ...before.equipment } },
                loss: { personnel: loss.personnel, equipment: { ...loss.equipment } },
              })),
            }
          : {}),
        id,
        theater,
        attackerUnit,
        defenderUnit,
        startHour,
        endHour,
        shareIds,
      }),
    ),
    ...(history.r1?.reforger
      ? {
          reforger: {
            planVersion: history.r1.reforger.planVersion,
            arrivals: history.r1.reforger.totals.arrived,
            issued: history.r1.reforger.totals.issued,
            events: history.r1.reforger.totals.events,
            depotSites: history.r1.reforger.depots.length,
          },
        }
      : {}),
    strikes: strike.strikes.map(
      ({ id, side, targetAirbaseId, effectiveSorties, shareIds, startHour, endHour }) => ({
        id,
        side,
        targetAirbaseId,
        effectiveSorties,
        shareIds,
        startHour,
        endHour,
      }),
    ),
  };
}
