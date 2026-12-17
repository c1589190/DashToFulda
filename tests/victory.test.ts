import test from "node:test";
import assert from "node:assert/strict";
import { buildSignedRound } from "./round-fixture.js";
import { determineExit, inGermany } from "../src/simulation/victory.js";
import { runTrial } from "../src/simulation/trial.js";

const inside = { lon: 9.68, lat: 50.56 },
  outside = { lon: 4.9, lat: 52.37 };
const move = (unitId: string, endHour: number) => ({ unitId, from: inside, to: outside, startHour: 0, endHour });
test("现代德国边界覆盖东西德、北部岛屿和南部，邻国在外", () => {
  for (const [lon, lat] of [
    [9.68, 50.56],
    [13.4, 52.52],
    [8.31, 54.91],
    [11.58, 48.14],
    [12.37, 51.34],
  ] as const)
    assert.ok(inGermany({ lon, lat }));
  assert.equal(inGermany(outside), false);
});
test("越境判胜依据首次到达时间，双方同时抵达为平局，排除境外出发和零员单位", () => {
  const { state } = buildSignedRound();
  const a = move("blue-11acr", 2),
    b = move("red-1st-armor", 3);
  assert.equal(determineExit(state, [b, a])?.winner, "blue");
  assert.equal(determineExit(state, [b, { ...a, endHour: 3 }])?.winner, "draw");
  assert.equal(determineExit(state, [{ ...a, from: outside }]), undefined);
  state.units[a.unitId]!.personnel = 0;
  assert.equal(determineExit(state, [b, a])?.winner, "red");
});
test("试算产生终局后拒绝继续推进", () => {
  const { state, frozenOrders, refereeInput } = buildSignedRound();
  refereeInput.ground.movements[0]!.to = outside;
  const trial = runTrial(state, frozenOrders, refereeInput);
  assert.ok(trial.candidateState.victory);
  assert.equal(state.victory, undefined);
  assert.throws(() => runTrial(trial.candidateState, frozenOrders, refereeInput), { code: "CAMPAIGN_ENDED" });
});
