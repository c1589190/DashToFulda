import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { loadScenario } from "../src/scenario/index.js";
import { runGroundPhase } from "../src/simulation/ground-phase.js";

function fixture() {
  const scenario = loadScenario(resolve("assets"));
  const input = scenario.rounds[0]!.referee;
  const first = { ...input.ground.engagements[0]!, shareIds: [], startHour: 1, endHour: 2 };
  const second = { ...first, id: "next", startHour: 2, endHour: 3 };
  input.ground.engagements = [second, first];
  const run = () => runGroundPhase(scenario.openingState, input, { startHour: 0, endHour: 4 }, new Map());
  return { run, first, second };
}
test("3B 按开始时刻逐场结算，下一场继承前场实际余额", () => {
  const { run } = fixture();
  const result = run();
  const [a, b] = result.engagements;
  assert.equal(a?.combatants?.[1]?.before.personnel, 140);
  assert.equal(b?.combatants?.[1]?.before.personnel, 134);
  assert.equal(b?.combatants?.[1]?.before.equipment.ifv, 11);
  assert.equal(b?.combatants?.[1]?.loss.personnel, 6);
  assert.equal(result.losses.find((l) => l.unitId === "blue-11acr")?.personnel, 12);
});
test("3B 阻止同一单位同时参战或同方交战，拒绝无效地点", () => {
  const overlap = fixture();
  overlap.second.startHour = 1.5;
  assert.throws(overlap.run, /重叠/);
  const friendly = fixture();
  friendly.first.attackerUnit = "blue-3ad";
  assert.throws(friendly.run, /对立双方/);
  const invalid = fixture();
  invalid.first.site!.lat = 123;
  assert.throws(invalid.run, /地点无效/);
});
