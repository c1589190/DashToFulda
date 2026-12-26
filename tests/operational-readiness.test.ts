import assert from "node:assert/strict";
import test from "node:test";
import { advanceReadiness, applyReadinessEffect, readinessCombatPower } from "../src/readiness/advance.js";
import { correctReadiness, effectiveReadinessAccess, readinessActionGate, setReadinessRoute } from "../src/readiness/access.js";
import type { OperationalReadiness, RouteAccess, SupplyAvailability } from "../src/readiness/model.js";
import { assessReadinessRoutes, type ReadinessGraph } from "../src/readiness/routes.js";
import { initializeReadiness, organizationBand, parseReadinessRules } from "../src/readiness/rules.js";
import { carryHours, supplyFlows } from "../src/readiness/supply.js";
import { splitDeploymentReadiness } from "../src/readiness/formation.js";
import { digestOf } from "../src/storage/digest.js";

const hour = 3600;
const rules = parseReadinessRules({ schemaVersion: 1, basis: "E–G 合成试推" });
const checkpoint = (state: OperationalReadiness, supply: SupplyAvailability, withdrawal: RouteAccess["withdrawal"] = "open") =>
  setReadinessRoute(state, { supply, withdrawal, throughput: supply === "normal" ? 3 : supply === "limited" ? 1 : 0,
    evaluatedSecond: state.settledSecond, source: { kind: "graph", revision: "synthetic.1" } }).state;
const balance = (state: OperationalReadiness) => {
  assert.equal(state.supply.mode, "simplified");
  return state.supply.reserve.balance;
};

test('满载连续分遣：容量差的舍入尾差不制造超载，仍拒绝真实超额',()=>{
  const capacity=61.10769230769231, reserve=7.043356643356644;
  const source=initializeReadiness(rules,0,{supply:{mode:'simplified',reserve:{capacity,balance:capacity}}});
  source.flowShares={reserve:capacity/72};
  const {parent,child}=splitDeploymentReadiness(source,{mode:'simplified',reserve},0);
  assert.equal(balance(child),reserve);
  assert.equal(balance(parent)+balance(child),capacity);
  assert.equal(parent.flowShares!.reserve!+child.flowShares!.reserve!,source.flowShares.reserve);
  assert.throws(()=>splitDeploymentReadiness(child,{mode:'simplified',reserve:reserve+1e-9},0),/超过/);
});

test("六档组织度上下界和唯一 R2 倍率；运动越界后首战按当时状态，安全休整才恢复", () => {
  const bounds = [0, 15, 35, 55, 75, 90];
  const morale = ["collapse", "very-low", "low", "medium", "high", "very-high"];
  const factors = [0.5, 0.75, 0.85, 0.95, 1, 1.1];
  for (let i = 0; i < bounds.length; i++) {
    assert.deepEqual(organizationBand(rules, bounds[i]!), { morale: morale[i], factor: factors[i] });
    if (i > 0) assert.equal(organizationBand(rules, bounds[i]! - 0.01).morale, morale[i - 1]);
  }
  assert.equal(organizationBand(rules, 100).factor, 1.1);
  assert.throws(() => organizationBand(rules, -0.01), { code: "INVALID_READINESS" });
  const state = checkpoint(initializeReadiness(rules, 0, { organization: 35 }), "normal");
  const train = { antiArmor: 100, infantry: 40, fireSupport: 0, airDefense: 0, breakthrough: 10, defense: 50 };
  const move = { id: "m1", fromSecond: 0, toSecond: hour, activity: "move" as const, safe: true };
  assert.equal(readinessCombatPower(train, state, rules).antiArmor, 85);
  const moved = advanceReadiness(state, rules, move);
  assert.equal(moved.status, "completed");
  assert.equal(moved.state.organization, 34);
  assert.equal(moved.slices[0]?.morale, "very-low");
  assert.equal(readinessCombatPower(train, moved.state, rules).antiArmor, 75);
  assert.deepEqual(readinessActionGate(moved.state, rules, "attack"), { allowed: false, reason: "very-low" });
  const rest = { id: "rest", fromSecond: hour, toSecond: 3 * hour, activity: "rest" as const, safe: true };
  const recovered = advanceReadiness(moved.state, rules, rest);
  assert.equal(recovered.state.organization, 44);
  assert.deepEqual(recovered.slices.map(slice => [slice.fromSecond, slice.toSecond, slice.morale]), [[3600, 4320, "very-low"], [4320, 10800, "low"]]);
  assert.equal(readinessActionGate(recovered.state, rules, "attack").allowed, true);
  assert.equal(advanceReadiness(JSON.parse(JSON.stringify(recovered.state)), rules, rest).status, "duplicate");
  assert.equal(advanceReadiness(moved.state, rules, { ...rest, id: "not-safe", safe: false }).state.organization, 34);
  assert.throws(() => advanceReadiness(moved.state, rules, { ...rest, action: "move" }), { code: "INVALID_READINESS" });
});

test("同值通路到期不重审机动起步资格", () => {
  const state = checkpoint(initializeReadiness(rules, 0, { organization: 36 }), "normal");
  const split = correctReadiness(state, { override: { allow: [], untilSecond: 2 * hour, status: "normal" } }, "同值");
  const move = { id: "move", activity: "move" as const, fromSecond: 0, toSecond: 4 * hour };
  const expected = advanceReadiness(state, rules, move).state;
  const actual = advanceReadiness(split, rules, move).state;
  assert.equal(actual.settledSecond, expected.settledSecond);
  assert.equal(actual.organization, 32);
  assert.deepEqual(actual.supply, expected.supply);
  assert.equal(readinessActionGate(actual, rules, "move").allowed, false);
});

test("崩溃只准脱离和溃退；按时分摊强行军及驻守，上下限截断，交战仅扣一次结果", () => {
  const collapse = checkpoint(initializeReadiness(rules, 0, { organization: 10 }), "normal");
  for (const action of ["attack", "withdraw", "rest", "move"] as const) assert.equal(readinessActionGate(collapse, rules, action).allowed, false);
  for (const action of ["disengage", "rout"] as const) assert.equal(readinessActionGate(collapse, rules, action).allowed, true);
  const state = checkpoint(initializeReadiness(rules, 0, { organization: 99 }), "normal");
  const held = advanceReadiness(state, rules, { id: "safe-hold", fromSecond: 0, toSecond: hour, activity: "hold", safe: true }).state;
  assert.equal(held.organization, 100);
  const moved = advanceReadiness(held, rules, { id: "force", fromSecond: hour, toSecond: 1.5 * hour, activity: "forced-march", safe: true }).state;
  assert.equal(moved.organization, 98.5);
  const fought = advanceReadiness(moved, rules, { id: "battle", fromSecond: 1.5 * hour, toSecond: 2 * hour, activity: "engage", intensity: "normal", safe: true }).state;
  assert.equal(fought.organization, 98.5);
  const effect = { id: "battle-result", atSecond: 2 * hour, kind: "organization-loss", points: 100 } as const;
  const result = applyReadinessEffect(fought, rules, effect);
  assert.equal(result.state.organization, 0);
  assert.deepEqual(applyReadinessEffect(JSON.parse(JSON.stringify(result.state)), rules, effect), { state: result.state, duplicate: true });
  assert.throws(() => applyReadinessEffect(result.state, rules, { ...effect, points: 20 }), { code: "READINESS_CONFLICT" });
  assert.throws(() => correctReadiness(state, { organization: "very-low" as unknown as number }, "不能反推"), { code: "INVALID_READINESS" });
  assert.equal(correctReadiness(state, { organization: 40 }, "合成更正").lastOrganizationChange?.before, 99);
});

test("简化库存 72→66→67；满仓截断、拒绝重叠和跨时点重扣，断供耗尽才扣组织度", () => {
  const opening = checkpoint(initializeReadiness(rules, 0), "cutoff");
  const moved = advanceReadiness(opening, rules, { id: "go", fromSecond: 0, toSecond: 2 * hour, activity: "move" }).state;
  const fight = { id: "first", fromSecond: 2 * hour, toSecond: 4 * hour, activity: "engage", intensity: "normal" } as const;
  const cutoff = advanceReadiness(moved, rules, fight).state;
  assert.equal(balance(cutoff), 66);
  assert.equal(cutoff.organization, 78);
  assert.equal(advanceReadiness(cutoff, rules, fight).status, "duplicate");
  assert.throws(() => advanceReadiness(cutoff, rules, { ...fight, id: "overlap" }), { code: "READINESS_CONFLICT" });
  const connected = checkpoint(cutoff, "normal");
  const five = advanceReadiness(connected, rules, { ...fight, id: "another", fromSecond: 4 * hour, toSecond: 5 * hour });
  assert.equal(balance(five.state), 67);
  assert.equal(five.supply[0]?.supplied, 3);
  const full = advanceReadiness(five.state, rules, { id: "wait", fromSecond: 5 * hour, toSecond: 8 * hour, activity: "hold" });
  assert.equal(balance(full.state), 72);
  assert.equal(full.supply[0]?.supplied, 8);
  const empty = checkpoint(initializeReadiness(rules, 0, { supply: { mode: "simplified", reserve: { balance: 0.5, capacity: 72 } } }), "cutoff");
  const spent = advanceReadiness(empty, rules, { id: "empty-hold", fromSecond: 0, toSecond: hour, activity: "hold" });
  assert.equal(balance(spent.state), 0);
  assert.equal(spent.state.organization, 79.5);
  assert.equal(spent.supply[0]?.unmet, 0.5);
  const expense = { id: "cost", atSecond: 4 * hour, kind: "expense", stock: { reserve: 2 } } as const;
  const paid = applyReadinessEffect(cutoff, rules, expense);
  assert.equal(balance(paid.state), 64);
  assert.equal(applyReadinessEffect(paid.state, rules, expense).duplicate, true);
  assert.throws(() => applyReadinessEffect(five.state, rules, expense), { code: "READINESS_CONFLICT" });
  assert.equal(balance(opening), 72);
});

test("详细账按任务要求核销，缺必需物资停在真实时点，不扣通用时数或透支", () => {
  const detailed = parseReadinessRules({ schemaVersion: 1, basis: "详细合成试推", supply: { detailed: {
    demand: { hold: { fuel: 0, ammunition: 0, general: 1 }, move: { fuel: 1, ammunition: 0, general: 1 },
      engage: { fuel: 0, ammunition: 1, general: 1 } }, refill: { fuel: 1, ammunition: 1, general: 1 },
  } } });
  const opening = checkpoint(initializeReadiness(detailed, 0, { supply: { mode: "detailed", materials: {
    fuel: { balance: 1, capacity: 8 }, ammunition: { balance: 0, capacity: 6 }, general: { balance: 7, capacity: 9 },
  } } }), "cutoff");
  assert.equal(carryHours(supplyFlows(opening, detailed, effectiveReadinessAccess(opening, detailed), "move")), 1);
  const move = advanceReadiness(opening, detailed, { id: "fuel", fromSecond: 0, toSecond: 2 * hour, activity: "move" });
  assert.equal(move.reason, "supply-shortage");
  assert.equal(move.state.settledSecond, hour);
  assert.deepEqual(move.supply.map(x => [x.item, x.consumed, x.balance]), [["fuel", 1, 0], ["ammunition", 0, 0], ["general", 1, 6]]);
  assert.deepEqual(Object.keys(move.state.supply).sort(), ["materials", "mode"]);
  const battle = advanceReadiness(move.state, detailed, { id: "ammo", fromSecond: hour, toSecond: 2 * hour, activity: "engage", intensity: "normal" });
  assert.equal(battle.slices.length, 0);
  assert.equal(battle.state.settledSecond, hour);
  assert.throws(() => applyReadinessEffect(move.state, detailed, { id: "fee", atSecond: hour, kind: "expense", stock: { fuel: 1 } }), { code: "SUPPLY_SHORTAGE" });
  assert.throws(() => applyReadinessEffect(move.state, detailed, { id: "fee", atSecond: hour, kind: "expense", stock: { reserve: 1 } }), { code: "INVALID_READINESS" });
});

function graph(): ReadinessGraph {
  return { revision: "synthetic.1", coverage: { supply: true, withdrawal: true }, nodes: [
    { id: "a", depotCapacity: 5 }, { id: "b", depotCapacity: 5 }, { id: "link" }, { id: "current" }, { id: "exit", withdrawalExit: true },
  ], lanes: [
    { id: "a.link", from: "a", to: "link", supplyCapacity: 3, withdrawalOpen: false },
    { id: "b.link", from: "b", to: "link", supplyCapacity: 3, withdrawalOpen: false },
    { id: "joint", from: "link", to: "current", supplyCapacity: 2, withdrawalOpen: false },
    { id: "out", from: "current", to: "exit", supplyCapacity: 0, withdrawalOpen: true },
  ] };
}

test("通路按共享容量区分受限、断供、包围；缺图转裁、特批到期及恢复重评", () => {
  const map = graph();
  const at = { nodeId: "current", second: 0, normalCapacity: 3 };
  const assess = () => assessReadinessRoutes(map, at);
  const initial = initializeReadiness(rules, 0);
  assert.deepEqual([assess().supply, assess().throughput], ["limited", 2]);
  map.lanes[2]!.supplyCapacity = 0;
  const cut = setReadinessRoute(initial, assess()).state;
  assert.equal(effectiveReadinessAccess(cut, rules).status, "cutoff");
  assert.equal(readinessActionGate(cut, rules, "withdraw").allowed, true);
  map.lanes[3]!.withdrawalOpen = false;
  map.coverage.withdrawal = false;
  assert.throws(assess, { code: "NEEDS_RULING" });
  map.coverage.withdrawal = true;
  const isolated = setReadinessRoute(cut, assess());
  assert.equal(isolated.previous?.withdrawal, "open");
  assert.equal(effectiveReadinessAccess(isolated.state, rules).status, "isolated");
  assert.equal(isolated.state.organization, initial.organization);
  assert.equal(readinessActionGate(isolated.state, rules, "withdraw").allowed, false);
  assert.equal(readinessActionGate(isolated.state, rules, "breakout").allowed, true);
  assert.equal(readinessActionGate(isolated.state, rules, "reinforce").allowed, false);
  const special = correctReadiness(isolated.state, { override: { allow: ["withdraw"], untilSecond: hour } }, "合成限时特批");
  const withdrawal = advanceReadiness(special, rules, { id: "withdraw", fromSecond: 0, toSecond: 2 * hour, activity: "move", action: "withdraw" });
  assert.equal(withdrawal.reason, "route-blocked");
  assert.equal(withdrawal.state.settledSecond, hour);
  assert.equal(effectiveReadinessAccess(withdrawal.state, rules).allow.length, 0);
  const released = correctReadiness(withdrawal.state, { override: null }, "审批解除");
  assert.equal(released.lastOverrideChange?.action, "released");
  map.lanes[2]!.supplyCapacity = 3;
  map.lanes[3]!.withdrawalOpen = true;
  at.second = hour;
  const beforeAssess = digestOf(released);
  const connected = setReadinessRoute(released, assess()).state;
  assert.equal(digestOf(released), beforeAssess);
  assert.equal(effectiveReadinessAccess(connected, rules).status, "normal");
  assert.equal(readinessActionGate(connected, rules, "reinforce").allowed, true);
  assert.equal(readinessActionGate(connected, rules, "withdraw").allowed, true);
});
