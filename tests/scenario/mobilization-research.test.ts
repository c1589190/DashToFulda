import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeMobilizationFile } from "../../src/mobilization/normalize.js";
import { evaluateMobilizationEligibility } from "../../src/mobilization/rules.js";

test("2.1 核查表覆盖 111 个唯一母 ID，红 50 蓝 61，未知项单列", () => {
  const manifest = JSON.parse(readFileSync(resolve("assets/legacy/manifest.json"), "utf8"));
  const raw = JSON.parse(readFileSync(resolve("assets/scenario/mobilization.json"), "utf8"));
  const file = normalizeMobilizationFile(raw);
  const ids = file.plans.map((plan) => plan.motherId);
  assert.equal(file.plans.length, 111);
  assert.equal(new Set(ids).size, 111);
  assert.equal(file.plans.filter((plan) => plan.side === "red").length, 50);
  assert.equal(file.plans.filter((plan) => plan.side === "blue").length, 61);
  assert.equal(manifest.counts.total, 111);
  assert.equal(manifest.counts.red, 50);
  assert.equal(manifest.counts.blue, 61);
  const doc = readFileSync(resolve("docs/mobilization-research.md"), "utf8");
  assert.match(doc, /唯一母 ID \| 111（红 50、蓝 61）/);
  assert.match(doc, /未知项单列/);
  assert.match(doc, /WP-19MSD/);
  assert.match(doc, /NATO-5PD/);
});

test("2.2 重点样本核查记录六项内容与出处/日期/待裁理由", () => {
  const doc = readFileSync(resolve("docs/mobilization-research.md"), "utf8");
  for (const needle of [
    "平时实有",
    "战时编制",
    "征召时限",
    "开局已动员工时",
    "到场条件",
    "出处 / 日期",
    "估算方法或待裁理由",
    "NATO-5PD 西德第5装甲师",
    "WP-19MSD 东德第19摩步师",
    "Heeresstruktur 4",
    "DVH 18-22",
  ]) {
    assert.equal(doc.includes(needle), true, `缺少 ${needle}`);
  }
});

test("2.3 版本化计划不含待裁启用值，批准计划满足目标不低于初始与工时为正", () => {
  const raw = JSON.parse(readFileSync(resolve("assets/scenario/mobilization.json"), "utf8"));
  const file = normalizeMobilizationFile(raw);
  const approved = file.plans.filter((plan) => plan.approval === "approved");
  assert.equal(approved.length >= 1, true);
  for (const plan of approved) {
    assert.ok(plan.target, `${plan.planId} 缺少目标`);
    assert.ok(plan.normalHours && plan.normalHours > 0);
    assert.ok((plan.target.personnel ?? 0) >= (plan.arrived?.personnel ?? 0));
    for (const [model, count] of Object.entries(plan.arrived?.equipment ?? {})) {
      assert.ok((plan.target.equipment[model] ?? 0) >= count, `${plan.planId} ${model}`);
    }
  }
  const wp19 = file.plans.find((plan) => plan.motherId === "WP-19MSD")!;
  assert.equal(wp19.approval, "pending");
  assert.equal(wp19.target, undefined);
  assert.match(wp19.pendingReason ?? "", /缺少经核定目标/);
  const pendingWithDiff = file.plans.find((plan) => plan.approval === "pending" && plan.target);
  assert.ok(pendingWithDiff);
  assert.equal(file.counts?.pending !== undefined, true);
  // 资格案例：缺编未列入计划不自动动员，高充实率未完成仍属于计划。
  const wp3a = file.plans.find((plan) => plan.motherId === "WP-3A")!;
  assert.notEqual(wp3a.approval, "approved");
  assert.equal(
    evaluateMobilizationEligibility({ includedInPlan: false, fullness: 0.88 }).reason,
    "not-in-plan",
  );
  assert.equal(
    evaluateMobilizationEligibility({ includedInPlan: true, fullness: 0.95, completed: false }).eligible,
    true,
  );
  assert.equal(file.plans.every((plan) => plan.nodeId === plan.motherId), true);
});
