import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { moveDeployments } from "../deployment/state-ops.js";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId } from "../model/types.js";
import { canCommand, effectiveSeat } from "../formations/assignment.js";
import { R2TravelConflict, scheduledTravel, type ScheduledTravelLeg } from "./r2-scheduled-travel.js";
import { bindCampaignRoute, r2Destination, validWithdrawalDestination, type CampaignLane as Lane } from "./r2-campaign-route.js";
import { campaignContactEvidence, checkCampaignContact, contactReportChanges } from "./r2-campaign-contact.js";
import type { FrozenOrders } from "../orders/types.js";
import { advanceReadiness } from "../readiness/advance.js";
import { readinessSecond, ReadinessError } from "../readiness/model.js";
import type { ReadinessRules } from "../readiness/rules.js";
import type { ReconTrialConstraints } from "../reconnaissance/integration.js";
import { digestOf } from "../storage/digest.js";
import type { R2CampaignRules } from "./r2-campaign-rules.js";
import { localContact, rangeV1, type DistanceReceipt } from './r2-distance.js';
import { haversineKm } from '../intelligence/contact.js';
import { computeR2ContactEpisodes, r2PointAt, r2RangeWindow, type R2TrajectorySegment } from "./r2-contacts.js";
import { openR2Fronts, type FrontParty } from "./r2-open-fronts.js";
import type { R2IsolatedEncounter } from "./r2-isolated-round.js";
import { lanePath, reassessLane } from "./r2-isolated-routes.js";
import { readR2MovementOptions, type R2EngagementAuthorization } from "./r2-movement-orders.js";

const moving = new Set(["move", "march", "advance", "redeploy", "withdraw"]);
const stationary = new Set(["attack", "defend", "hold", "delay", "screen"]);
const at = (a: GeoPoint, b: GeoPoint) => a.lon === b.lon && a.lat === b.lat;
function missing(code: string): never { throw new ReadinessError("NEEDS_RULING", code); }

import { groundScheduler, type GroundContext } from './r2-ground-scheduler.js';
export interface Action {
  implicit?:boolean;
  seat: SeatId; id: string; type: string; deploymentId: string; from: number; until: number;
  candidateId: string; candidateVersion?: number; tacticDigest?: string;
  authorization: R2EngagementAuthorization; lanes: Lane[]; leg: number; elapsed: number;
  stopped?: string; started?: number; ended?: number; encounters: string[];
  deployedAt?: number;
  objectives?: string[]; delaySeconds?: number; priority?: number;
  route?: { source: "selected" | "specified"; plannedSeconds: number };
  contactFire?: boolean;
  firing?: { until: number; resourceRef: string; basisRef: string; reportRef: string; targetId: string; rangeKm: number };
  fire?: { fromSecond: number; toSecond: number; resourceRef: string; basisRef: string; distance?: DistanceReceipt;
    supply: ReturnType<typeof advanceReadiness>["supply"] }[];
  contactNotes?: Array<{ second: number; reason: string }>;
}

type Resumed = ReadonlyMap<string, { actionId: string; fromSecond: number; toSecond: number;
  retreat?: { kind: string; complete: boolean; position: GeoPoint } }>;

function actionsFor(state: CampaignState, frozen: FrozenOrders, rules: R2CampaignRules, closing: number,
  recon?: ReconTrialConstraints, resumed: Resumed = new Map()) {
  const doc = ensureDeploymentDocument(state);
  const plans = new Map<string, Action>();
  for (const decision of Object.values(frozen.decisions)) {
    if (decision.kind !== "command") continue;
    if (!decision.actions?.length) missing("R2_ACTIONS_REQUIRED");
    for (const action of decision.actions) {
      if (!moving.has(action.type) && !stationary.has(action.type)) missing("R2_ACTION_UNSUPPORTED");
      if (action.conditions?.length || action.dependencies?.length) missing("R2_ACTION_CONDITIONS_UNRESOLVED");
      const targetObjectives = action.parameters?.objectiveIds ?? [];
      if (!Array.isArray(targetObjectives) || targetObjectives.length > 20 || new Set(targetObjectives).size !== targetObjectives.length ||
          targetObjectives.some(id => typeof id !== "string" || !rules.objectives.some(goal => goal.id === id))) missing("R2_ACTION_OBJECTIVE_UNKNOWN");
      const delaySeconds = action.parameters?.delaySeconds;
      if ((action.type === "delay" || delaySeconds !== undefined) && (!Number.isSafeInteger(delaySeconds) || Number(delaySeconds) <= 0 || action.type !== "delay")) {
        missing("R2_ACTION_DELAY_INVALID");
      }
      const targets = action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : decision.units);
      for (const id of targets) {
        const entity = doc.entities.find(row => row.formationNodeId === id);
        if (!entity?.readiness || !decision.seat.startsWith(`${entity.side}:`) || !decision.units.includes(id) || plans.has(entity.id) ||
          !canCommand(state.formations, state.commandAssignments, decision.seat, id)) missing("R2_ACTION_DEPLOYMENT_CONFLICT");
        const options = readR2MovementOptions(decision, action.actionId, id);
        const resume = resumed.get(entity.id);
        if (options.withdrawalDestination && !validWithdrawalDestination(rules, entity.side, options.withdrawalDestination)) {
          missing('R2_WITHDRAWAL_DESTINATION_INVALID');
        }
        if (resume?.retreat && (!resume.retreat.complete || resume.retreat.kind === 'rout' ||
            resume.toSecond >= Math.min(closing, readinessSecond(action.endHour ?? closing / 3600)))) {
          plans.set(entity.id, { id: action.actionId, seat: decision.seat, deploymentId: entity.id, type: action.type,
            candidateId: decision.candidateId, candidateVersion: decision.version, from: resume.fromSecond, until: resume.toSecond,
            stopped: 'forced-withdrawal', authorization: 'avoid', lanes: [], leg: 0, elapsed: 0, encounters: [] });
          continue;
        }
        if (!resume?.retreat && resume?.actionId === action.actionId && action.type === "withdraw") {
          plans.set(entity.id, { id: action.actionId, seat: decision.seat, deploymentId: entity.id, type: action.type,
            candidateId: decision.candidateId, candidateVersion: decision.version, from: resume.fromSecond, until: resume.toSecond,
            started: resume.fromSecond, ended: resume.toSecond, authorization: options.engagementAuthorization, lanes: [], leg: 0, elapsed: 0, encounters: [] });
          continue;
        }
        const from = readinessSecond(Math.max(state.hour, (resume?.retreat ? resume.toSecond : entity.readiness.settledSecond) / 3600, recon?.decisionEffectiveHour ?? state.hour,
          decision.earliestEffectiveHour ?? state.hour, action.earliestEffectiveHour ?? state.hour, action.startHour ?? state.hour));
        const until = Math.min(closing, readinessSecond(action.endHour ?? closing / 3600));
        if (until <= from) missing("R2_ACTION_WINDOW_EMPTY");
        if (recon?.reconOccupancy.some(row => [entity.id, id].includes(row.unitId) && row.startHour * 3600 < until && row.endHour * 3600 > from)) {
          missing("R2_RECON_OCCUPANCY_CONFLICT");
        }
        const params = action.parameters;
        const supplied = [params?.destination, params?.to, params?.targetPosition].filter(value => value !== undefined);
        const destination = r2Destination.optional().safeParse(supplied[0]);
        if (!destination.success || supplied.length > 1 || stationary.has(action.type) && (options.routeLaneIds || destination.data)) {
          missing("R2_ACTION_DESTINATION_INVALID");
        }
        const route = moving.has(action.type) ? bindCampaignRoute({ state, config: rules, side: entity.side, seat: decision.seat,
          second: Math.min(from, readinessSecond(Math.max(state.hour, decision.decisionHour ?? recon?.decisionEffectiveHour ?? state.hour))),
          from: resume?.retreat?.position ?? entity.location, destination: destination.data, routeLaneIds: options.routeLaneIds,
          authorization: options.engagementAuthorization, withdraw: action.type === "withdraw" }) : undefined;
        plans.set(entity.id, { id: action.actionId, seat: decision.seat, deploymentId: entity.id, type: action.type,
          candidateId: decision.candidateId, candidateVersion: decision.version,
          ...(action.parameters?.tacticBinding === undefined ? {} : { tacticDigest: digestOf(action.parameters.tacticBinding) }),
          from, until, authorization: options.engagementAuthorization, contactFire: options.contactFire, lanes: route?.lanes ?? [], leg: 0, elapsed: 0, encounters: [], priority: action.priority,
          ...(route ? { route: { source: route.source, plannedSeconds: route.plannedSeconds } } : {}),
          ...(targetObjectives.length ? { objectives: targetObjectives as string[] } : {}), ...(typeof delaySeconds === "number" ? { delaySeconds } : {}) });
      }
    }
  }
  if (rules.groundFronts) for (const unit of doc.entities) {
    if (plans.has(unit.id) || unit.status==='destroyed' || !unit.readiness) continue;
    const seat=effectiveSeat(state.formations,state.commandAssignments,unit.formationNodeId) ?? `${unit.side}:hq`;
    plans.set(unit.id,{id:`local-defense:${unit.id}`,implicit:true,seat,type:'hold',deploymentId:unit.id,
      candidateId:'',from:unit.readiness.settledSecond,until:closing,authorization:'self-defense',lanes:[],leg:0,elapsed:0,encounters:[]});
  }
  return plans;
}

export function createR2CampaignMovement(opening: CampaignState, frozen: FrozenOrders, config: R2CampaignRules, rules: ReadinessRules,
  closing: number, recon?: ReconTrialConstraints, resumed?: Resumed, context?:GroundContext) {
  const actions = actionsFor(opening, frozen, config, closing, recon, resumed);
  const travel = scheduledTravel(config, rules);
  const travelers = new Map<string, Action>();
  function queueTravel(state: CampaignState, legs: readonly ScheduledTravelLeg[]) {
    travel.add(legs);
    const queued = new Set<string>();
    for (const leg of legs) {
      if (leg.retreat && queued.has(leg.deploymentId)) continue;
      queued.add(leg.deploymentId);
      const unit = findDeploymentEntity(state.deployments!, leg.deploymentId)!;
      const original = actions.get(unit.id);
      const seat = original?.seat ?? effectiveSeat(state.formations, state.commandAssignments, unit.formationNodeId) ?? `${unit.side}:hq`;
      travelers.set(unit.id, { seat, id: leg.actionId, type: leg.mode === "withdraw" ? "withdraw" : original?.type ?? "move",
        deploymentId: unit.id, from: leg.path.fromSecond, until: travel.until(unit.id)!, candidateId: original?.candidateId ?? "",
        authorization: leg.mode === "withdraw" ? "avoid" : original?.authorization ?? "self-defense", contactFire: leg.retreat ? false : original?.contactFire,
        priority: original?.priority, lanes: [], leg: 0, elapsed: 0, encounters: [] });
    }
  }
  const movements: Array<{ actionId: string; deploymentId: string; from: GeoPoint; to: GeoPoint; fromSecond: number; toSecond: number; laneId: string }> = [];
  let cursor = readinessSecond(opening.hour);
  const fronts = openR2Fronts();
  const ground=config.groundFronts && groundScheduler(config,rules,frozen,context ?? missing('GROUND_CONTEXT_REQUIRED'),actions,fronts,closing);
  const ranged = config.distanceModel === 'range-v1';
  const blocked = new Set<string>();
  const standoffs = new Set<string>();
  const fought = new Map<string, { ended: number; separated?: number; series?:string }>();
  const screened = new Map<string, number>();
  const reviewedAt = new Map<string, number>();
  const initiates = (row: Action) => ["attack", "move", "march", "advance", "screen"].includes(row.type);
  const watching = (row: Action) => blocked.has(row.deploymentId) || ["defend", "hold", "delay", "screen"].includes(row.type);
  const attacks = (row:Action) => row.authorization === 'active' && row.type !== 'screen' &&
    (initiates(row) || ranged && ['defend','hold','delay'].includes(row.type));
  const pairId = (red: { actionId: string; deploymentId: string }, blue: { actionId: string; deploymentId: string }) =>
    digestOf([red.actionId, red.deploymentId, blue.actionId, blue.deploymentId]);
  const observationSeats = new Set([...actions.values()].filter(row => (initiates(row) || config.groundFronts?.version==='ground-fronts-v3') &&
    (row.authorization === "active" || row.authorization === "screen" && row.contactFire)).map(row => row.seat));
  const observationChanges = contactReportChanges(opening, observationSeats).filter(second => second > cursor && second < closing);
  const actor = (id: string, second: number) => {
    if (travel.active(id, second)) return travelers.get(id);
    const arrival = travel.arrival(id, second), traveler = travelers.get(id);
    if (arrival && traveler) return { ...traveler, until: closing };
    const action = actions.get(id);
    return action && action.from <= second && action.until > second && !action.stopped ? action : undefined;
  };
  function advance(state: CampaignState, paths: Map<string, R2TrajectorySegment>, second: number) {
    if (cursor >= second) return state;
    for (const action of actions.values()) {
      if (!actor(action.deploymentId, cursor) || travel.active(action.deploymentId, cursor) || travel.arrival(action.deploymentId, cursor) || fronts.held(action.deploymentId) || paths.has(action.deploymentId)) continue;
      const unit = findDeploymentEntity(state.deployments!, action.deploymentId)!;
      const previous = unit.readiness!;
      if (previous.settledSecond > cursor) continue;
      const firing = action.firing && action.firing.until > cursor ? action.firing : undefined;
      if (!firing && !watching(action)) continue;
      if (previous.settledSecond < cursor && firing) unit.readiness = advanceReadiness(previous, rules, {
        id: `wait:${digestOf([unit.id, cursor])}`, fromSecond: previous.settledSecond, toSecond: cursor, activity: "hold",
      }).state;
      const from = unit.readiness!.settledSecond;
      const distance = firing && ranged ? rangeV1(haversineKm(unit.location,findDeploymentEntity(state.deployments!,firing.targetId)!.location)) : undefined;
      const result = advanceReadiness(unit.readiness!, rules, { distanceIntensity: distance?.intensity, id: `activity:${digestOf([unit.id, action.id, from, second])}`,
        fromSecond: from, toSecond: second, ...(firing ? { activity: "engage", intensity: "low", action: "attack" } : { activity: "hold" }) });
      unit.readiness = result.state;
      if (result.state.settledSecond > cursor) {
        action.started ??= cursor;
        action.ended = result.state.settledSecond;
        if (firing) (action.fire ??= []).push({ fromSecond: cursor, toSecond: result.state.settledSecond,
          basisRef: firing.basisRef, resourceRef: firing.resourceRef, ...(distance ? {distance} : {}), supply: result.supply });
      }
      if (firing && result.status !== "completed") {
        action.firing = undefined;
        (action.contactNotes ??= []).push({ second: cursor, reason: result.reason ?? "contact-fire-stopped" });
      }
    }
    const arrivals: { id: string; location: GeoPoint; readinessAtSecond: number; laneId: string; arrived: boolean }[] = [];
    for (const [id, path] of paths) {
      if (path.fromSecond >= second) continue;
      const action = actions.get(id)!;
      const lane = action.lanes[action.leg]!;
      const unit = findDeploymentEntity(state.deployments!, id)!;
      const readiness = unit.readiness!;
      if (readiness.settledSecond > path.fromSecond) missing("R2_MOVEMENT_WINDOW_CONFLICT");
      if (readiness.settledSecond < path.fromSecond) {
        unit.readiness = advanceReadiness(readiness, rules, { id: `wait:${digestOf([id, path.fromSecond])}`, fromSecond: readiness.settledSecond,
          toSecond: path.fromSecond, activity: "hold" }).state;
      }
      const result = advanceReadiness(unit.readiness!, rules, { id: `route:${digestOf([id, action.id, lane.id, path.fromSecond])}`,
        fromSecond: path.fromSecond, toSecond: Math.min(path.toSecond, second), activity: "move", action: action.type === "withdraw" ? "withdraw" : "move" });
      unit.readiness = result.state;
      const ended = result.state.settledSecond;
      if (ended > path.fromSecond) {
        const delta = ended - path.fromSecond;
        const arrived = action.elapsed + delta === lane.durationSeconds;
        const to = arrived ? lane.to : r2PointAt(lanePath(lane, path.fromSecond - action.elapsed), ended);
        arrivals.push({ id, location: to, readinessAtSecond: ended, laneId: lane.id, arrived });
        movements.push({ actionId: action.id, deploymentId: id, from: path.from, to, fromSecond: path.fromSecond, toSecond: ended, laneId: lane.id });
        action.started ??= path.fromSecond;
        action.ended = ended;
        action.elapsed += delta;
        if (arrived) { action.leg++; action.elapsed = 0; }
      }
      if (result.status !== "completed") action.stopped = result.reason ?? "movement-stopped";
    }
    if (arrivals.length) {
      state = moveDeployments(state, arrivals);
      for (const row of arrivals) reassessLane(state, config.lanes, row.id, row.laneId, row.arrived);
    }
    return travel.advance(state, cursor, second, (leg, from, to) => {
      const action = actions.get(leg.deploymentId);
      if (action?.id === leg.actionId) { action.started ??= cursor; action.ended = second; }
      movements.push({ actionId: leg.actionId, deploymentId: leg.deploymentId, laneId: leg.laneId, from, to, fromSecond: cursor, toSecond: second });
    });
  }
  function next(initial: CampaignState): { state: CampaignState; encounter?: R2IsolatedEncounter } {
    let state = initial;
    while (true) {
      const settled = fronts.closeAt(cursor);
      if (settled) return { state, encounter: settled };
      if (cursor >= closing) break;
      const doc = ensureDeploymentDocument(state);
      state = { ...state, deployments: doc };
      let boundary = Math.min(travel.next(cursor), fronts.nextBoundary(cursor), observationChanges.find(second => second > cursor) ?? closing);
      for (const action of actions.values()) {
        if (action.from > cursor) boundary = Math.min(boundary, action.from);
        const current = actor(action.deploymentId, cursor);
        if (!current || travel.active(action.deploymentId, cursor) || travel.arrival(action.deploymentId, cursor)) continue;
        boundary = Math.min(boundary, current.until);
        const unit = findDeploymentEntity(doc, action.deploymentId)!;
        const firing = action.firing;
        if (firing && firing.until > cursor) {
          const target = findDeploymentEntity(doc, firing.targetId);
          const instant = { fromSecond: cursor, toSecond: cursor + 1 };
          const point = (location: GeoPoint) => ({ ...instant, from: location, to: location });
          if (!target || !actor(target.id, cursor) || !r2RangeWindow(point(unit.location), point(target.location), instant, firing.rangeKm, firing.rangeKm < 30) ||
              campaignContactEvidence(state, action, target.formationNodeId, cursor, target.location)?.basisRef !== firing.reportRef) action.firing = undefined;
        }
        if (unit.readiness!.settledSecond > cursor) boundary = Math.min(boundary, unit.readiness!.settledSecond);
        else if (action.firing && action.firing.until > cursor) boundary = Math.min(boundary, action.firing.until);
        else if (action.deployedAt && action.deployedAt > cursor) boundary = Math.min(boundary,action.deployedAt);
        else if (!blocked.has(action.deploymentId) && !fronts.held(action.deploymentId) && action.lanes[action.leg]) boundary = Math.min(boundary, cursor + action.lanes[action.leg]!.durationSeconds - action.elapsed);
      }
      const paths = new Map<string, R2TrajectorySegment>();
      const trajectories = doc.entities.flatMap(unit => {
        const action = actor(unit.id, cursor);
        if (!action || (unit.readiness?.settledSecond ?? cursor) > cursor) return [];
        const trip = travel.active(unit.id, cursor);
        if (trip) return [{ deploymentId: unit.id, actionId: action.id, side: unit.side,
          segments: [{ fromSecond: cursor, toSecond: boundary, from: unit.location, to: travel.pointAt(trip, boundary), corridor: travel.corridor(trip) }] }];
        const lane = blocked.has(unit.id) || travel.arrival(unit.id, cursor) || fronts.held(unit.id) ||
          (action.deployedAt ?? 0)>cursor || action.firing && action.firing.until > cursor ? undefined : action.lanes[action.leg];
        const segment = { fromSecond: cursor, toSecond: boundary, from: unit.location,
          to: lane ? r2PointAt(lanePath(lane, cursor - action.elapsed), boundary) : unit.location, ...(lane?.corridor ? { corridor: lane.corridor } : {}) };
        if (lane) paths.set(unit.id, segment);
        return [{ deploymentId: unit.id, actionId: action.id, side: unit.side, segments: [segment] }];
      });
      const scan = { fromSecond: cursor, toSecond: boundary };
      const segments = new Map(trajectories.map(row => [row.deploymentId, row.segments[0]!]));
      if (ground) {
        const batch=ground.schedule(state,paths,cursor,boundary,actor,segments);
        state=batch.state;
        if (batch.booked) continue;
        state=advance(state,paths,batch.boundary);
        cursor=batch.boundary;
        continue;
      }
      const episodes = computeR2ContactEpisodes(trajectories, scan, config.distanceModel);
      const candidates = episodes.flatMap(episode => {
        const pair = pairId(episode.red, episode.blue), last = fought.get(pair);
        const close = episode.encounter[0];
        const outsideAtStart = !close || close.fromSecond > cursor;
        if (last && outsideAtStart && cursor > last.ended) last.separated ??= cursor;
        const exit = episode.encounter.find(window => window.fromSecond === cursor)?.toSecond;
        if (last && last.separated === undefined && exit !== undefined && exit < boundary) boundary = exit;
        const red = actor(episode.red.deploymentId, cursor)!, blue = actor(episode.blue.deploymentId, cursor)!;
        const redPath = segments.get(red.deploymentId)!, bluePath = segments.get(blue.deploymentId)!;
        for (const actor of [red,blue]) {
          const key=`${pair}:${actor.deploymentId}`;
          if ((screened.get(key) ?? Infinity)>=cursor) continue;
          const radius=config.contactFireProfiles?.[actor.deploymentId]?.rangeKm ?? 8;
          if (r2RangeWindow(redPath,bluePath,scan,radius,radius<30)?.fromSecond!==cursor) screened.delete(key);
        }
        return ([[red, blue, redPath, bluePath], [blue, red, bluePath, redPath]] as const).flatMap(([actor, target, line, other]) => {
          const ownTravel = travel.active(actor.deploymentId, cursor) ?? travel.arrival(actor.deploymentId, cursor);
          const targetTravel = travel.active(target.deploymentId, cursor) ?? travel.arrival(target.deploymentId, cursor);
          // 与刚结算的同一对位保持接触，不等于又发生一次拦截。新对位仍按原规则复核。
          if (ranged && (travel.leaving(ownTravel, target.deploymentId) || travel.leaving(targetTravel, actor.deploymentId))) return [];
          const passive = ranged && !attacks(actor) && !attacks(target) && !standoffs.has(pair);
          if ((!passive && !initiates(actor) && !attacks(actor)) || fronts.held(actor.deploymentId) && !targetTravel) return [];
          const profile = config.contactFireProfiles && Object.hasOwn(config.contactFireProfiles, actor.deploymentId)
            ? config.contactFireProfiles[actor.deploymentId] : undefined;
          const direct = (attacks(actor) || passive) && close && (ranged || !last || last.separated !== undefined && close.fromSecond > last.separated) ? close : undefined;
          const fireKey = `${pair}:${actor.deploymentId}`;
          const screen = !fronts.held(actor.deploymentId) && actor.contactFire && ["active", "screen"].includes(actor.authorization) && !screened.has(fireKey) &&
            !(actor.firing && actor.firing.until > cursor) && r2RangeWindow(line, other, scan, profile?.rangeKm ?? 8, profile?.rangeKm !== 30);
          const targetId = findDeploymentEntity(doc, target.deploymentId)!.formationNodeId;
          return ([{ mode: "direct", window: direct }, { mode: "disturbance", window: screen }] as const).flatMap(({ mode, window }) => {
            if (!window || window.fromSecond >= boundary) return [];
            const key = `${fireKey}:${mode}`;
            if (reviewedAt.get(key) === window.fromSecond) return [];
            const report = ranged && mode === 'direct' ? localContact(pair,targetId,window.fromSecond) :
              campaignContactEvidence(state, actor, targetId, window.fromSecond, r2PointAt(other, window.fromSecond));
            return report ? [{ a: actor, b: target, pair, last, key, fireKey, mode, report, window, profile, ownTravel, targetTravel }] : [];
          });
        });
      }).sort((x, y) => x.window.fromSecond - y.window.fromSecond || (x.mode === y.mode ? 0 : x.mode === "direct" ? -1 : 1) ||
        (x.a.priority ?? 0) - (y.a.priority ?? 0) || x.key.localeCompare(y.key));
      const candidate = candidates.find(row => row.window.fromSecond < boundary);
      if (!candidate) {
        state = advance(state, paths, boundary);
        cursor = boundary;
        continue;
      }
      const { a, b, mode, report, window, profile, last, pair, key, fireKey, ownTravel, targetTravel } = candidate;
      const fromSecond = window.fromSecond;
      state = advance(state, paths, fromSecond);
      cursor = fromSecond;
      reviewedAt.set(key, fromSecond);
      if (a.stopped || b.stopped) continue;
      const origin = findDeploymentEntity(state.deployments!, a.deploymentId)!;
      const target = findDeploymentEntity(state.deployments!, b.deploymentId)!;
      const local = ranged && mode === 'direct';
      if (!local && campaignContactEvidence(state, a, target.formationNodeId, fromSecond, target.location)?.basisRef !== report.basisRef) continue;
      const instant = { fromSecond, toSecond: fromSecond + 1 };
      const point = (location: GeoPoint) => ({ ...instant, from: location, to: location });
      if (!r2RangeWindow(point(origin.location), point(target.location), instant, local ? 10 : mode === 'direct' ? 2 : profile?.rangeKm ?? 8, !local)) continue;
      if (local && !attacks(a)) {
        standoffs.add(pair);
        for (const row of [a,b]) {
          const avoid = row.authorization === 'avoid';
          (row.contactNotes ??= []).push({second:fromSecond,reason:avoid?'range-avoid':'range-standoff'});
          const path = paths.get(row.deploymentId);
          if (path && !(avoid && row.type === 'withdraw')) blocked.add(row.deploymentId);
        }
        continue;
      }
      const basisRef = `contact-${digestOf([pair, fromSecond, report.basisRef, mode])}`;
      if (mode === "disturbance") {
        screened.set(fireKey, fromSecond);
        if (!profile) { (a.contactNotes ??= []).push({ second: fromSecond, reason: "R2_CONTACT_FIRE_PROFILE_REQUIRED" }); continue; }
        const scale = ranged ? rangeV1(haversineKm(origin.location,target.location))?.factors.fireSupport : 1;
        if (!scale) continue;
        const until = Math.min(window.toSecond, boundary, a.until, fromSecond + Math.round(profile.durationSeconds*scale));
        if (until <= fromSecond) continue;
        const resourceRef = `scenario-contact-fire:${a.deploymentId}`;
        const receipt = checkCampaignContact(state, rules, a, { second: fromSecond, encounter: false, mode, observation: report,
          durationSeconds: until - fromSecond, resourceRef });
        if (receipt.disturbance && ownTravel) throw new R2TravelConflict(fromSecond, ownTravel.laneId, ownTravel.mode);
        if (receipt.disturbance) a.firing = { until: fromSecond + receipt.disturbance.durationSeconds!, basisRef, resourceRef,
          reportRef: report.basisRef, targetId: b.deploymentId, rangeKm: profile.rangeKm };
        else (a.contactNotes ??= []).push({ second: fromSecond, reason: receipt.receipt.reason });
        continue;
      }
      const booked = fronts.held(b.deploymentId);
      const continuing = local && last?.ended === fromSecond;
      const deploy = !continuing && (ownTravel || targetTravel || paths.has(a.deploymentId) || !booked && paths.has(b.deploymentId)) ? config.deploymentSeconds : 0;
      const deployedSecond = fromSecond + deploy;
      const length = local ? Math.min(900,config.engagementSeconds) : config.engagementSeconds;
      const toSecond = Math.min(closing, deployedSecond + length, booked ? fronts.get(booked.id)!.contact.toSecond : Infinity);
      if (Math.min(a.until, b.until, toSecond) <= deployedSecond) {
        if (local) for (const row of [a,b]) {
          if (paths.has(row.deploymentId)) blocked.add(row.deploymentId);
          (row.contactNotes ??= []).push({second:fromSecond,reason:'range-deploy-pending'});
        }
        continue;
      }
      const fireCheck = { second: fromSecond, encounter: true, mode, durationSeconds: toSecond - deployedSecond } as const;
      const first = checkCampaignContact(state, rules, a, { ...fireCheck, observation: report, resourceRef: a.deploymentId });
      const conflict = ownTravel ?? targetTravel;
      if (conflict && (first.direct || first.receipt.action === "needs-ruling")) throw new R2TravelConflict(fromSecond, conflict.laneId, conflict.mode);
      if (!first.direct) {
        if (local) for (const row of [a,b]) if (paths.has(row.deploymentId)) blocked.add(row.deploymentId);
        (a.contactNotes ??= []).push({ second: fromSecond, reason: first.receipt.reason }); continue;
      }
      if (!booked && !checkCampaignContact(state, rules, b, { ...fireCheck, underAttack: true, resourceRef: b.deploymentId,
        observation: { ...report, basisRef, targetRef: a.deploymentId } }).direct) {
        missing("R2_CONTACT_DEFENDER_EFFECTS_REQUIRE_RULING");
      }
      const party = (action: Action): FrontParty => ({ deploymentId: action.deploymentId, actionId: action.id,
        seat: action.seat, evidence: { observedFireFraction: 1 }, arrivedSecond: fromSecond, readySecond: deployedSecond,
        untilSecond: action.until, priority: action.priority ?? 0, observedSecond: fromSecond, basisRef });
      a.firing = undefined;
      if (booked) { fronts.attach(booked.id, booked.side === "a" ? "b" : "a", party(a)); continue; }
      b.firing = undefined;
      const id = `r2-${digestOf([pair, fromSecond]).slice(0, 24)}`;
      fronts.start({ id, contact: { fromSecond: deployedSecond, toSecond },
        fire: { basisRef, knownSecond: fromSecond, ...(local ? {series:continuing ? last?.series ?? id : id} : {reportRef:report.basisRef}),
          ...(last?.separated !== undefined ? { separation: { basisRef: `position-${pair}-${last.separated}`, atSecond: last.separated } } : {}) },
        scene: config.scene, intensity: { intent: "deliberate" }, a: party(a), b: party(b),
        objectives: config.objectives.filter(goal => a.objectives?.includes(goal.id) || b.objectives?.includes(goal.id)).map(goal => ({ ...goal,
          claimants: (["a", "b"] as const).filter(side => (side === "a" ? a : b).objectives?.includes(goal.id)) })),
        ...(b.delaySeconds !== undefined ? { delay: { actionId: b.id, secondsRequired: b.delaySeconds } } : {}) }, party(a), party(b));
    }
    ground?.finish(state);
    return { state };
  }
  function settle(event: R2IsolatedEncounter, state: CampaignState, outcome: string, exposed: ReadonlySet<string>) {
    fronts.finish(event.id);
    const roster = event.participants ?? (["a", "b"] as const).map(side => ({ ...event[side], side, fromSecond: event.contact.fromSecond, toSecond: event.contact.toSecond }));
    for (const member of roster) {
      const { side } = member;
      const action = actions.get(member.deploymentId)!;
      const opposing = roster.filter(row => row.side !== side);
      for (const other of opposing) if (member.fromSecond < other.toSecond && other.fromSecond < member.toSecond) {
        const first = action.seat.startsWith("red:") ? member : other, second = first === member ? other : member;
        fought.set(pairId(first, second), { ended: event.contact.toSecond, series:event.fire.series });
      }
      if (!exposed.has(member.deploymentId)) continue;
      action.encounters.push(event.id);
      action.started ??= member.fromSecond;
      action.ended = member.toSecond;
      const moved = (findDeploymentEntity(state.deployments!, action.deploymentId)?.readiness?.settledSecond ?? event.contact.toSecond) > event.contact.toSecond;
      const defeated = side === "a" ? outcome.startsWith("b-") : outcome.startsWith("a-");
      const stationaryDefense=config.groundFronts?.version==='ground-fronts-v3' && !moved && !action.lanes[action.leg] && !outcome.endsWith('-decisive');
      if (moved || defeated && !stationaryDefense) action.stopped = defeated ? "combat-disengagement" : "combat-movement";
    }
  }
  return { next, settle, queueTravel, movements, coverage:ground?.records, receipts: (state: CampaignState) => [...actions.values()].filter(row=>!row.implicit || row.encounters.length).map(row => {
    const location = state.deployments && findDeploymentEntity(state.deployments, row.deploymentId)?.location;
    const objectives = (row.objectives ?? []).map(id => ({ id, reached: !!location && at(location, config.objectives.find(goal => goal.id === id)!.point) }));
    return { seat: row.seat, deploymentId: row.deploymentId,
      actionId: row.id, candidateId: row.candidateId, candidateVersion: row.candidateVersion, tacticDigest: row.tacticDigest,
      status: row.stopped || blocked.has(row.deploymentId) ? 'stopped' : row.started !== undefined ? 'executed' : 'not-executed',
      reason: row.stopped ?? (blocked.has(row.deploymentId) ? row.contactNotes?.at(-1)?.reason : undefined),
      fromSecond: row.started, toSecond: row.ended, encounters: row.encounters, objectives,
      ...(row.route ? { route: row.route } : {}), ...(row.fire?.length ? { disturbance: row.fire } : {}),
      ...(row.contactNotes?.length ? { contactNotes: row.contactNotes } : {}) };
  }) };
}