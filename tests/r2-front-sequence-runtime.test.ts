import assert from "node:assert/strict";
import test from "node:test";
import { addReport } from "../src/intelligence/operations.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import { initializeStore } from "../src/storage/campaign-store.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { digestOf } from "../src/storage/digest.js";
import type { OrderAction } from "../src/orders/types.js";
import { makeTempDir } from "./helpers.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "./r2-campaign-helpers.js";
import { a, b } from "./r2-isolated-helpers.js";
import { openTimelineRuntime } from "./timeline-helpers.js";

const p = (lon: number, lat = 0) => ({ lon, lat });
const t = (seconds: number) => 20 - 145 / 3600 + seconds / 3600;

test("原令驱动同场分批接续、未投入预备免责；并行短场先结算，轮末经过相邻战场", () => {
  const sample = createR2CampaignSample();
  const saveDir = makeTempDir("r2-ordered-fronts");
  let opening = structuredClone(sample.openingState);
  const selection = sample.service.getCombatRules(sample.host).selection!;
  const config = selection.rules.r2Campaign as { frontage: number; deploymentSeconds: number; engagementSeconds: number; lanes: Array<Record<string, unknown>> };
  config.frontage = 30;
  config.deploymentSeconds = 0;
  config.engagementSeconds = 120;
  const reinf = "blue-relief", reserve = "blue-waits", flank = "blue-flank", defender = "red-flank", transit = "blue-transit";
  const copy = (existing: string, id: string, location: ReturnType<typeof p>) => {
    const node = structuredClone(opening.formations.nodes.find(row => row.id === existing)!);
    opening.formations.nodes.push({ ...node, id, name: id });
    opening.commandAssignments[id] = existing === a ? "blue:fulda" : "red:fulda";
    const entity = structuredClone(opening.deployments!.entities.find(row => row.id === existing)!);
    opening.deployments!.entities.push({ ...entity, id, formationNodeId: id, location });
  };
  const ally = p(10), enemy = p(10.01);
  opening.deployments!.entities.find(row => row.id === a)!.location = ally;
  opening.deployments!.entities.find(row => row.id === b)!.location = enemy;
  copy(a, reinf, ally); copy(a, reserve, ally);
  copy(a, flank, p(10, 0.06)); copy(b, defender, p(10.01, 0.06));
  copy(a, transit, p(9.985, 0.06));
  const sampleAccess = config.lanes.find(row => row.id === "blue-route-1")!.access;
  config.lanes.push({ id: "transit-lane", from: p(9.985, 0.06), to: p(10.04, 0.06), durationSeconds: 65, passable: true, access: sampleAccess });
  opening = syncUnitProjection(opening);
  opening = addReport(opening, { side: "blue", intelUnitId: "sim-main", description: "合成新位置报告", identification: "full",
    observedAtHour: opening.hour, targetUnitIds: [b], linkKind: "true", estimatedPosition: { ...enemy, errorRadiusKm: 0.1 },
    recipients: [{ seat: "blue:fulda", availableAtHour: opening.hour }] }).state;
  opening = addReport(opening, { side: "blue", intelUnitId: "sim-flank", description: "合成邻接交战", identification: "full",
    observedAtHour: opening.hour, targetUnitIds: [defender], linkKind: "true", estimatedPosition: { ...p(10.01, 0.06), errorRadiusKm: 0.1 },
    recipients: [{ seat: "blue:fulda", availableAtHour: opening.hour }] }).state;
  opening.combatRules = writeCombatManifest(saveDir, selection);
  initializeStore(saveDir, opening);
  const env = openTimelineRuntime({ saveDir, openingState: opening, rounds: [], frozenOrdersDigests: [], historyDigests: [] });
  const { host, service } = env;
  const blue: OrderAction[] = [
    { actionId: "first", type: "attack", targetUnit: a, startHour: t(0), endHour: t(50), parameters: { engagementAuthorization: "active" } },
    { actionId: "relief", type: "attack", targetUnit: reinf, startHour: t(25), priority: 0, parameters: { engagementAuthorization: "active" } },
    { actionId: "reserve", type: "attack", targetUnit: reserve, startHour: t(28), priority: 1, parameters: { engagementAuthorization: "active" } },
    { actionId: "flank", type: "attack", targetUnit: flank, startHour: t(10), endHour: t(42), parameters: { engagementAuthorization: "active" } },
    { actionId: "transit", type: "move", targetUnit: transit, startHour: t(80), parameters: { routeLaneIds: ["transit-lane"], engagementAuthorization: "avoid" } },
  ];
  const red: OrderAction[] = [
    { actionId: "hold-main", type: "defend", targetUnit: b, startHour: t(0) },
    { actionId: "hold-flank", type: "defend", targetUnit: defender, startHour: t(0) },
  ];
  openR2Round(service, host, opening.hour);
  const seats = Object.keys(env.principals).filter(key => key.includes(":")) as Array<"blue:fulda" | "red:fulda">;
  for (const seat of seats) submitR2Order(service, env.principals[seat]!, seat, opening.hour, "recon");
  publishR2Recon(service, host, opening.hour);
  for (const seat of seats) {
    const actions = seat === "blue:fulda" ? blue : seat === "red:fulda" ? red : undefined;
    if (!actions) submitR2Order(service, env.principals[seat]!, seat, opening.hour, "orders");
    else {
      const dm = env.principals[seat]!;
      const rec = service.actionRecord(dm, { operationId: `order-${seat}`, stage: "orders", seat,
        candidate: { kind: "command", units: actions.map(row => row.targetUnit!), actions } });
      service.actionConfirm(dm, { operationId: `confirm-${seat}`, intakeId: rec.intakeId, expectedVersion: 1 });
    }
  }
  service.freezeOrders(host, { operationId: "freeze-fronts" });
  const input = { ...sample.referee(opening.hour), rules: selection.rules, rulesDigest: digestOf(selection.rules) };
  const run = service.runTrial(host, { operationId: "try-fronts", refereeInput: input });
  assert.equal(run.status, "completed", JSON.stringify({ status: run.status, ...("errorCode" in run ? { code: run.errorCode, missing: run.missing } : {}) }));
  const result = service.store.readTrial(opening.hour, run.trialId)!.result;
  const resolved = result.r2!;
  assert.deepEqual(resolved.engagements.map(row => row.effects.motion.a.deploymentId), [flank, a]);
  const main = resolved.engagements[1]!;
  const booked = new Map(main.participants!.map(row => [row.deploymentId, row.exposure]));
  assert.equal(booked.get(a)?.shares, 30);
  assert.equal(booked.get(reinf)?.fromSecond, Math.round(t(50) * 3600));
  assert.equal(booked.get(reinf)?.shares, 30);
  assert.equal(booked.has(reserve), true);
  assert.equal(booked.get(reserve), undefined);
  assert.ok(main.lossInputs.some(pool => pool.deploymentId === reinf));
  assert.ok(!main.lossInputs.some(pool => pool.deploymentId === reserve || pool.deploymentId === transit));
  assert.ok(main.commitments.every(row => row.scope.engagementId === main.contest));
  assert.ok(resolved.movement.some(row => row.actionId === "transit" && row.toSecond === 20 * 3600 && row.to.lon === 10.04));
  assert.ok(!resolved.actions.find(row => row.deploymentId === transit)?.encounters.length);
  service.signTrial(host, { operationId: "sign-fronts" });
  service.publishRound(host, { operationId: "publish-fronts" });
});
