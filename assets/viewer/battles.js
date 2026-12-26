import { battleTable } from './battle-table.js';
function add(parent, tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
const sides = ["blue", "red"];
const equipment = { tank: "坦克", ifv: "步战车" };
function compare(box, title, measure) {
  const [blue, red] = sides.map(measure);
  const row = add(box, "div");
  row.className = "comparison";
  add(row, "span", `蓝 ${blue ?? "未知"}`);
  add(row, "span", title);
  add(row, "span", `红 ${red ?? "未知"}`);
  const track = add(row, "div");
  if (blue == null || red == null || blue + red === 0) return;
  track.className = "measured";
  add(track, "div").style.width = `${(100 * blue) / (blue + red)}%`;
}
function sorties(entries, side) {
  return entries.filter((x) => x.side === side).reduce((a, x) => a + x.effectiveSorties, 0);
}
export function airBalance(box, t) {
  add(box, "small", "左蓝右红 · 条长为本项占比，数字为有效架次");
  for (const [mission, title] of [
    ["cap", "制空"],
    ["close-support", "近援"],
    ["independent-strike", "独立空袭"],
  ])
    compare(box, title, (side) =>
      sorties(
        t.shares.filter((s) => s.mission === mission),
        side,
      ),
    );
  compare(box, "剩余架次", (side) => t.budgets.find((b) => b.side === side)?.balance);
}
export function strikeBalance(box, t) {
  compare(box, "执行空袭架次", (side) => sorties(t.strikes, side));
  compare(box, "空袭任务数", (side) => t.strikes.filter((s) => s.side === side).length);
}
export function battleUnits(node, battle) {
  const ids = new Set([
    battle.attackerUnit,
    battle.defenderUnit,
    ...(battle.review?.participants ?? []),
    ...(battle.combatants ?? []).map((u) => u.unitId),
  ]);
  return node.state.units.filter((u) => ids.has(u.id));
}

export function battleEmblem(c, x, y, contact = false) {
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.arc(0, 0, 17, 0, Math.PI * 2);
  c.fillStyle = contact ? '#384d51' : '#26312f';
  c.shadowColor='#13201db0'; c.shadowBlur=5; c.shadowOffsetY=2;
  c.fill();
  c.shadowColor='transparent';
  c.strokeStyle = "#30291f";
  c.lineWidth = 3;
  c.stroke();
  c.strokeStyle = "#efcf8d";
  c.lineWidth = 1.6;
  c.stroke();
  if (contact) {
    c.beginPath();c.ellipse(0,0,12,7,0,0,2*Math.PI);c.stroke();
    c.beginPath();c.arc(0,0,4,0,2*Math.PI);c.fillStyle='#efcf8d';c.fill();
    c.restore();return;
  }
  const blade = new Path2D("M0 -14 L2 -9 L1.4 6 L-1.4 6 L-2 -9 Z");
  for (const sign of [-1, 1]) {
    c.save();
    c.rotate((sign * Math.PI) / 4);
    c.fillStyle = "#f9f4df";
    c.strokeStyle = "#26312f";
    c.lineWidth = 1.2;
    c.stroke(blade);
    c.fill(blade);
    c.fillStyle = "#ebbd68";
    c.fillRect(-5, 5, 10, 2);
    c.fillRect(-1, 7, 2, 5);
    c.fillRect(-2, 11, 4, 2);
    c.restore();
  }
  c.restore();
}

export function battles(box, t, name, time, locate) {
  if (t.engagements.length !== 1) add(box, 'small', `${t.engagements.length} 段交战记录`);
  for (const e of t.engagements) {
    const card = add(box, "article");
    card.className = "battle";
    card.dataset.id = e.id;
    const title = add(card, "div");
    if (e.site) {
      const local=e.review?.front && box.closest('#battle-map');
      const b = add(title, "button", local?'群界全貌':'地图定位');
      b.onclick = () => locate(e);
      if(local) {
        const zoom=add(title,'button','战斗面特写');
        zoom.className='front-zoom';
        zoom.onclick=()=>locate(e,true);
      }
      b.title = `${e.site.lon}°E ${e.site.lat}°N`;
    }
    const region = { fulda: "富尔达", northag: "北德", south: "南德" }[e.theater];
    add(title, "b", e.site?.name ?? `${region ?? "战区"} · 地点未留档`);
    add(card, 'small', time(e));
    if (e.review?.front && e.review.forces?.length) {
      const roster=party=>e.review.forces.filter(f=>f.party===party).map(f=>name(f.id)).join('、');
      add(card,'p',e.review.front.meeting ? `遭遇 ${roster('a')} ↔ ${roster('b')}` : `攻 ${roster('a')} → 守 ${roster('b')}`);
    } else add(card, "p", `攻 ${name(e.attackerUnit)} → 守 ${name(e.defenderUnit)}`);
    if (e.combatants) {
      const force = (side) => e.combatants.find((u) => u.side === side);
      compare(card, "人员", (side) => force(side).before.personnel);
      for (const key of new Set(e.combatants.flatMap((u) => Object.keys(u.before.equipment))))
        compare(card, equipment[key] ?? key, (side) => force(side).before.equipment[key]);
    } else if (e.review) {
      battleTable(card, e.review, name);
      continue;
    } else add(card, "small", "旧记录未保存逐场兵力及战损");
    const support = t.shares.filter((s) => e.shareIds.includes(s.shareId));
    compare(card, "近援有效架次", (side) => sorties(support, side));
    add(card, "small", `支援份额 ${e.shareIds.join("、") || "无"}`);
    for (const u of e.combatants ?? []) {
      const losses = Object.entries(u.loss.equipment)
        .map(([k, v]) => `${equipment[k] ?? k} −${v}`)
        .join(" ");
      add(
        card,
        "p",
        `${u.side === "blue" ? "蓝" : "红"}　人员 ${u.before.personnel} → ${u.before.personnel - u.loss.personnel}（−${u.loss.personnel}） ${losses}`,
      );
    }
  }
}
