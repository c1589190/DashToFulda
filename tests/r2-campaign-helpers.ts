import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { addReport } from "../src/intelligence/operations.js";
import { initializeDeploymentReadiness } from "../src/readiness/formation.js";
import { parseReadinessRules } from "../src/readiness/rules.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import { initializeStore, loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { loadCombatManifest, writeCombatManifest } from "../src/storage/combat-resources.js";
import { digestOf } from "../src/storage/digest.js";
import { applyR2OpeningRoutes, r2CampaignRules } from "../src/simulation/r2-campaign-rules.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { OrderAction } from "../src/orders/types.js";
import type { Principal } from "../src/runtime/types.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { isSeatId, type SeatId } from "../src/model/types.js";
import { makeTempDir } from "./helpers.js";
import { a, b, components, fixture } from "./r2-isolated-helpers.js";
import { allNoneReconReferee, RECON_RULES, TOKENS } from "./runtime-helpers.js";
import { buildTimelineRounds, openTimelineRuntime } from "./timeline-helpers.js";

export const playerSeats = ["blue:fulda", "red:fulda"] as const;
export function createR2CampaignSample(options: { retreat?: boolean; redWithdrawal?: boolean; fuldaH0?: boolean; groundFronts?:boolean | {radius:number;meleeLossMultiplier?:number;durationBands?:[number,number][]} } = {}) {
  // 保留原有规则算例的公里距离；工作台演练从富尔达附近开局。
  const routePoint = (lon: number) => options.fuldaH0
    ? { lon: 9.64 + (lon - 10) / Math.cos(50.56 * Math.PI / 180), lat: 50.56 }
    : { lon, lat: 0 };
  const saveDir = makeTempDir("r2-campaign-acceptance");
  let opening = buildTimelineRounds().openingState;
  if (options.fuldaH0) opening.hour = 0;
  const readiness = fixture("readiness-r2").rules.readiness;
  const dynamicGround = fixture("dynamic-r2");
  dynamicGround.probability.decisiveShare = 0;
  const location = { blue: routePoint(10), red: routePoint(10.05) };
  const lanes = (["blue", "red"] as const).flatMap(side => (side === "blue" ? [10.06, 9.96] : [10.09, 10.12]).map((lon, i) => ({
    id: `${side}-route-${i + 1}`, from: location[side], to: routePoint(lon), durationSeconds: 3600, passable: true,
    ...(side === "red" && i === 1 && options.redWithdrawal ? { withdrawalFor: side } : {}),
    access: { side, transit: "depot", arrival: "depot", normalCapacity: 2, graph: { revision: "synthetic-network",
      coverage: { supply: true, withdrawal: true }, lanes: [], nodes: [{ id: "depot", depotCapacity: 2, withdrawalExit: true }] } },
  })));
  opening = initializeDeploymentReadiness(opening, parseReadinessRules(readiness));
  const openingRoutes = Object.fromEntries(opening.deployments!.entities.map(row => [row.id, {
    nodeId: "depot", normalCapacity: 2, graph: lanes.find(lane => lane.access.side === row.side)!.access.graph,
  }]));
  const radii:Record<string,{km:number;source:string}>={};
  if(typeof options.groundFronts==='object') radii[a]={km:options.groundFronts.radius,source:'estimate'};
  const lockedRules = { readiness, dynamicGround, tactics: fixture("tactics-r2"),
    r2Campaign: { schemaVersion: 1, enabled: true, scene: "plain", engagementSeconds: 120, deploymentSeconds: 20, pointsPerEffectiveSortie: 1, lanes, openingRoutes,
      ...(options.retreat ? {retreat:{version:'hub-v1',hubs:[{id:'west',side:'blue',point:routePoint(9.96)},
        {id:'east',side:'red',point:routePoint(10.12)}],seconds:Object.fromEntries(lanes.map(l=>[l.id,5400]))}} : {}),
      ...(options.groundFronts ? {groundFronts:{latitude:0,minimumKm:5,discoveryKm:20,pointWeightKm:0.1,maxLengthKm:2*Math.PI*30,
        radii,...(options.groundFronts===true ? {version:'ground-fronts-v1'} : {
          ...(options.groundFronts.durationBands ? {version:'ground-fronts-v3',durationBands:options.groundFronts.durationBands} : {version:'ground-fronts-v2'}),
          meleeLossMultiplier:options.groundFronts.meleeLossMultiplier??3})}}:{}),
      objectives: [{ id: "blue-goal", point: routePoint(10.06) }] } };
  opening.combatRules = writeCombatManifest(saveDir, { version: "R2", schemaVersion: 1, synthetic: true, components: components(opening), rules: lockedRules });
  for (const unit of opening.deployments!.entities) if (unit.id === a || unit.id === b) unit.location = location[unit.side];
  applyR2OpeningRoutes(opening, r2CampaignRules.parse(lockedRules.r2Campaign));
  opening = syncUnitProjection(opening);
  for (const [side, target] of [["blue", b], ["red", a]] as const) {
    opening = addReport(opening, { side, intelUnitId: `synthetic-${side}-contact`, observedAtHour: opening.hour, identification: "full", description: "合成接触报告",
      targetUnitIds: [target], linkKind: "true", estimatedPosition: { ...opening.units[target]!.location!, errorRadiusKm: 0.1 },
      recipients: [{ seat: `${side}:fulda`, availableAtHour: opening.hour }] }).state;
  }
  initializeStore(saveDir, opening);
  const env = openTimelineRuntime({ saveDir, openingState: opening, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  return { ...env, referee: (turn: number) => refereeFor(turn, lockedRules), seatIds: Object.keys(env.principals).filter(isSeatId) };
}

function refereeFor(turn: number, lockedRules: NonNullable<RefereeInput["rules"]>): RefereeInput {
  return { turn, targetTurn: turn + 4, synthetic: true, rulesVersion: "R2", rulesDigest: digestOf(lockedRules),
    rules: lockedRules, air: { adjudication: { superiority: { fulda: "contested", northag: "contested" }, availableSorties: { blue: 0, red: 0 } }, shares: [] },
    ground: { movements: [], engagements: [] }, strikes: [] };
}

/** 只重开本专项已创建的临时局；通用启动目录和用户战局不能用于联网验收。 */
export function reopenR2LiveSample(path: string) {
  const saveDir = realpathSync(path);
  const blocked = () => Object.assign(Error("LIVE_RESUME_SCOPE_INVALID"), { code: "LIVE_RESUME_SCOPE_INVALID" });
  if (dirname(saveDir) !== realpathSync(tmpdir()) || !/^dash-r2-campaign-acceptance-[A-Za-z0-9]+$/.test(basename(saveDir)) ||
      !existsSync(join(saveDir, "live-acceptance-profiles.json"))) throw blocked();
  const { state: openingState } = loadPublishedCampaign(saveDir, { log: false });
  if (openingState.hour !== 16 || openingState.combatRules?.version !== "R2" || openingState.campaignId !== buildTimelineRounds().openingState.campaignId) throw blocked();
  const manifest = loadCombatManifest(saveDir, openingState.combatRules);
  if (!manifest.synthetic || !r2CampaignRules.safeParse(manifest.rules.r2Campaign).success) throw blocked();
  const restart = () => new DecisionRuntimeService({ saveDir });
  const service = restart();
  const host = service.authenticate(TOKENS.host);
  if (service.store.readRound(openingState.hour)?.phase !== "orders_intake") throw blocked();
  return { saveDir, openingState, service, host, restart,
    referee: (turn: number) => refereeFor(turn, manifest.rules), seatIds: [] as SeatId[], principals: {} as Record<string, Principal> };
}

export function appointR2Agents(env: ReturnType<typeof createR2CampaignSample>) {
  return playerSeats.map(seat => {
    const token = randomUUID();
    const participantId = `sim-${randomUUID()}`;
    env.service.assignParticipant(env.host, { operationId: `agent-${seat}`, participantId, displayName: "合成决策人", kind: "agent", role: "dm", seat, credential: token });
    return { seat, token, participantId };
  });
}

export function openR2Round(service: DecisionRuntimeService, host: Principal, hour: number) {
  service.openRound(host, { operationId: `open-${hour}`, reconRules: RECON_RULES, reconDeadlineHour: hour + 0.25 });
}

export function submitR2Order(service: DecisionRuntimeService, principal: Principal, seat: SeatId, hour: number,
  stage: "recon" | "orders", action?: OrderAction) {
  const record = service.actionRecord(principal, { operationId: `record-${stage}-${hour}-${seat}`, stage, seat,
    candidate: stage === "recon" ? { kind: "none" } : action ? { kind: "command", units: [action.targetUnit!], actions: [action] } : { kind: "hold", units: [] } });
  service.actionConfirm(principal, { operationId: `confirm-${stage}-${hour}-${seat}`, intakeId: record.intakeId, expectedVersion: 1 });
}

export function publishR2Recon(service: DecisionRuntimeService, host: Principal, hour: number) {
  service.freezeRecon(host, { operationId: `freeze-recon-${hour}` });
  service.publishRecon(host, { operationId: `publish-recon-${hour}`, referee: allNoneReconReferee(hour) });
}
