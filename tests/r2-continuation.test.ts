import assert from "node:assert/strict";
import test from "node:test";
import { ensureDeploymentDocument, findDeploymentEntity } from "../src/deployment/deployments.js";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { runR2IsolatedRound, sealR2IsolatedRound } from "../src/simulation/r2-isolated-round.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { makeTempDir } from "./helpers.js";
import { a, b, components, contact, fixture, freeze, lane } from "./r2-isolated-helpers.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

function setup(options: { noArmor?: boolean; fallback?: boolean; missing?: boolean; autoWithdraw?: boolean;
  blocked?: boolean; paid?: boolean } = {}) {
  const state = buildTimelineRounds().openingState;
  const root = makeTempDir("r2-continuation");
  const readiness = fixture("readiness-r2").rules.readiness;
  const ready = parseReadinessRules(readiness);
  const start = state.hour * 3600;
  state.deployments = ensureDeploymentDocument(state);
  for (const id of [a, b]) {
    const unit = findDeploymentEntity(state.deployments, id)!;
    unit.readiness = { ...initializeReadiness(ready, start), route: { evaluatedSecond: start, throughput: 3,
      supply: "normal", withdrawal: "open", source: { kind: "graph", revision: "start" } } };
    state.formations.nodes.find(n => n.id === id)!.direct.personnel = { status: "known", value: 20 };
  }
  findDeploymentEntity(state.deployments, b)!.location = { lon: 9.65, lat: 50.56 };
  const data = components(state), tactics = fixture("tactics-r2");
  data[0].value.templates.vehicle.vector.antiArmor = 2;
  if (options.noArmor) {
    data[0].value.models.truck = { ...data[0].value.models.tank, armor: 0 };
    state.formations.nodes.find(n => n.id === b)!.direct.equipment = { truck: { status: "known", value: 10 } };
  }
  const card = tactics.presets.find((row: { id: string }) => row.id === "armor-first");
  card.exchange = [["antiArmor", "infantry", 20]];
  if (options.fallback) card.fallback = "balanced";
  const road = lane();
  if (options.missing) road.access.arrival = "no-proof";
  if (options.autoWithdraw) Object.assign(road, { withdrawalFor: "blue" });
  const dynamicGround = fixture("dynamic-r2");
  if (options.blocked) {
    dynamicGround.scene.blockedFraction = 1;
    data[0].value.models.tank.penetration = 1;
  }
  if (options.paid) {
    delete card.exchange;
    card.cost = { supply: 1 };
    tactics.enhancements.fireSupply.target = "antiArmor";
  }
  state.combatRules = writeCombatManifest(root, { schemaVersion: 1, version: "R2", synthetic: true, components: data,
    rules: { readiness, tactics, dynamicGround, isolatedOperations: { lanes: [road] } } });
  const run = (secondsLeft: number, roll: number, command: Parameters<typeof freeze>[1] = {}) => {
    const event = contact(state);
    const end = start + 14400 - secondsLeft;
    event.contact = { fromSecond: end - 120, toSecond: end };
    return runR2IsolatedRound(root, state, freeze(state, { ...command, tactics }), state.hour + 4, [event], () => roll);
  };
  return { run, root, state };
}

const noDraw = () => assert.fail("后续核销不得重掷");
function reload(result: ReturnType<typeof runR2IsolatedRound>) {
  sealR2IsolatedRound(result, "review");
  return JSON.parse(JSON.stringify(result.candidateState)) as typeof result.candidateState;
}

test("轮末决定性败方不能读档后原地再战；有冻结撤令则先撤，重试不重复扣账", () => {
  for (const roll of [1, 100]) {
    const noRoute = setup().run(1, roll);
    assert.throws(() => sealR2IsolatedRound(noRoute, "review"), { code: "NEEDS_RULING" });
    const { run, root } = setup();
    const next = reload(run(0, roll));
    assert.equal(next.r2PendingWithdrawals?.[0]?.deploymentId, roll === 1 ? b : a);
    assert.throws(() => runR2IsolatedRound(root, next, freeze(next), 24, [contact(next)], noDraw), { code: "NEEDS_RULING" });
    assert.throws(() => runR2IsolatedRound(root, next, freeze(next, { hold: true }), 24, [], noDraw), { code: "NEEDS_RULING" });
    if (roll === 1) continue;
    const retry = () => runR2IsolatedRound(root, next, freeze(next, { withdraw: a }), 24, [], noDraw);
    const result = retry();
    assert.deepEqual(retry(), result);
    const after = reload(result);
    assert.equal(after.r2PendingWithdrawals, undefined);
    assert.equal(next.r2PendingWithdrawals!.length, 1);
    assert.equal(result.withdrawals![0]!.diceDigest, next.r2PendingWithdrawals![0]!.diceDigest);
    assert.deepEqual(findDeploymentEntity(after.deployments!, a)!.location, lane().to);
    assert.deepEqual(after.lossLedger, next.lossLedger);
    reload(runR2IsolatedRound(root, after, freeze(after, { hold: true }), 28, [], noDraw));
  }
});

test("强制撤退可跨轮续走，剩余路程只核销一次", () => {
  const { run, root } = setup({ autoWithdraw: true });
  const first = run(1, 100);
  assert.equal(first.receipts[0]!.effects.motion.a.status, "partial");
  const next = reload(first);
  assert.equal(next.r2PendingWithdrawals![0]!.elapsed, 1);
  const displaced = structuredClone(next);
  findDeploymentEntity(displaced.deployments!, a)!.location.lon += 0.001;
  assert.throws(() => runR2IsolatedRound(root, displaced, freeze(displaced), 24, [], noDraw), { code: "NEEDS_RULING" });
  const result = runR2IsolatedRound(root, next, freeze(next, { hold: true }), 24, [], noDraw);
  const after = reload(result);
  assert.deepEqual(findDeploymentEntity(after.deployments!, a)!.location, lane().to);
  assert.equal(findDeploymentEntity(after.deployments!, a)!.readiness!.route!.evaluatedSecond, 72000 + 1199);
});

test("推进中、恰好到达和提前到达按新地点重算通路，缺图不能复用出发地通路", () => {
  for (const left of [1, 1200, 1201, 14280]) {
    const { run, root } = setup();
    const next = reload(run(left, 25, { advance: true }));
    const route = findDeploymentEntity(next.deployments!, a)!.readiness!.route!;
    assert.equal(route.source.revision, "new-road");
    assert.equal(route.supply, left < 1200 ? "limited" : "cutoff");
    assert.equal(route.evaluatedSecond, 72000 - Math.max(0, left - 1200));
    reload(runR2IsolatedRound(root, next, freeze(next, { hold: true }), 24, [], noDraw));
  }
  assert.throws(() => setup({ missing: true }).run(1200, 25, { advance: true }), { code: "NEEDS_RULING" });
});

test("无装甲目标不得兑换闲置反装甲，允许预先批准回退；有装甲照常兑换", () => {
  const command = { preset: "armor-first" };
  for (const options of [{ noArmor: true }, { blocked: true }, { noArmor: true, paid: true }]) {
    assert.throws(() => setup(options).run(14280, 50, command), { code: "NEEDS_RULING", message: /冻结战术/ });
  }
  const result = setup({ noArmor: true, fallback: true }).run(14280, 50, command);
  const row = result.receipts[0]!;
  assert.equal(row.commitments[0]!.fallback?.preset, "balanced");
  assert.deepEqual(row.commitments[0]!.exchange, []);
  assert.equal(row.dice.table.weights[0], 42.8);
  reload(result);
  assert.equal(setup().run(14280, 50, command).receipts[0]!.commitments[0]!.exchange[0]!.spent, 4);
});
