import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { counterIndex, cluster } = await import(pathToFileURL(resolve('assets/viewer/counter-index.js')).href);
const unit = (id: string, x: number, y: number, side = 'blue') => ({ id, side, location: [x, y] });
const project = (location: number[]) => location;
const view = { left: 0, top: 0, w: 300, h: 250, zoom: 1, scale: 1 };

test('远景分阵营聚合，放大拆分，机场与参战单位始终可单独选取', () => {
  const a = unit('a', 50, 50), b = unit('b', 80, 50), red = unit('red', 55, 55, 'red');
  const airport = { ...unit('base', 50, 50), status: 'normal' };
  const index = counterIndex([a, b, red, airport], project);
  const points: unknown[] = [];
  index.visible(view, points);
  const groups = cluster(points, 1, new Set());
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.find((g: { items: unknown[] }) => g.items.length === 2).items, [a, b]);
  assert.equal(cluster(points, 16, new Set()).length, 4);
  assert.equal(cluster(points, 1, new Set([a])).length, 4);
});

test('密集点缓存保留全部成员，平移后边界精确裁剪且不重复投影', () => {
  const units = Array.from({ length: 1000 }, (_, i) => unit(`u${i}`, 64 + i % 32, 80));
  let projected = 0;
  const index = counterIndex(units, (p: number[]) => { projected++; return p; });
  for (const left of [0, -80, -96, 220, 0]) {
    const points: unknown[] = [];
    index.visible({ ...view, left }, points);
    if (!left) assert.equal(points.length, 1);
    const groups = cluster(points, 1, new Set());
    const actual = groups.flatMap((group: { items: unknown[] }) => group.items);
    assert.deepEqual(actual, units.filter(u => u.location[0]! + left >= 0 && u.location[0]! + left <= view.w));
  }
  const points: unknown[] = [];
  index.visible({ ...view, battle: true }, points);
  assert.equal(cluster(points, 1, new Set([units[0]])).length, 2);
  assert.equal(projected, units.length);
});
