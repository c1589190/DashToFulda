import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { R2ExposureWindow } from "../src/simulation/r2-frontage.js";
import { readTacticExposedPower, settleTacticExchange } from "../src/tactics/exchange.js";
import { parseTacticRules } from "../src/tactics/rules.js";

const rules = parseTacticRules(JSON.parse(readFileSync("tests/fixtures/tactics-r2.json", "utf8")));
const base = { antiArmor: 40, infantry: 30, fireSupport: 20, airDefense: 10, breakthrough: 76.16, defense: 60 };

test("目标 30% 限额最多加 6，80% 效率只扣 7.5；超出来源限额按可用贡献缩减", () => {
  const card = rules.compile({ id: "sample", exchange: [["breakthrough", "fireSupport", 20]] });
  const output = settleTacticExchange(base, card, rules);
  assert.deepEqual(output.receipts, [{ source: "breakthrough", target: "fireSupport", spent: 7.5, gained: 6 }]);
  assert.equal(output.result.fireSupport, 26);
  assert.equal(output.result.breakthrough, 68.66);
  assert.equal(output.targetRemaining.fireSupport, 0);
  assert.throws(() => settleTacticExchange({ ...base, fireSupport: 0 }, card, rules), { code: "NEEDS_RULING" });
  const lowCap = parseTacticRules({ ...rules.policy, sourceCap: 0.05 });
  const capped = settleTacticExchange(base, lowCap.compile({ id: "sample", exchange: [["breakthrough", "fireSupport", 20]] }), lowCap);
  assert.ok(Math.abs(capped.receipts[0]!.spent - base.breakthrough * 0.05) < 1e-12);
});

test("同目标多源并行缩减；六维只按当前投入份额，不把预备或重复暴露计入来源", () => {
  const first = ["fireSupport", "breakthrough", 15];
  const second = ["defense", "breakthrough", 15];
  const card = rules.compile({ id: "sample", exchange: [first, second] });
  const raw = { ...base, breakthrough: 20 };
  const a = settleTacticExchange(raw, card, rules);
  assert.deepEqual(a, settleTacticExchange(raw, rules.compile({ id: "sample", exchange: [second, first] }), rules));
  assert.equal(a.result.breakthrough, 26);
  assert.ok(Math.abs(a.receipts[0]!.gained - 4.5) < 1e-12);
  const scope = { engagementId: "encounter", deploymentId: "d", fromSecond: 0, toSecond: 10 };
  const deployed: R2ExposureWindow = { ...scope, side: "blue", poolId: "active", shares: 50 };
  const accounts = [{ poolId: "active", deploymentId: "d", shares: 100, power: base },
    { poolId: "reserve", deploymentId: "d", shares: 100, power: base }];
  const power = readTacticExposedPower(accounts, [deployed], scope);
  assert.equal(power.breakthrough, 38.08);
  assert.equal(power.fireSupport, 10);
  assert.throws(() => readTacticExposedPower(accounts, [deployed, deployed], scope), { code: "NEEDS_RULING" });
  assert.throws(() => readTacticExposedPower(accounts, [{ ...deployed, shares: 120 }], scope), { code: "NEEDS_RULING" });
});
