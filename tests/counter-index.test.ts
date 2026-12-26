import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { counterIndex, cluster } = await import(pathToFileURL(resolve('assets/viewer/counter-index.js')).href);
test('席位配置、浅色对比度与缺省阵营色', async () => {
  const { seatStyle } = await import(pathToFileURL(resolve('assets/viewer/cartography.js')).href);
  const custom = { 'blue:test': { color: '#fffacc', label: '试验席' } };
  assert.deepEqual(seatStyle('blue:test', 'blue', custom), { color: '#fffacc', ink: '#09141c', label: '试验席' });
  assert.equal(seatStyle('blue:none', 'blue').color, '#a1bdd1');
  assert.equal(seatStyle('red:south', 'red').ink, '#ffffff');
});
const unit = (id: string, x: number, y: number, side = 'blue') => ({ id, side, location: [x, y] });
const project = (location: number[]) => location;
test('同地远景按可见部署单位计数，近景双方按席位还原', () => {
  const units = ['blue', 'red'].flatMap((side) =>
    Array.from({ length: 5 }, (_, i) => ({
      ...unit(side + i, 70, 70, side),
      formation: { seat: side + ':' + (i < (side === 'blue' ? 3 : 4) ? 'a' : 'b') },
      ...(i >= (side === 'blue' ? 3 : 4) ? { symbol: { arm: 'headquarters' } } : {}),
    })),
  );
  const ix = counterIndex([...units, units[0], { ...unit('hidden', 70, 70), hidden: true }, unit('off', 301, 70)], project);
  for (const [zoom, expected] of [
    [1, [5, 5]],
    [2, [1, 2, 3, 4]],
    [5, Array(10).fill(1)],
  ] as const) {
    const points: unknown[] = [];
    ix.visible({ ...view, zoom, expanded: zoom >= 4 }, points);
    const groups = zoom >= 4 ? points.map((p) => ({ items: [p] })) : cluster(points, zoom, new Set());
    assert.deepEqual(groups.map((g: { items: unknown[] }) => g.items.length).sort(), expected);
  }
});
const view = { left: 0, top: 0, w: 300, h: 250, zoom: 1, scale: 1 };

test('远景分阵营聚合，放大拆分，机场与参战单位始终可单独选取', () => {
  const a = unit('a', 50, 50),
    b = unit('b', 80, 50),
    red = unit('red', 55, 55, 'red');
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

test('接战兵牌复用席位和军标，分遣按来源实投，密集同址仍逐一命中，不带轮末余额', async () => {
  const {frontCounters}=await import(pathToFileURL(resolve('assets/viewer/battle-front.js')).href);
  const {hitCounter}=await import(pathToFileURL(resolve('assets/viewer/cartography.js')).href);
  const disks=Array.from({length:18},(_,i)=>({id:`u${i}`,side:'red',radius:10,x:0,y:0}));
  const units=disks.map(({id,side})=>({id,side,name:`测试第${id.slice(1)}装甲师`,symbol:{arm:'armor',echelon:'division'},
    formation:{seat:'red:test'},personnel:99,location:{lat:51,lon:10}}));
  const stage={clientWidth:390,clientHeight:700,getBoundingClientRect:()=>({left:0,top:0})};
  const desk={offsetWidth:370,getBoundingClientRect:()=>({top:330})};
  const front={disks,latitude:50,groups:[{source:'u0',deployments:['detachment']}]};
  const review={front,forces:[{id:'detachment',shares:22}]};
  const hits=frontCounters(stage,()=>[195,165],{review,desk,site:{}},units);
  assert.equal(hits.length,disks.length);
  for(const g of hits){
    const u=hitCounter(hits,g.x,g.y)[0];
    assert.equal(u.id,g.items[0].id);
    assert.equal(u.name,g.caption);
    assert.equal(u.formation.seat,'red:test');
    assert.equal(u.symbol.arm,'armor');
    assert.equal(u.committed,u.id==='u0'?22:0);
    assert.equal(u.personnel,undefined);
    assert.deepEqual([g.ax,g.ay,u.location.lat,u.location.lon],[195,165,0,0]);
  }
});

test('密集点缓存保留全部成员，平移后边界精确裁剪且不重复投影', () => {
  const units = Array.from({ length: 1000 }, (_, i) => unit(`u${i}`, 64 + (i % 32), 80));
  let projected = 0;
  const index = counterIndex(units, (p: number[]) => {
    projected++;
    return p;
  });
  for (const left of [0, -80, -96, 220, 0]) {
    const points: unknown[] = [];
    index.visible({ ...view, left }, points);
    if (!left) assert.equal(points.length, 1);
    const groups = cluster(points, 1, new Set());
    const actual = groups.flatMap((group: { items: unknown[] }) => group.items);
    assert.deepEqual(
      actual,
      units.filter((u) => u.location[0]! + left >= 0 && u.location[0]! + left <= view.w),
    );
  }
  const points: unknown[] = [];
  index.visible({ ...view, battle: true }, points);
  assert.equal(cluster(points, 1, new Set([units[0]])).length, 2);
  assert.equal(projected, units.length);
});
