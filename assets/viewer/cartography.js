import { cluster } from './counter-index.js';

export const shortName = (item) => item.name.replace(/^(蓝方|红方)/, "").replace("合成", "");
const ranks = {
  battalion: "II",
  regiment: "III",
  brigade: "X",
  division: "XX",
  corps: "XXX",
  army: "XXXX",
  armyGroup: "XXXXX",
};
const colors = { blue: "#a1bdd1", red: "#dca099", civilian: '#d5d3bc' };

const offsets = [[0, 0]];
const pinOffsets = [[0, 0]];
for (let r = 1; r < 10; r++) {
  for (let j = 0; j < 12; j++) {
    const x = Math.cos(j * Math.PI / 6) * r, y = Math.sin(j * Math.PI / 6) * r;
    offsets.push([x * 20, y * 20]);
    pinOffsets.push([x * 12, y * 12]);
  }
}
function layout(groups, w, h, point, reserved = [], counterScale = 1) {
  const placed = [...reserved];
  if (point) placed.push({ x: point[0], y: point[1], width: 56, height: 56 });
  for (const g of groups) {
    const u = g.items[0];
    g.scale = u.status || u.posterCode ? 1 : counterScale;
    g.ax = g.x;
    g.ay = g.y;
    // 单场接战使用有名称的独立兵牌，不能因避让退化成无番号的符号。
    const variants = g.caption
      ? [[Math.min(w < 510 ? 90 : 116, Math.max(66, g.caption.length * 11 + 6)), 52]]
      : u.status ? [[9, 9]]
      : g.items.length > 1
        ? [[42, 34]]
        : [
            [70, 66],
            [68, 52],
            ...(u.posterCode ? [] : [[42, 40]]),
          ];
    let best = Infinity;
    for (let k = 0; k < variants.length; k++) {
      const [width, height] = variants[k].map(n => n * g.scale);
      if (k * 8 >= best) break;
      for (const [dx, dy] of u.status ? pinOffsets : offsets) {
          const x = Math.max(width / 2, Math.min(w - width / 2, g.ax + dx * g.scale));
          const y = Math.max(height / 2, Math.min(h - height / 2, g.ay + dy * g.scale));
          const score = Math.hypot(x - g.ax, y - g.ay) + k * 8;
          if (
            score >= best ||
            placed.some(
              (p) =>
                Math.abs(x - p.x) < (p.width + width) / 2 + 2 && Math.abs(y - p.y) < (p.height + height) / 2 + 2,
            )
          )
            continue;
          Object.assign(g, { x, y, width, height, baseHeight: variants[k][1] });
          best = score;
          if (dx === 0 && dy === 0) break;
        }
    }
    if (!g.width) {
      const [width, height] = variants.at(-1);
      Object.assign(g,{width:width*g.scale,height:height*g.scale,baseHeight:height});
      g.x = Math.max(g.width/2,Math.min(w-g.width/2,g.ax));
      g.y = Math.max(g.height/2,Math.min(h-g.height/2,g.ay));
    }
    placed.push(g);
  }
  return groups;
}
// Use one slot per counter. Keep the actual station clear whenever the card moves.
function spread(troops, w, h, point) {
  if (!troops.length) return;
  const indexed = troops.some(g => g.items[0].posterCode);
  const sx = indexed ? 94 : Math.max(8, Math.min(42, Math.floor(Math.sqrt(w * h / (troops.length + 1) * 1.15))));
  const sy = indexed ? 50 : Math.max(6, Math.min(23, Math.floor(sx * .58)));
  const cols = Math.max(1, Math.floor(w / Math.max(1, sx)));
  const rows = Math.max(1, Math.floor(h / Math.max(1, sy)));
  const slots = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = (w - cols * sx) / 2 + (i + .5) * sx;
    const y = (h - rows * sy) / 2 + (j + .5) * sy;
    if (point && Math.abs(point[0] - x) < sx / 2 + 28 && Math.abs(point[1] - y) < sy / 2 + 28) continue;
    slots.push({ x, y, blocked: troops.some(g => Math.abs(g.x-x) < sx/2+2 && Math.abs(g.y-y) < sy/2+2) });
  }
  for (const g of troops) {
    g.ax = g.x;
    g.ay = g.y;
    let best = Infinity, index = -1;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const d = (s.x-g.x)**2 + (s.y-g.y)**2 + (s.blocked ? w*w+h*h : 0);
      if (d < best) { best = d; index = i; }
    }
    const slot = slots.splice(index, 1)[0];
    Object.assign(g, { x: slot?.x ?? g.x, y: (slot?.y ?? g.y)+(indexed?8:0), width: sx-4, height: indexed?28:sy-4, compact: true });
  }
  // Exchanging two destinations removes crossed leaders without moving the stations.
  const distance = (a,b) => Math.hypot(a.ax-b.x, a.ay-b.y);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i=0; i<troops.length; i++) for (let j=0; j<i; j++) {
      const a = troops[i], b = troops[j];
      if (distance(a,b)+distance(b,a) + .1 < distance(a,a)+distance(b,b)) {
        [a.x,b.x] = [b.x,a.x]; [a.y,b.y] = [b.y,a.y]; changed = true;
      }
    }
    if (!changed) break;
  }
}
// Generic Cold-War NATO branch pictograms. Geometry is deliberately simple so
// the frame, size marker and unit code remain legible at both map scales.
function drawBranch(c, arm, hw, hh, ink) {
  const line = (a, b, d, e) => { c.beginPath(); c.moveTo(a * hw, b * hh); c.lineTo(d * hw, e * hh); c.stroke(); };
  const circle = (x, y, rx, ry = rx) => { c.beginPath(); c.ellipse(x * hw, y * hh, rx * hw, ry * hh, 0, 0, 2 * Math.PI); c.stroke(); };
  const cross = () => { line(-.72, -.7, .72, .7); line(-.72, .7, .72, -.7); };
  c.save();
  c.lineWidth = hw > 10 ? 1.6 : 1.15;
  c.strokeStyle = ink;
  c.fillStyle = ink;
  c.lineJoin = 'round';
  if (['armor', 'mechanized', 'cavalry'].includes(arm)) circle(0, 0, .61, .55);
  if (['mechanized', 'infantry'].includes(arm)) cross();
  else if (['cavalry', 'recon', 'armoredRecon'].includes(arm)) line(-.72, .7, .72, -.7);
  else if (['airborne', 'airAssault', 'mountain'].includes(arm)) {
    cross();
    c.beginPath(); c.moveTo(-.55 * hw, .48 * hh); c.lineTo(0, .83 * hh); c.lineTo(.55 * hw, .48 * hh); c.stroke();
  } else if (arm === 'artillery' || arm === 'fieldArtillery' || arm === 'mortar' || arm === 'mlrs') {
    c.beginPath(); c.arc(0, 0, Math.min(hw, hh) * .28, 0, 2 * Math.PI); c.fill();
  } else if (arm === 'airDefense' || arm === 'aaa') {
    c.beginPath(); c.arc(0, .2 * hh, .56 * hw, Math.PI, 0); c.stroke();
    line(-.64, .42, .64, .42);
  } else if (arm === 'engineer') {
    line(-.48, -.78, -.48, .78); line(-.48, -.78, .63, -.78); line(-.48, 0, .55, 0); line(-.48, .78, .63, .78);
  } else if (arm === 'signal' || arm === 'communications') {
    c.beginPath(); c.moveTo(.44 * hw, -.82 * hh); c.lineTo(-.28 * hw, .05 * hh); c.lineTo(.28 * hw, .05 * hh); c.lineTo(-.44 * hw, .82 * hh); c.stroke();
  } else if (arm === 'air' || arm === 'aviation' || arm === 'naval') {
    c.beginPath(); c.moveTo(0, -.85 * hh); c.lineTo(.13 * hw, -.06 * hh); c.lineTo(.8 * hw, .15 * hh); c.lineTo(.13 * hw, .23 * hh);
    c.lineTo(.13 * hw, .69 * hh); c.lineTo(.38 * hw, .86 * hh); c.lineTo(-.38 * hw, .86 * hh); c.lineTo(-.13 * hw, .69 * hh);
    c.lineTo(-.13 * hw, .23 * hh); c.lineTo(-.8 * hw, .15 * hh); c.lineTo(-.13 * hw, -.06 * hh); c.closePath(); c.stroke();
  } else if (arm === 'missile') {
    line(0, -.83, 0, .48); line(0, -.83, .3, -.32); line(0, -.83, -.3, -.32);
    line(0, .38, .48, .8); line(0, .38, -.48, .8);
  } else if (arm === 'medical') {
    line(-.58, 0, .58, 0); line(0, -.72, 0, .72);
  } else if (arm === 'maintenance') {
    c.beginPath(); c.arc(-.25 * hw, 0, .31 * hw, 0, 2 * Math.PI); c.stroke();
    line(.06, 0, .74, 0); line(.74, -.32, .74, .32);
  } else if (arm === 'chemical') {
    for (const [x,y] of [[0,-.38],[-.42,.27],[.42,.27]]) circle(x,y,.25);
  } else if (arm === 'borderGuard') {
    line(-.68, -.7, -.15, .7); line(-.68, -.7, -.44, -.7); line(-.15, .7, .11, .7); line(.25, -.7, .78, .7); line(.25, -.7, .49, -.7);
  } else if (arm === 'antiTank') {
    line(-.78, .66, .64, -.67); line(-.78, -.66, .64, .66);
    c.beginPath(); c.arc(0, 0, Math.min(hw, hh) * .22, 0, 2 * Math.PI); c.fill();
  } else if (['logistics', 'supply', 'support', 'transport', 'transportation'].includes(arm)) {
    line(-.52, -.43, .42, -.43); line(.42, -.43, .7, -.7); line(.42, -.43, .7, -.16);
    line(.52, .43, -.42, .43); line(-.42, .43, -.7, .7); line(-.42, .43, -.7, .16);
  }
  c.restore();
}
const commandColors = {
  'red:south': '#141414',
  'red:fulda': '#ff9827',
  'red:hq': '#e21e26',
  'red:northag': '#790b28',
  'blue:northag': '#35e0e8',
  'blue:hq': '#1765d8',
  'blue:south': '#a7edaf',
  'blue:fulda': '#102b68',
};
export function seatStyle(seat, side, config) {
  const custom = config?.[seat];
  const preset = Object.hasOwn(commandColors,seat) ? commandColors[seat] : undefined;
  const color = /^#[0-9a-f]{6}$/i.test(custom?.color) ? custom.color : preset ?? colors[side] ?? '#cccccc';
  const [r,g,b] = color.slice(1).match(/../g).map(hex => (parseInt(hex,16)/255)**2.2);
  const ink = .2126*r+.7152*g+.0722*b > .19 ? '#09141c' : '#ffffff';
  return {color, ink, label:custom?.label ?? seat ?? `${side} · 未分席`};
}
function paint(c, g, selected) {
  const { x, y, items } = g,
    height = g.baseHeight ?? g.height,
    u = items[0],
    sym = u.symbol ?? {},
    hq = sym.arm === "headquarters";
  c.save();
  c.translate(x, y);
  if (g.scale && g.scale !== 1) c.scale(g.scale,g.scale);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.strokeStyle = "#132532";
  c.lineWidth = 1.45;
  const seat = !u.status ? u.formation?.seat : undefined;
  const {color:fill,ink} = seatStyle(seat,u.side,g.palette);
  if (g.countOnly) {
    const active = items.some(i=>i.id===selected);
    c.fillStyle = u.side==='blue' ? '#174f89' : '#912f35';
    c.strokeStyle = active ? '#ffda64' : '#fff8de'; c.lineWidth = active ? 3 : 1.5;
    c.beginPath(); c.roundRect(-16,-10,32,20,6); c.fill(); c.stroke();
    c.fillStyle='#fff'; c.font='bold 14px sans-serif'; c.fillText(String(items.length),0,1,27);
    c.restore(); return;
  }
  c.fillStyle = fill ?? colors[u.side];
  if (g.compact) {
    const half = u.posterCode ? 32 : 19;
    c.scale(g.width / (2*half), g.height / 19);
    c.fillRect(.5-half,-9,2*half-1,18);
    c.strokeRect(.5-half,-9,2*half-1,18);
    if (items.some(i=>i.id===selected)) {
      c.strokeStyle = '#ffcf48'; c.lineWidth = 2;
      c.strokeRect(-20,-10.5,40,21);
    }
    c.strokeStyle = ink;
    c.fillStyle = ink;
    c.font = 'bold 10px sans-serif';
    if (items.length>1) {
      c.font='bold 12px sans-serif'; c.fillText((hq?'HQ ':'×')+items.length,0,1,33); c.restore(); return;
    }
    const code = u.posterCode ?? u.id.replace(/^(NATO|WP)-/, '');
    const command = u.commandGroup;
    if (!u.posterCode && command && ['hq','proxy'].includes(command.role)) {
      c.fillStyle = '#ffdb73';
      c.fillRect(-18,-8,36,4);
      c.fillStyle = ink;
      c.fillText(command.code,0,2,34);
    }
    else if (hq) c.fillText(u.posterCode ?? (sym.label?.length <= 7 ? sym.label : code),0,0,2*half-4);
    else if (!sym.arm) c.fillText(code,0,0,2*half-4);
    else {
      c.translate(19-half,0);
      c.lineWidth = 1.2;
      c.strokeRect(-16,-5,14,10);
      c.save(); c.translate(-9,0); drawBranch(c,sym.arm,7,5,ink); c.restore();
      c.font = 'bold 11px sans-serif';
      if (u.posterCode) c.fillText(code,21,0,43);
      else c.fillText(code.match(/\d+/)?.[0] ?? code,8.5,0,16);
    }
    c.restore();
    return;
  }
  if (u.status) {
    const ring = (radius) => {
      c.beginPath();
      c.arc(0, 0, radius, 0, 2 * Math.PI);
    };
    if (u.id === selected) {
      ring(6.5);
      c.lineWidth = 3;
      c.stroke();
      c.strokeStyle = '#ffda78';
      c.lineWidth = 1.5;
      c.stroke();
    }
    ring(3.8);
    c.fill();
    c.strokeStyle = u.status === 'normal' ? '#132532' : '#ae310f';
    c.lineWidth = 1.3;
    c.stroke();
    c.beginPath();
    c.moveTo(-1.3, 2.1);
    c.lineTo(1.3, -2.1);
    if (u.status === 'destroyed') {
      c.moveTo(-1.3, -2.1);
      c.lineTo(1.3, 2.1);
    }
    c.lineWidth = 1.7;
    c.stroke();
    c.restore();
    return;
  }
  if (items.some((i) => i.id === selected)) {
    c.save();
    const multi = items.length > 1;
    const dx = 21,
      dy = multi ? 17 : 14;
    if (!multi) c.translate(0, height >= 66 ? -8 : height >= 52 ? -1 : 5);
    c.beginPath();
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        c.moveTo(i * (dx - 6), j * dy);
        c.lineTo(i * dx, j * dy);
        c.lineTo(i * dx, j * (dy - 6));
      }
    c.strokeStyle = "#28312b";
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = "#ffda78";
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }
  const line = (a, b, d, e) => {
    c.beginPath();
    c.moveTo(a, b);
    c.lineTo(d, e);
    c.stroke();
  };
  if (items.length > 1) {
    for (const d of [4, 0, -4]) {
      c.fillRect(-14 + d, -10 - d, 28, 20);
      c.strokeRect(-14 + d, -10 - d, 28, 20);
    }
    c.fillStyle = fill ? ink : '#142634';
    c.font = "bold 15px sans-serif";
    c.fillText(items.length, -4, 5);
  } else {
    const label = height >= 52,
      stats = height >= 66;
    c.translate(0, stats ? -8 : label ? -1 : 5);
    c.fillRect(-17, -10, 34, 20);
    c.strokeRect(-17, -10, 34, 20);
    if (hq) {
      line(-17, -10, -17, 17);
      c.fillStyle = fill ? ink : '#142634';
      c.font = "bold 10px sans-serif";
      c.fillText(u.commandGroup?.code ?? 'HQ', 0, 1, 30);
    } else if (!sym.arm) {
      c.fillStyle = fill ? ink : '#142634';
      c.font = 'bold 10px sans-serif';
      c.fillText(u.commandGroup?.code ?? u.id.replace(/^(NATO|WP)-(AIR-)?/,''),0,1,30);
    }
    if (!hq && sym.arm) drawBranch(c,sym.arm,17,10,ink);
    function caption(t, dy, width = 64) {
      c.font = "bold 11px sans-serif";
      c.lineWidth = 3;
      c.strokeStyle = "#fffae9";
      c.fillStyle = "#132532";
      c.strokeText(t, 0, dy, width);
      c.fillText(t, 0, dy, width);
    }
    caption(ranks[sym.echelon] ?? "", -16);
    if (label) {
      const text = u.posterCode ?? sym.label ?? u.id;
      if (g.caption) caption(g.caption, 19, g.width / g.scale - 6);
      else caption(text.length > 9 ? u.id.replace(/^(NATO|WP)-/,'') : text, 19);
    }
    if (stats && Number.isFinite(u.personnel)) caption(`${u.personnel} P`, 33);
  }
  c.restore();
}
export function hitCounter(groups, x, y) {
  let closest, distance = 10 ** 2;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i], dx = g.x - x, dy = g.y - y;
    if (!g.items[0].status) {
      if (Math.abs(dx) <= g.width / 2 && Math.abs(dy) <= g.height / 2) return g.items;
    } else if (dx * dx + dy * dy < distance) {
      distance = dx * dx + dy * dy;
      closest = g.items;
    }
  }
  return closest;
}
/** 保持兵牌原尺寸和完整名称，不按视野缩成数量标记。 */
export function layoutNamedCounters(points, w, h, point) {
  const groups=points.map(({x,y,item})=>({x,y,items:[item],caption:item.name}));
  layout(groups,w,h,point);
  const crowded=groups.some((g,i)=>groups.slice(0,i).some(p=>
    Math.abs(g.x-p.x)<(g.width+p.width)/2 && Math.abs(g.y-p.y)<(g.height+p.height)/2));
  if (!crowded) return groups;
  // 同址过密、附近已没有空位时，每张牌独占一格。留出最靠近接触点的一格。
  const count=groups.length+1;
  const cols=Math.max(1,Math.min(count,Math.round(Math.sqrt(count*w*.6/h))));
  const rows=Math.ceil(count/cols), dx=w/cols, dy=h/rows;
  const slots=Array.from({length:cols*rows},(_,i)=>({x:(i%cols+.5)*dx,y:(Math.floor(i/cols)+.5)*dy}));
  const take=(x,y)=>{
    const distance=p=>(p.x-x)**2+(p.y-y)**2;
    const best=slots.reduce((a,b)=>distance(a)<=distance(b)?a:b);
    return slots.splice(slots.indexOf(best),1)[0];
  };
  if(point) take(...point);
  const scale=Math.min(1,dx/72,dy/56);
  for(const g of groups) Object.assign(g,take(g.ax,g.ay),{scale,width:Math.min(g.width*scale,dx*.96),height:52*scale});
  return groups;
}
export function layoutCounters(points, zoom, w, h, battle, expanded = zoom >= 4) {
  const participants = new Set(battle?.units);
  const clustered = !expanded
    ? cluster(points, zoom, participants)
    : points.map(({ x, y, item }) => ({ x, y, items: [item] }));
  // Reserve troop positions first, then fit airfields in the remaining space.
  const troops = clustered.filter(g => !g.items[0].status);
  const pins = clustered.filter(g => g.items[0].status);
  if (zoom < 4) {
    spread(troops, w, h, battle?.point);
    layout(pins, w, h, battle?.point, [...troops, ...troops.map(g => ({x:g.ax,y:g.ay,width:5,height:5}))]);
  } else {
    // One increment per doubling, independent of the browser's display scale.
    const scale = 1 + .24 * Math.log2(zoom / 4);
    layout([...troops, ...pins], w, h, battle?.point, [], scale);
  }
  return [...pins, ...troops];
}

// Always translate from the original layout. Never accumulate deltas or relayout at viewport edges.
export function panCounters(layout, dx, dy, w, h) {
  const visible = [];
  for (const g of layout) {
    const x = g.x + dx, y = g.y + dy;
    if (x < -g.width/2 || x > w+g.width/2 || y < -g.height/2 || y > h+g.height/2) continue;
    visible.push({...g,x,y,ax:g.ax+dx,ay:g.ay+dy});
  }
  return visible;
}

export function counters(c, points, zoom, w, h, selected, battle, expanded = zoom >= 4) {
  return drawCounters(c,layoutCounters(points,zoom,w,h,battle,expanded),selected,battle);
}

export function drawCounters(c,groups,selected,battle) {
  const participants = new Set(battle?.units);
  const troops = groups.filter(g => !g.items[0].status);
  if (battle) {
    c.save();
    c.setLineDash([8, 5]);
    c.lineCap = "round";
    for (const g of groups) {
      const unit = g.items[0];
      if (!participants.has(unit)) continue;
      c.beginPath();
      c.moveTo(...battle.point);
      c.lineTo(g.x, g.y);
      c.strokeStyle = "#fff7dece";
      c.lineWidth = 4;
      c.stroke();
      c.strokeStyle = unit.side === "red" ? "#a1311d" : "#154e87";
      c.lineWidth = 2.3;
      c.stroke();
    }
    c.restore();
  }
  c.strokeStyle = "#162c3abc";
  c.fillStyle = "#152c39";
  c.lineWidth = 1;
  for (const g of groups)
    if ((!g.items[0].status || g.items[0].id === selected) && Math.hypot(g.x - g.ax, g.y - g.ay) > 6) {
      c.beginPath();
      c.moveTo(g.ax, g.ay);
      c.lineTo(g.x, g.y);
      c.stroke();
      if (g.items[0].status) c.fillRect(g.ax - 2, g.ay - 2, 4, 4);
    }
  for (const group of groups) paint(c, group, selected);
  for (const g of troops) {
    if (!g.compact && Math.hypot(g.x-g.ax,g.y-g.ay) <= 6) continue;
    const active = g.items[0].id === selected;
    if (active) {
      c.beginPath(); c.moveTo(g.ax,g.ay); c.lineTo(g.x,g.y);
      c.lineWidth = 4; c.strokeStyle = '#192835'; c.stroke();
      c.lineWidth = 2; c.strokeStyle = '#ffda64'; c.stroke();
      paint(c,g,selected);
    }
    c.beginPath(); c.arc(g.ax,g.ay,active ? 5 : 2.7,0,2*Math.PI);
    c.fillStyle = active ? '#ffda64' : colors[g.items[0].side]; c.fill();
    c.lineWidth = 1.3; c.strokeStyle = '#132532'; c.stroke();
  }
  return groups;
}
