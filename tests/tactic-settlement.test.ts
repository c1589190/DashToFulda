import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { allocateR2Frontage } from "../src/simulation/r2-frontage.js";
import { bindTacticFrontage, type TacticFrontagePool } from "../src/tactics/frontage.js";
import { parseTacticRules } from "../src/tactics/rules.js";
import { settleTacticWindow, type TacticSettlementInput } from "../src/tactics/settlement.js";
import { zeroCombatVector } from "../src/formations/combat-contribution.js";
import type { CompiledTactic } from "../src/tactics/compiler.js";

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, "utf8"));
const ready = parseReadinessRules(fixture("readiness-r2").rules.readiness);
const rawRules = fixture("tactics-r2");
const rules = parseTacticRules(rawRules);
const engagementId = "synthetic-contact", deploymentId = "synthetic-deployment";
const pools: TacticFrontagePool[] = [
  { id: "A", deploymentId, side: "blue", shares: 40, reserve: 0, priority: 0, group: "armor", arrivedSecond: 0, deployedSecond: 0, releaseSecond: 360 },
  { id: "B", deploymentId, side: "blue", shares: 30, reserve: 0, priority: 1, group: "artillery", arrivedSecond: 120, deployedSecond: 120, releaseSecond: 360 },
  { id: "C", deploymentId, side: "blue", shares: 30, reserve: 0, priority: 2, group: "infantry", arrivedSecond: 240, deployedSecond: 240, releaseSecond: 360 },
];
const power = [
  { ...zeroCombatVector(), breakthrough: 76.16, antiArmor: 40, defense: 60 },
  { ...zeroCombatVector(), fireSupport: 20 },
  { ...zeroCombatVector(), infantry: 30 },
];
const contributions = pools.map((pool, index) => ({ poolId: pool.id, deploymentId, shares: pool.shares, power: power[index]!,
  lossGroups: [["armor"], ["artillery"], ["infantry"]][index] }));
const balanced = rules.presets.get("balanced")!;
const plan = (card: CompiledTactic, fromSecond: number, toSecond: number, lossBudget: Record<string, number> = {}) => {
  const window = { fromSecond, toSecond };
  const schedule = allocateR2Frontage({ engagementId, window, pools: bindTacticFrontage(pools, card), steps: [
    { atSecond: fromSecond, side: "blue", frontage: 100, admit: 100 },
    { atSecond: fromSecond, side: "red", frontage: 100, admit: 100 },
    ...[120, 240].filter(second => second > fromSecond && second < toSecond)
      .map(second => ({ atSecond: second, side: "blue" as const, frontage: 100, admit: 100 })),
  ] });
  return { schedule, exposure: schedule.exposure, lossBudget };
};
const input = (card: CompiledTactic, fromSecond: number, toSecond: number, lossBudget?: Record<string, number>): TacticSettlementInput => ({
  actionId: "synthetic-action", scope: { engagementId, deploymentId, fromSecond, toSecond }, intensity: "normal", pools: contributions,
  chosen: plan(card, fromSecond, toSecond, lossBudget), alternatives: {
    balanced: plan(balanced, fromSecond, toSecond), preserve: plan(rules.presets.get("preserve")!, fromSecond, toSecond),
  },
});
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`);

test("接续后的实际火力才可兑换；均衡不获加成，短接战无炮兵按批准改用均衡", () => {
  const card = rules.presets.get("fire-cover")!;
  const sequence = plan(card, 0, 360).schedule;
  assert.deepEqual(sequence.slices.map(row => row.totals.blue), [40, 70, 100]);
  assert.equal(sequence.averageShares.blue, 70);
  const early = settleTacticWindow(initializeReadiness(ready, 0), ready, rules, card, input(card, 0, 120));
  assert.deepEqual(early.receipt.fallback, { preset: "balanced", reason: "capacity" });
  assert.equal(early.receipt.result.fireSupport, 0);
  assert.deepEqual(early.receipt.stock, {});
  const opening = initializeReadiness(ready, 240);
  const sample = settleTacticWindow(opening, ready, rules, card, input(card, 240, 360));
  const baseline = settleTacticWindow(opening, ready, rules, balanced, input(balanced, 240, 360));
  assert.equal(baseline.receipt.result.fireSupport, 20);
  close(sample.receipt.result.fireSupport, 26);
  close(sample.receipt.exchange[0]!.spent, 7.5);
  assert.deepEqual(sample.receipt.stock, {}); // 兑换已用尽目标限额，不能再收费。
  const breakthrough = rules.presets.get("breakthrough")!;
  const attack = { ...input(breakthrough, 240, 360), inactive: ["defense" as const] };
  assert.throws(() => settleTacticWindow(opening, ready, rules, breakthrough, attack));
  const preserve = bindTacticFrontage(pools, rules.presets.get("preserve")!);
  assert.equal(preserve.reduce((sum, pool) => sum + pool.reserve, 0), 40);
  assert.equal(bindTacticFrontage(pools, card)[0]!.id, "B");
});

test("实际部分强化只支付对应库存，恢复读回同一回执；同窗换事项或改回执不能重复支付", () => {
  const card = rules.compile({ id: "budget", exchange: [["breakthrough", "fireSupport", 5]], cost: { supply: 10 }, focus: "armor" });
  const opening = initializeReadiness(ready, 240);
  const req = input(card, 240, 360, { armor: 3, infantry: 3 });
  const settled = settleTacticWindow(opening, ready, rules, card, req);
  const spent = (6 - 76.16 * 0.05 * 0.8) / 0.5;
  close(settled.receipt.stock.reserve!, spent);
  close(settled.receipt.result.fireSupport, 26);
  assert.deepEqual(settled.receipt.lossBudget, { armor: 4, infantry: 2 });
  assert.equal(opening.supply.mode === "simplified" && opening.supply.reserve.balance, 72);
  close(settled.state.supply.mode === "simplified" ? settled.state.supply.reserve.balance : 0, 72 - spent);
  const resumed = JSON.parse(JSON.stringify(settled));
  assert.equal(settleTacticWindow(resumed.state, ready, rules, card, req, resumed.receipt).duplicate, true);
  assert.throws(() => settleTacticWindow(resumed.state, ready, rules, card, req), { code: "READINESS_CONFLICT" });
  assert.throws(() => settleTacticWindow(resumed.state, ready, rules, card, { ...req, actionId: "duplicate" }, resumed.receipt), { code: "READINESS_CONFLICT" });
  assert.throws(() => settleTacticWindow(resumed.state, ready, rules, card, req, { ...resumed.receipt, stock: {} }), { code: "READINESS_CONFLICT" });
  assert.throws(() => settleTacticWindow(opening, ready, rules, card, input(card, 240, 360, { undefinedGroup: 3 })), { code: "NEEDS_RULING" });
  assert.equal(settled.state.settledSecond, 240);
});

test("一份强化预算可按剧本价格分别使用物资、组织度和既有分钟", () => {
  const priced = parseTacticRules({ ...rawRules, enhancements: {
    ...rawRules.enhancements,
    stamina: { basis: "合成费用", cost: "organization", target: "defense", pointsPerUnit: 0.5 },
    preparation: { basis: "合成费用", cost: "actionMinutes", target: "breakthrough", pointsPerUnit: 2 },
  } });
  const card = priced.compile({ id: "mixed-cost", cost: { supply: 2, organization: 4, actionMinutes: 1 } });
  const stock = { balance: 10, capacity: 20 };
  const opening = initializeReadiness(ready, 240, { supply: { mode: "detailed", materials: {
    fuel: stock, ammunition: stock, general: stock,
  } } });
  const result = settleTacticWindow(opening, ready, priced, card, input(card, 240, 360));
  assert.deepEqual(result.receipt.stock, { ammunition: 2 });
  assert.equal(result.state.organization, 76);
  assert.equal(result.receipt.reservedSeconds, 60);
  assert.equal(result.state.settledSecond, 240);
  assert.deepEqual(result.state.supply, { mode: "detailed", materials: { fuel: stock, ammunition: { balance: 8, capacity: 20 }, general: stock } });
  assert.throws(() => settleTacticWindow(opening, ready, priced, card, input(card, 240, 300)), { code: "NEEDS_RULING", reason: "time-limit" });
  assert.deepEqual(opening.supply, { mode: "detailed", materials: { fuel: stock, ammunition: stock, general: stock } });
});

test("保留战术物资按目标余额实际扣账，不能少付重算成本或透支", () => {
  const card = rules.compile({ id: "retained-cost", cost: { supply: 2 } });
  const stock = { balance: 5, capacity: 20 };
  const opening = initializeReadiness(ready, 240, { supply: { mode: "detailed", materials: {
    fuel: stock, ammunition: stock, general: stock,
  } } });
  const request = input(card, 240, 360);
  const adopted = settleTacticWindow(opening, ready, rules, card, { ...request, retainedStock: { ammunition: 4 } });
  assert.deepEqual(adopted.receipt.ruleStock, { ammunition: 2 });
  assert.deepEqual(adopted.receipt.stock, { ammunition: 4 });
  assert.deepEqual(adopted.state.supply, { mode: "detailed", materials: { fuel: stock, ammunition: { balance: 1, capacity: 20 }, general: stock } });
  assert.throws(() => settleTacticWindow(opening, ready, rules, card, { ...request, retainedStock: { ammunition: 1 } }), /R2_REPLAY_SUPPLY_COST_CONFLICT/);
  assert.throws(() => settleTacticWindow(opening, ready, rules, card, { ...request, retainedStock: { ammunition: 6 } }));
  assert.deepEqual(opening.supply, { mode: "detailed", materials: { fuel: stock, ammunition: stock, general: stock } });
});

test("失效未批准则不扣费；规则限时及资源不足走批准回退，条件首个命中", () => {
  const opening = initializeReadiness(ready, 240, { supply: { mode: "simplified", reserve: { balance: 1, capacity: 72 } } });
  const costly = rules.compile({ id: "costly", cost: { supply: 10 } });
  assert.throws(() => settleTacticWindow(opening, ready, rules, costly, input(costly, 240, 360)), { code: "NEEDS_RULING", reason: "supply" });
  assert.equal(opening.effects, undefined);
  const approved = rules.compile({ id: "approved", cost: { supply: 10 }, fallback: "preserve" });
  const fallback = settleTacticWindow(opening, ready, rules, approved, input(approved, 240, 360));
  assert.deepEqual(fallback.receipt.fallback, { preset: "preserve", reason: "supply" });
  close(fallback.receipt.base.fireSupport, 20 * 20 / 30);
  const brief = rules.compile({ id: "brief", limit: { actionMinutes: 1 }, fallback: "balanced" });
  assert.equal(settleTacticWindow(opening, ready, rules, brief, input(brief, 240, 360)).receipt.fallback?.reason, "time-limit");
  const conditional = rules.compile({ id: "conditional", when: [
    { field: "reserveHours", operator: "lt", value: 1, fallback: "preserve" },
    { field: "organization", operator: "lt", value: 100, fallback: "balanced" },
  ] });
  assert.deepEqual(settleTacticWindow(opening, ready, rules, conditional, input(conditional, 240, 360)).receipt.fallback,
    { preset: "preserve", reason: "reserveHours" });
});
