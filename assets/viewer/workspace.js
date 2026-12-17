import { shortName } from "./cartography.js";
const get = (id) => document.getElementById(id);
const side = { red: "红方", blue: "蓝方", contested: "争夺中", draw: "平局" };
const area = { fulda: "富尔达", northag: "北德", hq: "总部" };
const seatLabel = (id) =>
  id
    ? id
        .split(":")
        .map((k) => side[k] || area[k])
        .join(" · ")
    : "未配属";
const mission = { cap: "制空", "close-support": "近援", "independent-strike": "空袭" };
const add = (box, tag, text) => {
  const e = document.createElement(tag);
  e.textContent = text;
  box.append(e);
  return e;
};
let topLayer = 10;
export function movable(win) {
  const bar = win.querySelector(".heading");
  win.addEventListener("pointerdown", () => (win.style.zIndex = ++topLayer));
  let anchor;
  function place(x, y) {
    const w = win.offsetWidth,
      h = win.offsetHeight;
    win.style.left = Math.max(0, Math.min(x, win.parentElement.clientWidth - w)) + "px";
    win.style.top = Math.max(0, Math.min(y, win.parentElement.clientHeight - h)) + "px";
    win.style.right = "auto";
  }
  bar.onpointerdown = (e) => {
    if (e.target.closest("button")) return;
    bar.setPointerCapture(e.pointerId);
    anchor = [e.clientX - win.offsetLeft, e.clientY - win.offsetTop];
  };
  bar.onpointermove = (e) => {
    if (anchor) place(e.clientX - anchor[0], e.clientY - anchor[1]);
  };
  bar.onlostpointercapture = () => (anchor = null);
  window.addEventListener("resize", () => {
    if (!win.hidden && win.style.left) place(win.offsetLeft, win.offsetTop);
  });
}
function create(id, title) {
  const win = add(document.querySelector("main"), "section", "");
  win.className = "floating";
  win.hidden = true;
  win.id = id;
  const head = add(win, "div", "");
  head.className = "heading";
  add(head, "h2", title);
  add(head, "b", "");
  const close = add(head, "button", "×");
  close.ariaLabel = "关闭" + title;
  const box = add(win, "div", "");
  box.className = "contents";
  movable(win);
  const toggle = (open) => {
    win.hidden = !open;
    win.style.zIndex = ++topLayer;
    get(id + "-toggle")?.setAttribute("aria-pressed", open);
  };
  close.onclick = () => toggle(false);
  const button = get(id + "-toggle");
  if (button) button.onclick = () => toggle(win.hidden);
  return { box, win, toggle };
}
function journal(box, n) {
  const t = n.trace;
  if (!t) {
    add(box, "p", n.hour ? "本轮缺少完整的阶段记录。" : "开局状态，尚未进行试算。");
    return;
  }
  const names = new Map([...n.state.units, ...n.state.airbases].map((u) => [u.id, shortName(u)]));
  const name = (id) => names.get(id) ?? id;
  const time = (r) => `H+${r.startHour} 至 H+${r.endHour}`;
  const section = (title, explanation) => {
    add(box, "h3", title);
    add(box, "small", explanation);
  };
  const line = (text) => add(box, "p", text);
  section(
    `H+${t.from} → H+${t.to} · ${t.seats} 席冻结`,
    `${t.trial} · ${t.signed ? "签署摘要匹配" : "签署摘要异常"}`,
  );
  section("3A　制空与航空份额", "合成输入提供制空与总量。有效架次按期初机场系数折算，向下取整。");
  line(`富尔达 ${side[t.superiority.fulda]}　北德 ${side[t.superiority.northag]}`);
  for (const b of t.budgets) line(`${side[b.side]}可用 ${b.available} − 已分配 ${b.allocated} = 余 ${b.balance}`);
  for (const s of t.shares) {
    const p = line(
      `${name(s.baseId)} · ${mission[s.mission]}　${s.sorties} × ${s.coefficient} → ${s.effectiveSorties}`,
    );
    add(p, "small", `${s.shareId} · ${s.consumedPhase ? "核销于 " + s.consumedPhase : "未交后续阶段核销"}`);
  }
  section("3B　机动与交战", "起止时间、终点、战损来自合成裁定。程序核对时间窗和支援份额，扣减库存。");
  for (const m of t.moves) {
    const diff = n.changesFromPrevious.unitMoves.find((x) => x.unitId === m.unitId);
    line(`${time(m)}　${name(m.unitId)} 位移 ${diff?.distanceKm ?? 0} km`);
  }
  for (const e of t.engagements) {
    const p = line(`${time(e)}　${area[e.theater]} · ${name(e.attackerUnit)} → ${name(e.defenderUnit)}`);
    add(p, "small", `支援份额 ${e.shareIds.join("、") || "无"}`);
  }
  for (const l of n.changesFromPrevious.losses)
    line(
      `${name(l.unitId)}　人员 −${l.personnelDelta}　${Object.entries(l.equipmentDelta)
        .map(([k, v]) => `${k} −${v}`)
        .join(" ")}`,
    );
  section("3C　独立空袭与设施", "引擎检查重复核销。设施损伤来自合成输入，新伤下一轮影响架次。");
  for (const s of t.strikes) {
    const p = line(`${time(s)}　${side[s.side]} → ${name(s.targetAirbaseId)} · ${s.effectiveSorties} 架次`);
    add(p, "small", s.shareIds.join("、"));
  }
  for (const f of n.changesFromPrevious.facilityChanges)
    line(`${name(f.airbaseId)}　剩余修复 ${f.repairHoursBefore} → ${f.repairHoursAfter} h`);
  const v = n.state.victory;
  section("回合终局检查", "地面单位由现代德国境内移至境外，以存活单位首次到达时刻判定。");
  line(v ? `H+${v.hour} · ${side[v.winner]} · ${v.unitIds.map(name).join("、")}` : "未触发越境胜利，战役继续。");
}
export function workspace(select) {
  movable(document.querySelector("aside"));
  const log = create("journal", "推演日志"),
    command = create("command", "指挥部 · 当前配属"),
    detail = create("detail", "编制档案");
  let seat = "blue:hq",
    current,
    focusId;
  function showCommand() {
    const box = command.box;
    box.replaceChildren();
    const grid = add(box, "div", "");
    grid.className = "seats";
    for (const team of ["blue", "red"])
      for (const sector of ["hq", "fulda", "northag"]) {
        const key = team + ":" + sector;
        const b = add(grid, "button", `${side[team]} ${area[sector]}`);
        b.className = team;
        b.setAttribute("aria-pressed", key === seat);
        b.title = seatLabel(key);
        b.onclick = () => {
          seat = key;
          showCommand();
        };
      }
    add(box, "h3", seatLabel(seat));
    const hq = current.state.units.find((u) => u.formation.seat === seat && u.symbol?.arm === "headquarters");
    if (hq) {
      const b = add(box, "button", `定位 ${hq.name} · ${hq.location.lon}°E ${hq.location.lat}°N`);
      b.onclick = () => select(hq, true);
    }
    const members = current.state.units.filter((u) => u.formation.seat === seat && u !== hq);
    if (!members.length) add(box, "small", "该席目前没有直接配属部队。");
    for (const u of members) {
      const b = add(box, "button", `${shortName(u)}　${u.personnel} 人`);
      b.className = "row " + u.side;
      b.onclick = () => select(u, true);
    }
    const assigned = current.state.units.filter((u) => u.side === seat.split(":")[0]);
    if (seat.endsWith(":hq")) {
      add(box, "small", "全方编制索引 · 点击下属单位查看实际配属");
      for (const u of assigned) {
        const b = add(box, "button", `${shortName(u)}　${seatLabel(u.formation.seat)}`);
        b.className = "row " + u.side;
        b.onclick = () => select(u, true);
      }
    }
    add(box, "small", "配属与驻地按所选节点显示 · 演示驻地为合成数据");
  }
  function inspect(u, open = true) {
    if (!u) {
      detail.toggle(false);
      focusId = null;
      return;
    }
    focusId = u.id;
    const box = detail.box;
    box.replaceChildren();
    add(box, "h3", u.name);
    if (u.formation) {
      const f = u.formation;
      if (u.symbol?.arm === "headquarters") {
        add(box, "small", "合成驻地 · 指挥部直属人员");
        const b = add(box, "button", "查看当前配属");
        b.onclick = () => {
          seat = f.seat;
          showCommand();
          command.toggle(true);
        };
      }
      add(box, "p", `配属　${seatLabel(f.seat)}`);
      add(box, "small", `上级　${f.parent ?? "无"}`);
      const table = add(box, "table", "");
      function row(...cells) {
        const tr = add(table, "tr", "");
        for (const text of cells) add(tr, "td", text ?? "未知");
      }
      row("类别", "现有", "标准", "累计损失");
      row("人员", u.personnel, f.template?.personnel, u.losses.personnel);
      for (const k of new Set([...Object.keys(u.equipment), ...Object.keys(f.template?.equipment ?? {})]))
        row(
          { tank: "坦克", ifv: "步战车" }[k] ?? k,
          u.equipment[k],
          f.template?.equipment[k],
          u.losses.equipment[k] ?? 0,
        );
      add(box, "small", `下一级　${f.children.join("、") || "暂无编制节点"}`);
    } else add(box, "p", `机场状态 ${u.status}　剩余修复 ${u.repairHoursRemaining} h`);
    add(box, "small", `${u.location.lon}°E · ${u.location.lat}°N`);
    if (open) detail.toggle(true);
  }
  return {
    raisePanel() {
      document.querySelector("aside").style.zIndex = ++topLayer;
    },
    inspect,
    stack(items) {
      focusId = null;
      detail.box.replaceChildren();
      add(detail.box, "h3", `重叠兵牌 · ${items.length}`);
      for (const u of items) {
        const b = add(detail.box, "button", u.name);
        b.className = "row " + u.side;
        b.onclick = () => select(u, true);
      }
      detail.toggle(true);
    },
    update(n) {
      if (!focusId) detail.toggle(false);
      current = n;
      for (const w of [log, command, detail]) w.win.querySelector("b").textContent = n.label;
      log.box.replaceChildren();
      journal(log.box, n);
      log.box.scrollTop = 0;
      showCommand();
      if (focusId)
        inspect(
          [...n.state.units, ...n.state.airbases].find((u) => u.id === focusId),
          false,
        );
    },
  };
}
