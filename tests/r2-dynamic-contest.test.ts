import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { lockR2ContestDice } from "../src/simulation/r2-draft-store.js";
import { evaluateR2Contest } from "../src/simulation/r2-contest.js";
import { settleTacticWindow } from "../src/tactics/settlement.js";
import { parseTacticRules } from "../src/tactics/rules.js";
import { r2IntensityRules, selectR2Intensity } from "../src/simulation/r2-intensity.js";
import { buildR2ProbabilityTable, classifyR2Contest, outcomeForR2Roll, R2_OUTCOMES } from "../src/simulation/r2-probability.js";
import { calculateR2SceneWeight, r2SceneRules, type R2PowerWindow } from "../src/simulation/r2-scene.js";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { makeTempDir } from "./helpers.js";

const fixture = JSON.parse(readFileSync("tests/fixtures/dynamic-r2.json", "utf8"));
const sceneRules = r2SceneRules.parse(fixture.scene);
const intensityRules = r2IntensityRules.parse(fixture.intensity);
const probability = fixture.probability;
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`);
const a: R2PowerWindow = {
  fromSecond: 0, toSecond: 120, observedFireFraction: 1,
  power: { antiArmor: 70.72, infantry: 81.6, fireSupport: 20, airDefense: 12, breakthrough: 76.16, defense: 65.28 },
  penetration: [{ penetration: 5, power: 70.72 }], facing: [{ equipmentId: "synthetic-pool", armor: 5, quantity: 1 }],
};
const b: R2PowerWindow = { ...a, power: { antiArmor: 80, infantry: 60, fireSupport: 25, airDefense: 8, breakthrough: 48, defense: 96 },
  penetration: [{ penetration: 5, power: 80 }] };
const plain = { scene: "plain", fromSecond: 0, toSecond: 120, posture: "attack" } as const;

test("平原分项 345.344 对 372，观察、有效近援、装甲对位仅一次，防空独立", () => {
  const weight = (windows: R2PowerWindow[]) => calculateR2SceneWeight(sceneRules, { ...plain, windows }).weight;
  const base = weight([a]);
  close(base, 345.344);
  close(calculateR2SceneWeight(sceneRules, { ...plain, posture: "defense", windows: [b] }).weight, 372);
  close(weight([{ ...a, toSecond: 60 }]), base / 2);
  close(weight([{ ...a, power: { ...a.power, airDefense: 500 } }]), base);
  const support = [{ id: "close-support-1", points: 10 }];
  close(weight([{ ...a, observedFireFraction: 0.5, support }]), base - 16 + 10);
  close(weight([{ ...a, penetration: [{ penetration: 4, power: 10 }] }]), base - 70.72 * 0.5 * 2.2);
  assert.throws(() => weight([{ ...a, support: [...support, ...support] }]), { code: "NEEDS_RULING" });
  assert.throws(() => weight([a, { ...a, fromSecond: 60 }]), { code: "NEEDS_RULING" });
  assert.equal(new Set((["plain", "city", "forest", "mountain", "river"] as const).map(scene =>
    calculateR2SceneWeight(sceneRules, { ...plain, scene, windows: [a] }).weight)).size, 5);
});

test("四档按投入、接续、意图和时长判定，主持例外保留自动依据，后勤口径独立", () => {
  const normal = { intent: "deliberate" as const, durationSeconds: 900, exposedFraction: 0.35, reinforcements: 0 };
  assert.equal(selectR2Intensity(intensityRules, { ...normal, durationSeconds: 899 }).level, "low");
  assert.equal(selectR2Intensity(intensityRules, normal).level, "normal");
  const high = { ...normal, durationSeconds: 2700, exposedFraction: 0.6, reinforcements: 1 };
  assert.equal(selectR2Intensity(intensityRules, high).level, "high");
  assert.equal(selectR2Intensity(intensityRules, { ...high, reinforcements: 0 }).level, "normal");
  const extreme = { ...high, intent: "urgent" as const, durationSeconds: 5400, exposedFraction: 0.8, reinforcements: 2 };
  assert.equal(selectR2Intensity(intensityRules, extreme).level, "extreme");
  assert.equal(selectR2Intensity(intensityRules, { ...extreme, intent: "deliberate" }).level, "high");
  const overridden = selectR2Intensity(intensityRules, extreme, { level: "normal", basis: "合成对照", refereeId: "host" });
  assert.deepEqual(overridden, { level: "normal", multiplier: 1.15, matched: "extreme", automaticLevel: "extreme", basis: "合成对照", source: "host", refereeId: "host" });
  assert.throws(() => selectR2Intensity(intensityRules, extreme, { level: "normal", basis: "", refereeId: "host" }), { code: "NEEDS_RULING" });
  const readiness = parseReadinessRules({ schemaVersion: 1, basis: "合成对照" });
  assert.deepEqual(Object.values(readiness.supply.intensity), [2, 2, 3, 4]);
  assert.deepEqual(Object.values(intensityRules.lossMultiplier), [1, 1.15, 1.4, 1.7]);
});

test("RD100 默认表 90000 对整数与精确商余数一致，半格两侧不吸附", () => {
  function even(n: number, d: number) {
    const q = Math.floor(n / d), twice = 2 * (n % d);
    return q + Number(twice > d || (twice === d && q % 2 === 1));
  }
  let errors = 0;
  for (let a = 1; a <= 300; a++) for (let b = 1; b <= 300; b++) {
    const draw = even(40 * Math.min(a, b), a + b);
    const win = even((100 - draw) * a * a, a * a + b * b);
    const cells = buildR2ProbabilityTable(a, b, probability).cells;
    if (cells[2] !== draw || cells[0]! + cells[1]! !== win) errors++;
  }
  assert.equal(errors, 0);
  for (const a of [5 - 1e-15, 5, 5 + 1e-15]) {
    assert.equal(outcomeForR2Roll(buildR2ProbabilityTable(a, 3, probability), 63), a > 5 ? "a-limited" : "draw");
  }
});

test("决定性比例按十进制向下取整，镜像与真边界两侧不吸附", () => {
  for (const [decisiveShare, expected] of [[0.29, 29], [0.2899999999999999, 28], [0.2900000000000001, 29]] as const) {
    const rules = { ...probability, decisiveShare };
    const table = buildR2ProbabilityTable(79, 1, rules);
    assert.equal(table.cells[0], expected);
    assert.equal(buildR2ProbabilityTable(1, 79, rules).cells[4], expected);
    assert.equal(outcomeForR2Roll(table, 29), expected === 29 ? "a-decisive" : "a-limited");
  }
});

test("动态表覆盖全部 100 点，等势镜像、10:1 僵持 4 格、极端权重与零格", () => {
  const table = buildR2ProbabilityTable(345.344, 372, probability);
  assert.deepEqual(table.cells, [9, 28, 19, 33, 11]);
  const counts = new Map(R2_OUTCOMES.map(outcome => [outcome, 0]));
  for (let roll = 1; roll <= 100; roll++) {
    const outcome = outcomeForR2Roll(table, roll);
    counts.set(outcome, counts.get(outcome)! + 1);
  }
  assert.deepEqual([...counts.values()], table.cells);
  assert.equal(outcomeForR2Roll(table, 36), "a-limited");
  assert.equal(outcomeForR2Roll(table, 56), "draw");
  assert.equal(outcomeForR2Roll(table, 57), "b-limited");
  assert.equal(buildR2ProbabilityTable(10, 1, probability).cells[2], 4);
  const equal = buildR2ProbabilityTable(Number.MAX_VALUE, Number.MAX_VALUE, { ...probability, baseDraw: 19 });
  assert.deepEqual(equal.cells, [10, 30, 20, 30, 10]);
  const extreme = buildR2ProbabilityTable(Number.MIN_VALUE, Number.MAX_VALUE, probability);
  assert.deepEqual(extreme.cells, [0, 0, 0, 75, 25]);
  assert.equal(outcomeForR2Roll(extreme, 1), "b-limited");
  const facts = { exchangedFire: true, defending: true, aExposed: true, bExposed: true, a: 1, b: 1 };
  assert.equal(classifyR2Contest({ ...facts, defending: false }, probability).status, "check-control");
  assert.equal(classifyR2Contest({ ...facts, exchangedFire: false }, probability).status, "no-contest");
  assert.equal(classifyR2Contest({ ...facts, bExposed: false }, probability).status, "no-contest");
  assert.equal(classifyR2Contest({ ...facts, a: 0, b: 0 }, probability).status, "no-contest");
  assert.throws(() => classifyR2Contest({ ...facts, a: 0 }, probability), { code: "NEEDS_RULING" });
});

test("隔离试算从双方的实际战术事件回执锁表，未交火不写骰稿", () => {
  const save = makeTempDir("r2-contest-receipts");
  const readiness = parseReadinessRules({ schemaVersion: 1, basis: "合成战果联调" });
  const tactics = parseTacticRules(JSON.parse(readFileSync("tests/fixtures/tactics-r2.json", "utf8")));
  const anchor = { campaignId: "synthetic", engagementId: "contact", openingSecond: 0, openingDigest: "a".repeat(64), rulesDigest: "b".repeat(64) };
  const window = (input: R2PowerWindow, side: "red" | "blue") => {
    const { fromSecond, toSecond, power, ...rest } = input;
    const scope = { fromSecond, toSecond, engagementId: anchor.engagementId, deploymentId: side };
    const receipt = settleTacticWindow(initializeReadiness(readiness, fromSecond), readiness, tactics, tactics.presets.get("balanced")!, {
      scope, intensity: "low", actionId: side, pools: [{ poolId: side, deploymentId: side, power, shares: 1 }],
      chosen: { lossBudget: {}, exposure: [{ ...scope, side, poolId: side, shares: 1 }] },
    }).receipt;
    return { ...rest, fromSecond, toSecond, receipts: [receipt] };
  };
  const settings = { scene: sceneRules, probability, intensity: intensityRules };
  const facts = { anchor, scene: "plain", fromSecond: 0, toSecond: 120, defending: true, exchangedFire: true,
    a: { posture: "attack", windows: [window(a, "blue")] }, b: { posture: "defense", windows: [window(b, "red")] },
    intensity: { intent: "probe", exposedFraction: 1, reinforcements: 0 } } as const;
  const observed = evaluateR2Contest(save, settings, { ...facts, exchangedFire: false }, () => assert.fail("未交火不得取骰"));
  assert.equal(observed.status, "no-contest");
  const result = evaluateR2Contest(save, settings, facts, () => 36);
  assert.equal(result.status, "contest");
  if (result.status !== "contest") throw new Error("未结算共同战果");
  assert.deepEqual(result.dice.record.table.cells, [9, 28, 19, 33, 11]);
  assert.equal(result.intensity.level, "low");
  const weighted = evaluateR2Contest(save, settings, { ...facts, anchor: { ...anchor, engagementId: "contact" },
    weightRuling: { a: 450, b: 300, basis: "合成裁定", refereeId: "host", decidedAt: "2026-01-01T00:00:00Z" },
    ruling: { mode: "specified", source: "gm", roll: 36, operationId: "450-300", basis: "合成裁定",
      refereeId: "host", decidedAt: "2026-01-01T00:00:00Z" },
  }, () => assert.fail("指定骰不得随机取骰"));
  assert.equal(weighted.status, "contest");
  if (weighted.status !== "contest") throw new Error("未结算共同战果");
  assert.deepEqual(weighted.dice.record.table.weights, [450, 300]);
  assert.deepEqual(weighted.weightSelection.rules, result.weightSelection.rules);
  assert.deepEqual(weighted.weightSelection.adopted, { a: 450, b: 300 });
});

test("首次锁表才取骰；同场分段重启复用，改表、改锚点和损坏都不能静默重抽", () => {
  const save = makeTempDir("r2-private-dice");
  const contest = { campaignId: "synthetic", openingSecond: 0, openingDigest: "a".repeat(64), rulesDigest: "b".repeat(64), engagementId: "contact-1" };
  const table = buildR2ProbabilityTable(345.344, 372, probability);
  const original = lockR2ContestDice(save, contest, table, () => 36);
  const unexpected = () => assert.fail("不得再掷骰");
  assert.equal(original.outcome, "a-limited");
  const restarted = lockR2ContestDice(save, structuredClone(contest), structuredClone(table), unexpected);
  assert.equal(restarted.reused, true);
  assert.deepEqual(restarted.record, original.record);
  assert.throws(() => lockR2ContestDice(save, contest, buildR2ProbabilityTable(346, 372, probability), unexpected), { code: "NEEDS_RULING" });
  assert.throws(() => lockR2ContestDice(save, { ...contest, openingDigest: "c".repeat(64) }, table, unexpected), { code: "NEEDS_RULING" });
  const path = join(save, "drafts", readdirSync(join(save, "drafts"))[0]!);
  writeFileSync(path, JSON.stringify({ ...original.record, roll: 57 }));
  assert.throws(() => lockR2ContestDice(save, contest, table, unexpected), { code: "NEEDS_RULING" });
});

test("R2 忠实、独立、指定骰和指定战果分别锁定来源，重启复用", () => {
  const sourceDir = makeTempDir("r2-ruling-source");
  const targetDir = makeTempDir("r2-ruling-target");
  const anchor = { campaignId: "synthetic", openingSecond: 0, openingDigest: "a".repeat(64), rulesDigest: "b".repeat(64), engagementId: "event" };
  const table = buildR2ProbabilityTable(345.344, 372, probability);
  const first = lockR2ContestDice(sourceDir, anchor, table, () => 36);
  const inherited = { nodeId: "source", roundDigest: "c".repeat(64), ordersDigest: "d".repeat(64), record: first.record };
  let draws = 0;
  const draw = () => { draws++; return 51; };
  const meta = { refereeId: "host", decidedAt: "2026-01-01T00:00:00.000Z", basis: "合成对照" };
  const modes = [
    [undefined, 36, 0],
    [{ ...meta, operationId: "independent", mode: "independent" }, 51, 1],
    [{ ...meta, operationId: "specified", mode: "specified", source: "gm", roll: 85 }, 85, 0],
    [{ ...meta, operationId: "outcome", mode: "outcome", outcome: "a-decisive" }, undefined, 0],
    [{ ...meta, operationId: "external", mode: "specified", source: "external", roll: 85 }, 85, 0],
  ] as const;
  for (const [choice, roll, expectedDraws] of modes) {
    draws = 0;
    const result = lockR2ContestDice(targetDir, anchor, table, draw, inherited, false, choice);
    assert.equal(result.record.roll, roll);
    assert.equal(draws, expectedDraws);
    assert.equal(result.record.origin?.diceDigest, inherited.record.digest);
    assert.deepEqual(result.record.ruling, choice);
    if (choice?.mode === "outcome") assert.equal(result.outcome, choice.outcome);
    const restarted = lockR2ContestDice(targetDir, anchor, table, () => assert.fail("重启不得重抽"), inherited, true, choice);
    assert.equal(restarted.reused, true);
    assert.deepEqual(restarted.record, result.record);
  }
  const [, , [specified]] = modes;
  assert.throws(() => lockR2ContestDice(targetDir, anchor, table, draw, inherited, false, { ...specified, roll: 84 }), { code: "NEEDS_RULING" });
  assert.throws(() => lockR2ContestDice(targetDir, anchor, table, draw, inherited, false, { ...specified, operationId: "invalid", roll: 101 }), { code: "NEEDS_RULING" });
  const [, [independent]] = modes;
  assert.throws(() => lockR2ContestDice(targetDir, anchor, table, draw, undefined, false, independent), { code: "NEEDS_RULING" });
  const [, , , [manual]] = modes;
  const noDice = lockR2ContestDice(targetDir, anchor, table, draw, inherited, true, manual).record;
  const faithfullyReplayed = lockR2ContestDice(makeTempDir("r2-ruling-inherit-no-dice"), anchor, table,
    () => assert.fail("不得给无骰来源补骰"), { ...inherited, record: noDice });
  assert.equal(faithfullyReplayed.outcome, "a-decisive");
  assert.equal(Object.hasOwn(faithfullyReplayed.record, "roll"), false);
});
