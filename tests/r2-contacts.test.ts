import assert from "node:assert/strict";
import test from "node:test";
import { computeR2ContactEpisodes, type R2Trajectory } from "../src/simulation/r2-contacts.js";
import { scheduleR2Movement } from "../src/simulation/r2-movement-schedule.js";
import { computeContactEvents } from "../src/simulation/r1-contacts.js";

const lat = (km: number) => km / (6371 * Math.PI / 180);
const window = { fromSecond: 0, toSecond: 300 };
function fixed(side: "red" | "blue", km: number, fromSecond = 0, toSecond = 300, corridor?: string): R2Trajectory {
  const to = { lon: 0, lat: lat(km) };
  return { deploymentId: `${side}-deployment`, actionId: `${side}-action`, side,
    segments: [{ fromSecond, toSecond, from: to, to, ...(corridor ? { corridor } : {}) }] };
}

test("R2 只记录时窗重叠的客观候选；30/20/8/2 km 和同走廊边界", () => {
  const episodes = (km: number) => computeR2ContactEpisodes([fixed("red", 0), fixed("blue", km)], window);
  assert.equal(episodes(30).length, 0);
  assert.equal(episodes(20).length, 1);
  assert.deepEqual(episodes(20)[0]!.screen, []);
  assert.deepEqual(episodes(8)[0]!.screen, [window]);
  assert.deepEqual(episodes(8)[0]!.encounter, []);
  assert.deepEqual(episodes(2)[0]!.encounter, [window]);
  assert.deepEqual(episodes(2.0001)[0]!.encounter, []);
  assert.deepEqual(computeR2ContactEpisodes([fixed("red", 0, 0, 100), fixed("blue", 0, 100, 200)], window), []);
  const sameCorridor = computeR2ContactEpisodes([fixed("red", 0, 0, 300, "x"), fixed("blue", 50, 20, 300, "x")], window)[0]!;
  assert.deepEqual([sameCorridor.sameCorridor, sameCorridor.fromSecond, sameCorridor.encounter.length], [true, 20, 0]);
});

test("旧 R1 轨迹仍产生传统接触候选，不采用 R2 的授权和中断结构", () => {
  const trajectories = [fixed("red", 0), fixed("blue", 20)].map(row => ({
    unitId: row.deploymentId, side: row.side,
    segments: row.segments.map(segment => ({ startSecond: segment.fromSecond, endSecond: segment.toSecond,
      from: segment.from, to: segment.to, stationary: true })),
  }));
  const legacy = computeContactEvents(trajectories, { startHour: 0, endHour: 1 });
  assert.equal(legacy.length, 1);
  assert.equal(Object.hasOwn(legacy[0]!, "screen"), false);
});

test("分离再入具有新来源；相同轨迹改变输入顺序不改变事实结果", () => {
  const red = fixed("red", 0);
  const blue = fixed("blue", 0);
  const point = { lon: 0, lat: 0 }, away = { lon: 0, lat: lat(60) };
  blue.segments = [
    { fromSecond: 0, toSecond: 100, from: point, to: away },
    { fromSecond: 100, toSecond: 200, from: away, to: away },
    { fromSecond: 200, toSecond: 300, from: away, to: point },
  ];
  const episodes = computeR2ContactEpisodes([red, blue], window);
  assert.equal(episodes.length, 2);
  assert.notEqual(episodes[0]!.key, episodes[1]!.key);
  assert.ok(episodes[0]!.toSecond < episodes[1]!.fromSecond);
  assert.equal(episodes[0]!.encounter[0]!.fromSecond, 0);
  assert.deepEqual(computeR2ContactEpisodes([blue, red], window), episodes);
  assert.throws(() => computeR2ContactEpisodes([red, red, blue], window), { code: "NEEDS_RULING" });
});

test("合成时序：未获交火决定则穿插；拦截从实际位置扣时，轮末仅保留可用余程", () => {
  const moving = fixed("blue", 0);
  moving.segments = [{ ...window, from: { lon: 0, lat: lat(-20) }, to: { lon: 0, lat: lat(20) } }];
  const red = fixed("red", 0);
  const trajectories = [red, moving];
  const base = { trajectories, round: window, reviewSeconds: [150] };
  const before = structuredClone(trajectories);
  const pass = scheduleR2Movement({ ...base, review: () => undefined });
  assert.deepEqual(pass.trajectories, before);
  assert.ok(pass.reviews.length > 0);
  const aftermath = { [red.deploymentId]: "resume", [moving.deploymentId]: "resume" } as const;
  const review: Parameters<typeof scheduleR2Movement>[0]["review"] = (contact, second) =>
    contact.encounter && second === 150 ? { durationSeconds: 60, aftermath } : undefined;
  const result = scheduleR2Movement({ ...base, review });
  assert.deepEqual(result.revisions.map(x => [x.fromSecond, x.toSecond]), [[150, 210]]);
  const revised = result.trajectories.find(row => row.side === "blue")!;
  assert.deepEqual(revised.segments.map(s => [s.fromSecond, s.toSecond]), [[0, 150], [150, 210], [210, 300], [300, 360]]);
  assert.deepEqual(revised.segments[1]!.from, { lon: 0, lat: 0 });
  assert.equal(revised.segments.at(-2)!.to.lat.toFixed(10), lat(12).toFixed(10));
  assert.deepEqual(scheduleR2Movement({ ...base, trajectories: [...trajectories].reverse(), review }).revisions, result.revisions);
  const invalidate = scheduleR2Movement({ ...base, review: (contact, second) => review(contact, second) &&
    { durationSeconds: 60, aftermath: { ...aftermath, [moving.deploymentId]: "invalidate" } } });
  assert.deepEqual(invalidate.invalidated, [moving.deploymentId]);
  assert.deepEqual(invalidate.trajectories.find(row => row.side === "blue")!.segments.map(s => s.toSecond), [150, 300]);
  assert.throws(() => scheduleR2Movement({ ...base, review: () => ({ durationSeconds: 0, aftermath }) }), { code: "NEEDS_RULING" });
  assert.deepEqual(trajectories, before);
  const reloaded = JSON.parse(JSON.stringify(result.trajectories)) as R2Trajectory[];
  const resumed = scheduleR2Movement({ trajectories: reloaded, round: { fromSecond: 300, toSecond: 360 }, review: () => undefined });
  assert.deepEqual(resumed.revisions, []);
  assert.deepEqual(resumed.trajectories.find(row => row.side === "blue")?.segments.at(-1)?.to, moving.segments[0]?.to);

  const retreat = (toSecond: number): Parameters<typeof scheduleR2Movement>[0]["review"] => (contact, second) =>
    review(contact, second) && { durationSeconds: 60, aftermath: { ...aftermath, [moving.deploymentId]: { retreat: [
      { fromSecond: 180, toSecond, from: { lon: 0, lat: 0 }, to: { lon: 0, lat: lat(-3) } },
    ] } } };
  const withdrew = scheduleR2Movement({ ...base, review: retreat(200) });
  assert.deepEqual(withdrew.invalidated, [moving.deploymentId]);
  assert.deepEqual(withdrew.trajectories.find(row => row.side === "blue")?.segments.map(s => s.toSecond), [150, 180, 200, 300]);
  assert.deepEqual(withdrew.trajectories.find(row => row.side === "blue")?.segments.at(-1)?.to, { lon: 0, lat: lat(-3) });
  assert.throws(() => scheduleR2Movement({ ...base, review: retreat(211) }), { code: "NEEDS_RULING" });
});
