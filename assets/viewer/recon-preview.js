import { el, seatLabel } from './command-cards.js';

function points(area) {
  if (area.kind === 'point') return [area.point];
  if (area.kind !== 'circle') return area.points ?? [];
  const { lon, lat } = area.center;
  return Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32;
    return { lon: lon + Math.cos(angle) * area.radiusKm / (111.195 * Math.cos(lat * Math.PI / 180)),
      lat: lat + Math.sin(angle) * area.radiusKm / 111.195 };
  });
}
const coords = p => `${p.lon.toFixed(3)}°E ${p.lat.toFixed(3)}°N`;
const areaName = a => a.kind === 'circle' ? `${coords(a.center)} · 半径 ${a.radiusKm.toFixed(2)} km` :
  a.kind === 'point' ? `${coords(a.point)} · 定点` : `${a.kind === 'route' ? '路线' : '多边形'} · ${a.points.length} 点`;

export function reconPanel(records, locate, onPreview) {
  const panel = el('section', '', 'preview-result');
  const areas = [];
  for (const record of records) {
    const { currentCandidate: c, reconReceipt: t, observationKm: range } = record;
    const title = seatLabel(record.seat);
    if (c?.kind !== 'recon' || !c.area || !['point','circle','route','polygon'].includes(c.area.kind)) {
      panel.append(el('p', `${title} · ${c?.kind === 'none' ? '不主动侦察' : '地点待澄清'}`));
      continue;
    }
    const origin = c.area.center ?? c.area.point ?? c.area.points[0];
    const add = (area, kind, label) => areas.push({ kind, area, label: `${title} · ${label}` });
    add(c.area, 'request', '申请区');
    panel.append(el('strong', `${title} · 侦察申请`), el('p', `黄虚线 · ${areaName(c.area)}`));
    const observers = record.observers ?? [];
    if (Number.isFinite(range) && observers.length) {
      for (const center of observers) add({ kind:'circle', center, radiusKm:range }, 'limit', '观察上限');
      panel.append(el('p', `蓝虚线 · 距观察单位最多 ${range} km，未计地形遮挡`));
    } else panel.append(el('p', '观察距离待裁判，申请区不等于实际覆盖。'));
    if (t) {
      for (const area of t.actualCoverage) add(area, 'actual', '实际覆盖');
      const outcomes = { detected:'发现迹象', missed:'未发现目标', identified:'已识别', misjudged:'误判' };
      panel.append(el('p', `H+${record.decisionEffectiveHour} 已发布 · 绿色实线 · 实际覆盖 ${(100*t.coveredFraction).toFixed(1)}%`),
        el('p', t.observations.map(o=>`H+${o.observedAtHour} ${outcomes[o.outcome] ?? o.outcome}`).join('；') || t.reason || '无可见观察记录'));
    } else panel.append(el('p', '预演 · 尚无已发布回执'));
    const focus = el('button','定位申请区');
    focus.onclick = () => locate(null, origin, points(c.area));
    panel.append(focus);
  }
  onPreview({ previewOnly:true, scope:'recon', status:'recon', reconAreas:areas });
  if (areas.length) locate(null,null,areas.flatMap(item=>points(item.area)));
  return panel;
}

export function drawRecon(c, areas, screen) {
  for (const kind of ['limit','actual','request']) for (const item of areas.filter(a=>a.kind===kind)) {
    const path = points(item.area).map(screen);
    if (!path.length) continue;
    const [x,y] = item.area.center ? screen(item.area.center) : path[0];
    c.save();
    const color = {limit:'#48bcff',request:'#ffd447',actual:'#17c379'}[kind];
    c.lineWidth = kind==='actual'?6:2.5; c.strokeStyle=color;
    c.setLineDash(kind==='actual'?[]:[7,4]);
    c.beginPath();
    if (path.length===1) c.arc(x,y,7,0,2*Math.PI);
    else { c.moveTo(...path[0]); for (const p of path.slice(1)) c.lineTo(...p); }
    if (item.area.kind!=='route') { c.closePath(); c.fillStyle=color+'2b'; c.fill(); }
    c.stroke();
    if (kind==='request') {
      c.setLineDash([]); c.beginPath(); c.moveTo(x-11,y); c.lineTo(x+11,y); c.moveTo(x,y-11); c.lineTo(x,y+11); c.stroke();
      c.font='bold 13px sans-serif'; c.strokeStyle='#11212d'; c.lineWidth=4;
      c.strokeText(item.label,x+13,y-12); c.fillStyle=color; c.fillText(item.label,x+13,y-12);
    }
    c.restore();
  }
}
