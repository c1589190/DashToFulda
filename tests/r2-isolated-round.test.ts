import assert from "node:assert/strict";
import { cpSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ensureDeploymentDocument, findDeploymentEntity } from "../src/deployment/deployments.js";
import { bindTacticBeforeConfirmation } from "../src/tactics/binding.js";
import { parseTacticRules } from "../src/tactics/rules.js";
import { activeSeats } from "../src/model/types.js";
import type { CampaignState } from "../src/model/campaign.js";
import { freezeOrders } from "../src/orders/freeze.js";
import type { OrderCandidate } from "../src/orders/types.js";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { runR2IsolatedRound, sealR2IsolatedRound, verifyR2IsolatedSeal,
  type R2IsolatedEncounter, type R2IsolatedRound } from "../src/simulation/r2-isolated-round.js";
import { initializeStore, readCurrentPointer } from "../src/storage/campaign-store.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { readJsonFile, writeJsonAtomic } from "../src/storage/io.js";
import { replayR2IsolatedRound } from "../src/timeline/replay.js";
import { resolveReplayR2Dice } from "../src/timeline/replay-r2-dice.js";
import { makeTempDir } from "./helpers.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, "utf8"));
const a = "blue-11acr", b = "red-1st-armor";
const commands = { "blue:fulda": a, "red:fulda": b } as Record<string, string>;

function freeze(state: CampaignState, options: { advance?: boolean; air?: boolean; preset?: string; hold?: boolean } = {}) {
  const candidates: OrderCandidate[] = activeSeats(state.formations).map(seat => {
    const id = commands[seat];
    const active = id === a && !options.hold;
    const air = seat === "blue:hq" && options.air;
    const candidate: OrderCandidate = { id: `${seat}-${state.hour}`, preparedBy: { id: seat, role: "dm", seat }, campaignId: state.campaignId, turn: state.hour, seat,
      kind: id ? "command" : "hold", units: id ? [id] : [],
      ...(air ? { airOrders: [{ shareId: "cas", mission: "close-support", theater: "fulda", baseId: "blue-fulda-ab", sorties: 5 }] } : {}),
      ...(id ? { actions: [{ actionId: id, type: active ? options.advance ? "advance" : "attack" : "hold", targetUnit: id,
        ...(active && options.air ? { shareIds: ["cas"] } : {}), parameters: active ? { engagementAuthorization: "active",
          ...(options.advance ? { routeLaneIds: ["east"] } : {}) } : {} }] } : {}) };
    return active && options.preset ? bindTacticBeforeConfirmation({ candidate, saveDir: "", state, actionId: a,
      rules: parseTacticRules(fixture("tactics-r2")), choices: { allowExplicit: true }, explicit: { preset: options.preset } }) : candidate;
  });
  return freezeOrders({ campaignId: state.campaignId, turn: state.hour, tree: state.formations, assignments: state.commandAssignments,
    candidates, confirmations: candidates.map(row => ({ candidateId: row.id, confirmedBy: row.preparedBy, decision: "confirm" })), state });
}

function components(state: CampaignState) {
  const data = fixture("combat-power").components;
  const equipment = data[0].value;
  equipment.models.tank = { ...equipment.models["demo-ifv"], crew: 1 };
  equipment.templates.vehicle.vector = { antiArmor: 0, infantry: 2, airDefense: 0, defense: 1, breakthrough: 1, fireSupport: 0.8 };
  const personnel = data[1].value;
  personnel.defaultTraining = { level: 1, progress: 0 };
  personnel.templates.mechanizedInfantry.vector = { antiArmor: 0, infantry: 0, airDefense: 0, defense: 0, breakthrough: 0, fireSupport: 0 };
  for (const node of state.formations.nodes) if ([a, b].includes(node.id)) node.type = "mechanizedInfantry";
  return data;
}

function contact(state: CampaignState): R2IsolatedEncounter {
  const id = `synthetic-${state.hour}`;
  const fromSecond = state.hour * 3600, toSecond = fromSecond + 120;
  const party = (deploymentId: string, side: "blue" | "red"): R2IsolatedEncounter["a"] => ({
    deploymentId, actionId: deploymentId, seat: `${side}:fulda`, evidence: { observedFireFraction: 1 },
  });
  return { id, contact: { fromSecond, toSecond }, fire: { basisRef: id, knownSecond: fromSecond }, scene: "plain", intensity: { intent: "probe" },
    a: party(a, "blue"), b: party(b, "red"), delay: { actionId: b, secondsRequired: 120 } };
}

test("两轮隔离冻结、试算、审查和读档；无模型、原骰重试、核销只一次、正式指针不动", t => {
  const noNetwork = t.mock.method(globalThis, "fetch", () => { throw new Error("隔离结算不应调用模型或网络"); });
  const root = makeTempDir("r2-two-round-isolated");
  const opening = buildTimelineRounds().openingState;
  const readiness = fixture("readiness-r2").rules.readiness;
  opening.combatRules = writeCombatManifest(root, { version: "R2", synthetic: true, schemaVersion: 1, components: components(opening),
    rules: { readiness, dynamicGround: fixture("dynamic-r2"), tactics: fixture("tactics-r2") } });
  const ready = parseReadinessRules(readiness);
  opening.deployments = ensureDeploymentDocument(opening);
  for (const id of [a, b]) {
    const row = findDeploymentEntity(opening.deployments, id)!;
    const second = opening.hour * 3600;
    row.readiness = { ...initializeReadiness(ready, second), route: { supply: "normal", withdrawal: "open", throughput: 2,
      evaluatedSecond: second, source: { kind: "graph", revision: "synthetic" } } };
  }
  findDeploymentEntity(opening.deployments, b)!.location = { lon: 9.65, lat: 50.56 };
  const pointer = initializeStore(root, opening);
  const failedDraw = () => assert.fail("重试不能重新取骰");
  const orders = freeze(opening);
  for (const injection of [{ losses: [] }, { tactics: { pools: [{ power: { infantry: 1000 } }] } },
    { authorized: ["advance"] }, { evidence: { observedFireFraction: 1, support: [{ id: "fake", points: 25 }] } }]) {
    const event = contact(opening);
    Object.assign(event.a, injection);
    assert.throws(() => runR2IsolatedRound(root, opening, orders, opening.hour + 4, [event], failedDraw), { code: "NEEDS_RULING" });
  }
  const first = runR2IsolatedRound(root, opening, orders, opening.hour + 4, [contact(opening)], () => 25);
  assert.deepEqual(runR2IsolatedRound(root, opening, orders, opening.hour + 4, [contact(opening)], failedDraw), first);
  for (const mutate of [
    (r: R2IsolatedRound) => { r.candidateState.hour += 90; },
    (r: R2IsolatedRound) => { r.receipts[0]!.effects.outcome = "a-decisive"; },
    (r: R2IsolatedRound) => { r.receipts[0]!.losses = []; },
    (r: R2IsolatedRound) => { const row = r.receipts[0]!; row.losses = [...row.losses, ...row.losses]; },
    (r: R2IsolatedRound) => { Object.assign(r.receipts[0]!, { source: "gm" }); },
    (r: R2IsolatedRound) => { r.receipts = []; r.candidateState.hour += 90; },
  ]) {
    const forged = runR2IsolatedRound(root, opening, orders, opening.hour + 4, [contact(opening)], failedDraw);
    mutate(forged);
    assert.throws(() => sealR2IsolatedRound(forged, "reviewer-fixture"), { code: "NEEDS_RULING" });
  }
  const draft = join(root, "drafts", readdirSync(join(root, "drafts"))[0]!);
  renameSync(draft, `${draft}.backup`);
  assert.throws(() => sealR2IsolatedRound(first, "reviewer-fixture"), { code: "NEEDS_RULING" });
  renameSync(`${draft}.backup`, draft);
  const seal = sealR2IsolatedRound(first, "reviewer-fixture");
  const changed = structuredClone(first);
  changed.receipts[0]!.dice.roll = 26;
  assert.throws(() => verifyR2IsolatedSeal(changed, seal), { code: "NEEDS_RULING" });
  const file = join(root, "isolated-round-1.json");
  writeJsonAtomic(file, first);
  const restored = readJsonFile<R2IsolatedRound>(file);
  verifyR2IsolatedSeal(restored, seal);
  const next = restored.candidateState;
  const nextOrders = freeze(next);
  const second = runR2IsolatedRound(root, next, nextOrders, next.hour + 4, [contact(next)], () => 25);
  verifyR2IsolatedSeal(second, sealR2IsolatedRound(second, "reviewer-fixture"));
  assert.deepEqual(runR2IsolatedRound(root, next, nextOrders, next.hour + 4, [contact(next)], failedDraw), second);
  const entries = second.candidateState.lossLedger!.records.filter(row => row.source === "r2-rules");
  assert.equal(new Set(entries.map(row => row.id)).size, entries.length);
  assert.ok(entries.length > first.candidateState.lossLedger!.records.filter(row => row.source === "r2-rules").length);
  assert.equal(second.candidateState.hour, opening.hour + 8);
  assert.deepEqual(readCurrentPointer(root), pointer);
  assert.equal(noNetwork.mock.calls.length, 0);
});

test("隔离整轮：冻结预备、战力、航空核销、推进余程和版本化核损", () => {
  const opening = buildTimelineRounds().openingState;
  const readiness = fixture("readiness-r2").rules.readiness;
  const start = opening.hour * 3600;
  const ready = parseReadinessRules(readiness);
  opening.deployments = ensureDeploymentDocument(opening);
  for (const id of [a, b]) {
    const row = findDeploymentEntity(opening.deployments, id)!;
    row.readiness = { ...initializeReadiness(ready, start), route: { supply: "normal", withdrawal: "open", throughput: 2,
      evaluatedSecond: start, source: { kind: "graph", revision: "synthetic" } } };
    opening.formations.nodes.find(node => node.id === id)!.direct.personnel = { status: "known", value: 20 };
  }
  findDeploymentEntity(opening.deployments, b)!.location = { lon: 9.65, lat: 50.56 };
  const operations = { air: { availableSorties: { red: 0, blue: 5 }, pointsPerEffectiveSortie: 5,
    superiority: { fulda: "contested", northag: "contested", south: "contested" } },
    lanes: [{ id: "east", from: { lon: 9.64, lat: 50.56 }, to: { lon: 9.66, lat: 50.56 }, passable: true, durationSeconds: 1200 }] };
  const run = (options: Parameters<typeof freeze>[1], events = [contact(opening)], dynamicGround = fixture("dynamic-r2"), roll = 25) => {
    const root = makeTempDir("r2-auto");
    opening.combatRules = writeCombatManifest(root, { version: "R2", synthetic: true, schemaVersion: 1, components: components(opening),
      rules: { readiness, dynamicGround, tactics: fixture("tactics-r2"), isolatedOperations: operations } });
    return runR2IsolatedRound(root, opening, freeze(opening, options), opening.hour + 4, events, () => roll);
  };
  const base = run({});
  assert.equal(base.receipts[0]!.commitments[0]!.exposedShares, 20);
  const reserve = run({ preset: "preserve" }).receipts[0]!;
  assert.equal(reserve.commitments[0]!.exposedShares, 12);
  assert.equal(reserve.commitments[0]!.base.infantry, 12);
  assert.throws(() => run({ preset: "breakthrough" }), { code: "NEEDS_RULING" });
  assert.throws(() => run({ hold: true }), { code: "NEEDS_RULING" });
  const missing = contact(opening);
  missing.fire.knownSecond++;
  assert.throws(() => run({}, [missing]), { code: "NEEDS_RULING" });
  const supported = run({ air: true }).receipts[0]!;
  assert.deepEqual(supported.support, [{ id: "cas", points: 25 }]);
  assert.equal(supported.dice.table.weights[0], base.receipts[0]!.dice.table.weights[0] + 25);
  const later = contact(opening);
  later.id = "second";
  later.contact = { fromSecond: start + 240, toSecond: start + 360 };
  later.fire = { basisRef: "second", knownSecond: start + 240 };
  assert.throws(() => run({ air: true }, [contact(opening), later]), { code: "NEEDS_RULING" });
  const two = run({}, [contact(opening), later]);
  assert.equal(two.receipts[1]!.commitments[1]!.base.infantry, 18 * 0.95);
  const late = contact(opening);
  late.contact = { fromSecond: start + 14400 - 121, toSecond: start + 14400 - 1 };
  for (const event of [contact(opening), structuredClone(late)]) {
    Object.assign(event.a, { authorized: ["advance"], route: { proofRef: "fake", mode: "advance" } });
    assert.throws(() => run({ hold: true }, [event]), { code: "NEEDS_RULING" });
  }
  const motion = run({ advance: true }, [late]).receipts[0]!.effects.motion.a;
  assert.equal(motion.status, "partial");
  assert.ok(motion.position.lon > 9.64 && motion.position.lon < 9.641);
  const changed = fixture("dynamic-r2");
  changed.effects["a-limited"] = [0.1, 0.2, 6, 12];
  assert.throws(() => run({}, undefined, changed), { code: "NEEDS_RULING" });
  changed.effects["b-limited"] = [0.2, 0.1, 12, 6];
  const other = run({}, undefined, changed);
  assert.equal(other.receipts[0]!.effects.motion.a.organization.points, 6);
  assert.equal(other.receipts[0]!.losses.find(row => row.nodeId === b && row.equipmentId === "tank")!.whole, 2);
  assert.equal(base.receipts[0]!.effects.motion.a.organization.points, 10);
  delete changed.effects.draw;
  assert.throws(() => run({}, undefined, changed), { code: "NEEDS_RULING" });
});

test("更正分支同一用途沿用骰 36，原表小胜、新表僵持，拆并与缺骰停止", () => {
  const root = makeTempDir("r2-replay-source");
  const branch = makeTempDir("r2-replay-corrected");
  const state = buildTimelineRounds().openingState;
  const readiness = fixture("readiness-r2").rules.readiness;
  const phases = fixture("dynamic-r2");
  phases.probability.sensitivity = 10;
  state.combatRules = writeCombatManifest(root, { version: "R2", synthetic: true, schemaVersion: 1, components: components(state),
    rules: { readiness, dynamicGround: phases, tactics: fixture("tactics-r2") } });
  cpSync(join(root, "resources"), join(branch, "resources"), { recursive: true });
  state.deployments = ensureDeploymentDocument(state);
  const rule = parseReadinessRules(readiness);
  for (const id of [a, b]) {
    const entity = findDeploymentEntity(state.deployments, id)!;
    entity.readiness = { ...initializeReadiness(rule, state.hour * 3600), route: { supply: "normal", withdrawal: "open", throughput: 2,
      evaluatedSecond: state.hour * 3600, source: { kind: "graph", revision: "synthetic" } } };
  }
  findDeploymentEntity(state.deployments, b)!.location = { lon: 9.65, lat: 50.56 };
  const original = contact(state);
  original.a.evidence.observedFireFraction = 0.95;
  const orders = freeze(state);
  const round = runR2IsolatedRound(root, state, orders, state.hour + 4, [original], () => 36);
  const source = { nodeId: "node-original", round, seal: sealR2IsolatedRound(round, "reviewer", "node-original") };
  const corrected = structuredClone(state);
  findDeploymentEntity(corrected.deployments!, a)!.readiness!.organization = 79;
  const updated = contact(corrected);
  updated.a.evidence.observedFireFraction = 0.866;
  const derive = [{ relation: "same", sourceId: original.id, targetId: updated.id, purpose: "ground-result" }] as const;
  const noDraw = () => assert.fail("同场沿用原骰");
  assert.throws(() => resolveReplayR2Dice({ ...source, nodeId: "wrong-node" }, [updated], derive), { code: "NEEDS_RULING" });
  assert.throws(() => resolveReplayR2Dice({ ...source, nodeId: "wrong-node", seal: { ...source.seal, nodeId: "wrong-node" } },
    [updated], derive), { code: "NEEDS_RULING" });
  const replay = replayR2IsolatedRound(branch, corrected, orders, source, [updated], derive, noDraw);
  assert.equal(round.receipts[0]!.effects.outcome, "a-limited");
  assert.equal(replay.receipts[0]!.effects.outcome, "draw");
  assert.equal(replay.receipts[0]!.dice.roll, 36);
  assert.equal(replay.receipts[0]!.dice.origin?.diceDigest, round.receipts[0]!.dice.digest);
  assert.equal(replay.receipts[0]!.dice.table.cells[0]! + replay.receipts[0]!.dice.table.cells[1]!, 32);
  assert.equal(replay.receipts[0]!.dice.table.cells[2], 20);
  assert.equal(round.receipts[0]!.dice.table.cells[0]! + round.receipts[0]!.dice.table.cells[1]!, 37);
  assert.deepEqual(replayR2IsolatedRound(branch, corrected, orders, source, [updated], derive, noDraw), replay);
  const absent = replayR2IsolatedRound(branch, corrected, orders, source, [], [], noDraw);
  assert.equal(absent.receipts.length, 0);
  assert.deepEqual(absent.candidateState.lossLedger, corrected.lossLedger);
  const split = { ...updated, id: "sub-event" };
  assert.throws(() => resolveReplayR2Dice(source, [updated, split], [...derive, { ...derive[0], targetId: split.id }]), { code: "NEEDS_RULING" });
  assert.throws(() => resolveReplayR2Dice(source, [updated], [{ ...derive[0], sourceId: "missing-original" }]), { code: "NEEDS_RULING" });
  const newCase = { ...updated, id: "new-event", fire: { ...updated.fire, basisRef: "new-contact" }, a: { ...updated.a, actionId: "different-action" } };
  assert.equal(resolveReplayR2Dice(source, [newCase], [{ relation: "new", targetId: newCase.id, purpose: "ground-result", basis: "合成新事件依据" }]).get(newCase.id), undefined);
  assert.throws(() => resolveReplayR2Dice(source, [split], [{ relation: "new", targetId: split.id, purpose: "ground-result", basis: "无法证明是新交战" }]), { code: "NEEDS_RULING" });
  const swapped = { ...split, fire: { ...split.fire, basisRef: "renamed" }, a: split.b, b: split.a };
  assert.throws(() => resolveReplayR2Dice(source, [swapped], [{ relation: "new", targetId: split.id,
    purpose: "ground-result", basis: "仅换序" }]), { code: "NEEDS_RULING" });
  const added = contact(corrected);
  added.id = "confirmed-addition";
  added.contact = { fromSecond: updated.contact.toSecond + 60, toSecond: updated.contact.toSecond + 180 };
  added.fire = { basisRef: added.id, knownSecond: added.contact.fromSecond };
  const paths = [...derive, { relation: "new", targetId: added.id, purpose: "ground-result", basis: "另一个合成接战窗口" }] as const;
  const adjacent = { ...added, contact: { ...added.contact, fromSecond: updated.contact.toSecond } };
  assert.throws(() => resolveReplayR2Dice(source, [updated, adjacent], paths), { code: "NEEDS_RULING" });
  let calls = 0;
  const withAddition = replayR2IsolatedRound(branch, corrected, orders, source, [updated, added], paths, () => { calls++; return 56; });
  assert.equal(calls, 1);
  assert.equal(withAddition.receipts[1]!.dice.roll, 56);
  assert.equal(withAddition.receipts[1]!.dice.origin, undefined);
  verifyR2IsolatedSeal(withAddition, sealR2IsolatedRound(withAddition, "reviewer"));
  assert.equal(calls, 1);
  assert.deepEqual(replayR2IsolatedRound(branch, corrected, orders, source, [added, updated], paths, noDraw), withAddition);
});
