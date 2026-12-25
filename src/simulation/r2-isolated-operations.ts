import { z } from "zod";
import type { DeploymentEntity } from "../deployment/types.js";
import type { CampaignState } from "../model/campaign.js";
import { seatRegion, type SeatId } from "../model/types.js";
import { approvedShares } from "../orders/air-orders.js";
import type { FrozenOrders } from "../orders/types.js";
import { readinessSecond, ReadinessError, type OperationalReadiness } from "../readiness/model.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { runAirPhase } from "./air-phase.js";
import type { R2AftermathSide } from "./r2-aftermath.js";
import { reviewR2Contact } from "./r2-contact-review.js";
import type { R2ContactWindow } from "./r2-contacts.js";
import { readR2MovementOptions } from "./r2-movement-orders.js";
import { scheduleR2Movement } from "./r2-movement-schedule.js";

const point = z.strictObject({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });
const status = z.enum(["red", "blue", "contested"]);
const operations = z.strictObject({
  lanes: z.array(z.strictObject({ id: z.string().min(1), from: point, to: point, passable: z.boolean(), durationSeconds: z.int().positive() })).default([]),
  air: z.strictObject({ superiority: z.strictObject({ fulda: status, northag: status, south: status.optional() }),
    availableSorties: z.strictObject({ red: z.int().nonnegative(), blue: z.int().nonnegative() }),
    pointsPerEffectiveSortie: z.number().positive() }).optional(),
});
function invalid(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }

/** 仅用于锁定合成局：原令指定一条已定通行时间的路段，航空裁判依据来自同轮规则包。 */
export function isolatedOperations(input: unknown, opening: CampaignState, frozen: FrozenOrders, closingHour: number) {
  const parsed = operations.safeParse(input ?? {});
  if (!parsed.success) return invalid("请核对合成路线、通行秒数与航空裁判依据");
  const { lanes, air } = parsed.data;
  const shares = approvedShares(frozen);
  if (shares.length && !air) return invalid("航空任务缺少本轮可用架次与支援折算依据");
  const resolved = air && shares.length ? runAirPhase({ turn: opening.hour, targetTurn: closingHour, synthetic: true,
    ground: { movements: [], engagements: [] }, strikes: [], air: { adjudication: air, shares } }, opening,
    { startHour: opening.hour, endHour: closingHour }) : undefined;
  const used = new Set<string>();
  return (seat: SeatId, entity: DeploymentEntity, actionId: string, contact: R2ContactWindow) => {
    const decision = frozen.decisions[seat];
    const options = readR2MovementOptions(decision, actionId, entity.formationNodeId);
    const action = decision.actions!.find(row => row.actionId === actionId)!;
    const start = Math.max(opening.hour, action.startHour ?? opening.hour, action.earliestEffectiveHour ?? opening.hour);
    const end = Math.min(closingHour, action.endHour ?? closingHour);
    if (readinessSecond(start) > contact.fromSecond || readinessSecond(end) < contact.toSecond) return invalid("交火不在冻结事项时窗内");
    const support = (action.shareIds ?? []).map(id => {
      const share = resolved?.shares.find(row => row.shareId === id);
      if (!air || !share || used.has(id) || share.side !== entity.side || share.theater !== seatRegion(seat) ||
          share.mission !== "close-support" || share.effectiveSorties <= 0) return invalid("近援任务、阵营、战区或剩余份额不符");
      used.add(id);
      return { id, points: share.effectiveSorties * air.pointsPerEffectiveSortie };
    });
    const command: R2AftermathSide = { deploymentId: entity.id, actionId, authorized: [] };
    if (action.type === "advance" && options.engagementAuthorization === "active") {
      const matches = lanes.filter(lane => lane.id === options.routeLaneIds?.[0]);
      const lane = matches[0];
      if (options.routeLaneIds?.length !== 1 || matches.length !== 1 || !lane?.passable ||
          lane.from.lon !== entity.location.lon || lane.from.lat !== entity.location.lat) return invalid("原令推进路线未核实或起点不符");
      command.authorized = ["advance"];
      command.route = { mode: "advance", proofRef: lane.id, path: { from: lane.from, to: lane.to,
        fromSecond: contact.toSecond, toSecond: contact.toSecond + lane.durationSeconds } };
      if (readinessSecond(end) < Math.min(command.route.path.toSecond, readinessSecond(closingHour))) return invalid("推进超出原令时限");
    }
    return { command, support, seat, entity, authorization: options.engagementAuthorization };
  };
}

type Participant = ReturnType<ReturnType<typeof isolatedOperations>> & { atContact: OperationalReadiness };
/** 仅接纳双方已到达的直接交火裁判事实；不把接近本身解释为已发现敌军。 */
export function reviewIsolatedContact(contact: R2ContactWindow, a: Participant, b: Participant, rules: ReadinessRules,
  fire: { basisRef: string; knownSecond: number }) {
  const durationSeconds = contact.toSecond - contact.fromSecond;
  if (!fire?.basisRef?.trim() || !Number.isSafeInteger(fire.knownSecond) || fire.knownSecond < 0 || fire.knownSecond > contact.fromSecond) {
    return invalid("直接交火缺少当时可用的目标确认依据");
  }
  const schedule = scheduleR2Movement({ round: contact, trajectories: [a, b].map(({ command, entity }) => ({
    actionId: command.actionId, deploymentId: entity.id, side: entity.side,
    segments: [{ ...contact, from: entity.location, to: entity.location }],
  })), review: (episode, second) => {
    if (!episode.encounter || second !== contact.fromSecond) return undefined;
    for (const party of [a, b]) {
      const targetRef = (party === a ? b : a).entity.id;
      const review = reviewR2Contact({ source: episode.key, seat: party.seat, actionId: party.command.actionId, second,
        authorization: party.authorization, screen: episode.screen, encounter: true, underAttack: party === b, withinTask: true,
        observation: { ...fire, level: "identified", targetRef }, readiness: party.atContact, rules,
        attempt: { mode: "direct", targetRef, range: "inside", available: true, resourceRef: party.entity.id, durationSeconds } });
      if (!review.direct) return invalid("交火缺少有效接战授权、战备或识别依据");
    }
    return { durationSeconds, aftermath: { [a.entity.id]: "invalidate", [b.entity.id]: "invalidate" } };
  } });
  if (schedule.revisions.length !== 1) return invalid("部署位置未形成直接交火窗口");
  return schedule.revisions[0]!.key;
}
