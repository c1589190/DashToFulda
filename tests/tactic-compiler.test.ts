import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileTactic, TacticCompileError } from "../src/tactics/compiler.js";
import { parseTacticRules, TACTIC_PRESET_IDS } from "../src/tactics/rules.js";

const rules = { digest: "a".repeat(64), focusIds: ["vehicles"], allowCost: true };
const first = { field: "organization", operator: "lt", value: 40, fallback: "preserve" };
const second = { field: "reserveHours", operator: "lt", value: 20, fallback: "balanced" };

test("卡片规范化兑换、不改写优先级和条件顺序，规则与编译版本绑定", () => {
  const raw = { id: "custom-001", priority: ["artillery", "armor"], commit: 75, exchange: [
    ["breakthrough", "fireSupport", 20], ["infantry", "antiArmor", 10],
  ], cost: { actionMinutes: 15 }, limit: { actionMinutes: 60 }, when: [first, second], fallback: "balanced", focus: "vehicles" };
  const one = compileTactic(raw, rules);
  const two = compileTactic({ ...raw, exchange: [...raw.exchange].reverse(), reserve: 25 }, rules);
  assert.deepEqual(two, one);
  assert.equal(one.instructions.exchange[0]?.ratio, 0.2);
  assert.equal(one.instructions.reserve, 0.25);
  assert.deepEqual(one.instructions.priority, raw.priority);
  assert.deepEqual(one.instructions.when, [first, second]);
  assert.notEqual(compileTactic({ ...raw, when: [second, first] }, rules).digest, one.digest);
  assert.notEqual(compileTactic(raw, { ...rules, digest: "b".repeat(64) }).digest, one.digest);
  assert.equal(compileTactic({ id: "balanced" }, rules).instructions.commit, 1);
});

test("字段定位但不回显提交内容：拒绝环路、脚本、敌情、倍率和骰点", () => {
  const invalid = (value: object, path: string) => assert.throws(() => compileTactic({ id: "x", ...value }, rules),
    failure => failure instanceof TacticCompileError && failure.issues.some(issue => issue.path === path) && !failure.message.includes("PRIVATE_PAYLOAD"));
  invalid({ exchange: [["infantry", "antiArmor", 10], ["antiArmor", "infantry", 10]] }, "exchange");
  invalid({ exchange: [["airDefense", "fireSupport", 10]] }, "exchange.0");
  invalid({ exchange: [["breakthrough", "fireSupport", 20], ["infantry", "antiArmor", 20]] }, "exchange");
  invalid({ script: "PRIVATE_PAYLOAD" }, "script");
  invalid({ multiplier: 2 }, "multiplier");
  invalid({ dice: 100 }, "dice");
  invalid({ when: [{ ...first, field: "hiddenEnemy" }] }, "when.0.field");
  invalid({ when: [{ ...first, fallback: "nested-card" }] }, "when.0.fallback");
  invalid({ when: [first, first] }, "when.1.field");
  invalid({ reserve: 35, commit: 75 }, "reserve");
  invalid({ cost: { actionMinutes: 15 }, limit: { actionMinutes: 14 } }, "cost.actionMinutes");
  invalid({ focus: "unpriced" }, "focus");
});

test("八张标准卡与自定义使用同一编译器；强化与侧重必须有规则出处", () => {
  const raw = JSON.parse(readFileSync("tests/fixtures/tactics-r2.json", "utf8"));
  const rules = parseTacticRules(raw);
  assert.deepEqual([...rules.presets.keys()], [...TACTIC_PRESET_IDS]);
  for (const source of raw.presets) {
    const standard = rules.presets.get(source.id)!;
    assert.deepEqual(standard, rules.compile(source));
    const custom = rules.compile({ ...source, id: "custom-copy" });
    assert.deepEqual(custom.instructions, { ...standard.instructions, id: "custom-copy" });
  }
  assert.deepEqual(rules.presets.get("balanced")?.instructions, rules.compile({ id: "balanced" }).instructions);
  assert.equal(rules.presets.get("preserve")?.instructions.reserve, 0.4);
  assert.ok(rules.priceByKind.get("supply")?.basis);
  assert.ok(rules.policy.focuses.armor?.basis);
  assert.throws(() => rules.compile({ id: "custom", cost: { organization: 10 } }), { code: "INVALID_TACTIC" });
  assert.throws(() => rules.compile({ id: "custom", focus: "secret" }), { code: "INVALID_TACTIC" });
  assert.throws(() => parseTacticRules({ ...raw, presets: raw.presets.map((row: { id: string }) => row.id === "preserve" ?
    { ...row, fallback: "balanced" } : row) }), { code: "INVALID_TACTIC" });
});
