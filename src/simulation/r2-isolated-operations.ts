import { z } from "zod";
import type { DeploymentEntity } from "../deployment/types.js";
import type { CampaignState } from "../model/campaign.js";
import { seatRegion, type SeatId } from "../model/types.js";
import { approvedShares } from "../orders/air-orders.js";
import type { FrozenOrders } from "../orders/types.js";
import { readinessSecond, ReadinessError, type OperationalReadiness } from "../readiness/model.js";
import type { ReadinessRules } from "../readiness/rules.js";
import { runAirPhase } from "./air-phase.js";
import type { R2CampaignRules } from "./r2-campaign-rules.js";
import type { FrozenAirShare } from "./types.js";
import type { R2AftermathSide } from "./r2-aftermath.js";
import { reviewR2Contact } from "./r2-contact-review.js";
import type { R2ContactWindow } from "./r2-contacts.js";
import type { R2IsolatedEncounter } from "./r2-isolated-round.js";
import { readR2MovementOptions } from "./r2-movement-orders.js";
import { scheduleR2Movement } from "./r2-movement-schedule.js";
import { r2Destination } from './r2-campaign-route.js';
import { bindOrderedAdvance, isolatedLane, lanePath } from "./r2-isolated-routes.js";

const status = z.enum(["red", "blue", "contested"]);
const operations = z.strictObject({
  lanes: z.array(isolatedLane).default([]),
  air: z.strictObject({ superiority: z.strictObject({ fulda: status, northag: status, south: status.optional() }),
    availableSorties: z.strictObject({ red: z.int().nonnegative(), blue: z.int().nonnegative() }),
    pointsPerEffectiveSortie: z.number().positive() }).optional(),
});
function invalid(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }

/** 仅用于锁定合成局：原令指定一条已定通行时间的路段，航空裁判依据来自同轮规则包。 */
export function isolatedOperations(input: unknown, opening: CampaignState, frozen: FrozenOrders, closingHour: number,
  formal?: { config: R2CampaignRules; shares: ReadonlyMap<string, FrozenAirShare> }) {
  const parsed = operations.safeParse(input ?? {});
  if (!parsed.success) return invalid("请核对合成路线、通行秒数与航空裁判依据");
  const lanes = formal?.config.lanes ?? parsed.data.lanes;
  const { air } = parsed.data;
  if (new Set(lanes.map(row => row.id)).size !== lanes.length) return invalid("路段编号重复");
  const shares = approvedShares(frozen);
  if (!formal && shares.length && !air) return invalid("航空任务缺少本轮可用架次与支援折算依据");
  const resolved = !formal && air && shares.length ? runAirPhase({ turn: opening.hour, targetTurn: closingHour, synthetic: true,
    ground: { movements: [], engagements: [] }, strikes: [], air: { adjudication: air, shares } }, opening,
    { startHour: opening.hour, endHour: closingHour }) : undefined;
  const used = new Set<string>();
  const execute = (seat: SeatId, entity: DeploymentEntity, actionId: string, contact: R2ContactWindow,
    origin?:import('./r2-ground-scheduler.js').GroundLock['sources'][number]) => {
    const decision = frozen.decisions[seat];
    const options = origin?.implicit ? {engagementAuthorization:'self-defense' as const} : readR2MovementOptions(decision, actionId, origin?.node ?? entity.formationNodeId);
    const action:import('../orders/types.js').OrderAction = origin?.implicit ? {actionId,type:'hold'} : decision.actions!.find(row => row.actionId === actionId)!;
    const start = Math.max(opening.hour, origin?.implicit ? opening.hour : decision.earliestEffectiveHour ?? opening.hour, action.startHour ?? opening.hour, action.earliestEffectiveHour ?? opening.hour);
    const end = Math.min(closingHour, action.endHour ?? closingHour);
    if (readinessSecond(start) > contact.fromSecond || readinessSecond(end) < contact.toSecond) return invalid("交火不在冻结事项时窗内");
    const support = (origin && !origin.support ? [] : action.shareIds ?? []).map(id => {
      const share = formal?.shares.get(id) ?? resolved?.shares.find(row => row.shareId === id);
      const points = formal?.config.pointsPerEffectiveSortie ?? air?.pointsPerEffectiveSortie;
      if (!points || !share || share.side !== entity.side || share.theater !== seatRegion(seat) ||
          share.mission !== "close-support" || share.effectiveSorties <= 0) return invalid("近援任务、阵营、战区或剩余份额不符");
      return { id, points: share.effectiveSorties * points };
    });
    const command: R2AftermathSide = { deploymentId: entity.id, actionId, authorized: [] };
    const withdrawal = formal?.config.retreat ? [] : lanes.filter(row => row.withdrawalFor === entity.side && row.passable &&
      row.from.lon === entity.location.lon && row.from.lat === entity.location.lat);
    if (formal?.config.retreat) {
      const parameters = action.parameters;
      const destination = action.type === 'withdraw' ? parameters?.destination ?? parameters?.to ?? parameters?.targetPosition ??
        lanes.find(l => l.id === options.routeLaneIds?.at(-1))?.to : undefined;
      command.withdrawalDestination = options.withdrawalDestination ?? r2Destination.optional().parse(destination);
    } else if (withdrawal.length === 1) {
      const lane = withdrawal[0]!;
      command.withdrawalRoute = { mode: "withdraw", proofRef: lane.id, path: lanePath(lane, contact.toSecond) };
    }
    if (!formal && action.type === "advance" && options.engagementAuthorization === "active") {
      const route = bindOrderedAdvance(options.routeLaneIds, lanes, entity, contact.toSecond);
      const [first, ...remaining] = route;
      command.authorized = ["advance"];
      command.route = { mode: "advance", ...first!, ...(remaining.length ? { remaining } : {}) };
      if (readinessSecond(end) < Math.min(route.at(-1)!.path.toSecond, readinessSecond(closingHour))) return invalid("推进超出原令时限");
    }
    const paySupport = () => {
      for (const { id } of support) {
        const share = formal?.shares.get(id) ?? resolved?.shares.find(row => row.shareId === id);
        if (!share || used.has(id) || share.consumed) return invalid("近援份额已被其他有效投入占用");
        used.add(id);
        if (formal) { share.consumed = true; share.consumedPhase = "3B"; }
      }
    };
    return { command, support, paySupport, seat, entity, authorization: options.engagementAuthorization };
  };
  return { lanes, execute };
}

/** 已确认交火的合成入口没有两窗之间的轨迹。再遇须由裁判另证脱离，时间空隙本身不算证据。 */
export function verifyContactSequence(input: readonly R2IsolatedEncounter[], start: number, end: number) {
  const events = [...input].sort((a, b) => a.contact.fromSecond - b.contact.fromSecond || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ids = new Set<string>(), refs = new Set<string>(), last = new Map<string, number>();
  function use(ref: string) {
    if (typeof ref !== "string" || !ref.trim() || refs.has(ref.trim())) return invalid("交火与脱离凭据不能为空或重复使用");
    refs.add(ref.trim());
  }
  for (const { id, contact, a, b, fire } of events) {
    if (!id || ids.has(id) || !Number.isSafeInteger(contact.fromSecond) || !Number.isSafeInteger(contact.toSecond) ||
        contact.fromSecond < start || contact.toSecond > end || contact.fromSecond >= contact.toSecond ||
        a.deploymentId === b.deploymentId || !Number.isSafeInteger(fire?.knownSecond) || fire.knownSecond < 0 ||
        fire.knownSecond > contact.fromSecond) return invalid("合成交战编号、目标确认时刻或事件窗口不一致");
    ids.add(id);
    use(fire.basisRef);
    const pair = JSON.stringify([a.deploymentId, b.deploymentId].sort());
    const previous = last.get(pair), separation = fire.separation;
    if (separation) use(separation.basisRef);
    if ((previous !== undefined && !separation) || (separation && (!Number.isSafeInteger(separation.atSecond) ||
        separation.atSecond <= (previous ?? start - 1) || separation.atSecond >= fire.knownSecond))) {
      return invalid("同一双方接战未分离或缺少再次接敌的独立依据");
    }
    last.set(pair, contact.toSecond);
  }
  return events;
}

type Participant = ReturnType<ReturnType<typeof isolatedOperations>["execute"]> & { atContact: OperationalReadiness };
/** 仅接纳双方已到达的直接交火裁判事实；不把接近本身解释为已发现敌军。 */
export function reviewIsolatedContact(contact: R2ContactWindow, a: Participant, b: Participant, rules: ReadinessRules,
  fire: { basisRef: string; knownSecond: number }, distanceModel?: 'range-v1') {
  const durationSeconds = contact.toSecond - contact.fromSecond;
  if (!fire?.basisRef?.trim() || !Number.isSafeInteger(fire.knownSecond) || fire.knownSecond < 0 || fire.knownSecond > contact.fromSecond) {
    return invalid("直接交火缺少当时可用的目标确认依据");
  }
  const schedule = scheduleR2Movement({ distanceModel, round: contact, trajectories: [a, b].map(({ command, entity }) => ({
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
