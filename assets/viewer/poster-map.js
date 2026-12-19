import { intelMap } from './intel-map.js';

// Use the workbench renderer at a fixed output resolution, independent of browser zoom.
export async function openingMap(vectors, frame) {
  const parent = document.createElement('div');
  parent.style.cssText = 'position:fixed;left:-5000px;top:0;width:1872px;height:2180px;visibility:hidden';
  const source = parent.appendChild(document.createElement('canvas'));
  document.body.append(parent);
  let positions;
  const options = { snapshot: true, individual: true, pixelRatio: 2, detail: false,
    onCounters(groups) {
      positions = new Map(groups.map(({items, x, y, width, height}) =>
        [items[0].id, {x, y, width, height}]));
    },
  };
  const map = await intelMap(source, vectors.grid, vectors, () => {}, () => {}, options);
  // Fit the full atlas first, then trim margins only if all opening positions fit.
  map.set(frame);
  map.magnify(1.38);
  function paint(detail) {
    options.detail = detail;
    map.set(frame);
    const located = frame.units.filter(u => u.location).length;
    if (Number(source.dataset.visibleObjects) < located) map.reset();
    if (Number(source.dataset.visibleObjects) !== located) throw Error('有兵牌位于地图范围之外');
    if (positions.size !== located) throw Error('兵牌与名册无法对应');
    return {source, positions};
  }
  return paint;
}
