import assert from "node:assert/strict";
import test from "node:test";
import { allocateR2Frontage, type R2ExposurePool } from "../src/simulation/r2-frontage.js";

const window = { fromSecond: 0, toSecond: 60 };
const sides = ["red", "blue"] as const;
const steps = sides.flatMap(side => [
  { atSecond: 0, side, frontage: 40, admit: 40 },
  { atSecond: 20, side, frontage: 70, admit: 30 },
  { atSecond: 40, side, frontage: 100, admit: 30 },
]);
function pool(side: "red" | "blue", overrides: Partial<R2ExposurePool> = {}): R2ExposurePool {
  return { id: `${side}.pool`, deploymentId: `${side}.deployment`, side, shares: 100, priority: 10,
    reserve: 0, arrivedSecond: 0, deployedSecond: 0, releaseSecond: 60, ...overrides };
}
const pools = [pool("red"), pool("blue")];
const setup = { engagementId: "synthetic.1", window, pools, steps };

test("双方同刻接续 40/70/100 份均值 70；短场仅首段，交换遍历顺序不变", () => {
  const full = allocateR2Frontage(setup);
  assert.deepEqual(full.slices.map(s => [s.totals.red, s.totals.blue]), [[40, 40], [70, 70], [100, 100]]);
  assert.deepEqual(full.averageShares, { red: 70, blue: 70 });
  assert.deepEqual(allocateR2Frontage({ ...setup, pools: [...pools].reverse(), steps: [...steps].reverse() }), full);
  const short = allocateR2Frontage({ ...setup, window: { fromSecond: 0, toSecond: 20 }, steps: steps.filter(s => s.atSecond === 0) });
  assert.deepEqual(short.averageShares, { red: 40, blue: 40 });
});

test("迟到或未展开不能暴露，预备不补正面空缺；重叠占用被拒绝", () => {
  const roster = [pool("red", { reserve: 25, shares: 50 }), pool("red", {
    id: "late", deploymentId: "late", arrivedSecond: 5, deployedSecond: 25, shares: 60, priority: 0,
  }), pool("blue")];
  const result = allocateR2Frontage({ ...setup, pools: roster });
  assert.deepEqual(result.slices.map(s => [s.fromSecond, s.totals.red]), [[0, 25], [5, 25], [20, 25], [25, 25], [40, 55]]);
  assert.equal(result.exposure.find(x => x.poolId === "late")?.fromSecond, 40);
  assert.deepEqual(result.reserves, [{ poolId: "red.pool", deploymentId: "red.deployment", side: "red", shares: 25 }]);
  assert.ok(result.exposure.every(row => row.poolId !== "red.pool" || row.shares <= 25));
  const incumbent = { ...result.exposure[0]!, engagementId: "other" };
  assert.throws(() => allocateR2Frontage({ ...setup, pools: roster, existing: [incumbent] }), { code: "NEEDS_RULING" });
  assert.throws(() => allocateR2Frontage({ ...setup, pools: [pools[0]!, pools[0]!] }), { code: "NEEDS_RULING" });
  const order = allocateR2Frontage({ ...setup, pools: [pool("red", { shares: 40 }), pool("red", {
    id: "priority", deploymentId: "vanguard", shares: 40, priority: 1,
  }), pool("blue")] });
  assert.equal(order.exposure.find(row => row.side === "red" && row.fromSecond === 0)?.poolId, "priority");
});
