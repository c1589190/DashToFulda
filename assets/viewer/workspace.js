import { formationWindow } from "./formation-window.js";
import { directory, dossier } from "./dossier.js";
import { airBalance, strikeBalance, battles } from "./battles.js";
import { shortName } from "./cartography.js";
const get = (id) => document.getElementById(id);
const side = { red: "红方", blue: "蓝方", contested: "争夺中", draw: "平局" };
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
    win.dispatchEvent(new CustomEvent('workspace-toggle', { detail: open }));
    win.style.zIndex = ++topLayer;
    get(id + "-toggle")?.setAttribute("aria-pressed", open);
  };
  close.onclick = () => toggle(false);
  const button = get(id + "-toggle");
  if (button) button.onclick = () => toggle(win.hidden);
  return { box, win, toggle };
}
function journal(box, n, locate) {
  const t = n.trace;
  if (!t) {
    add(box, "p", n.kind === 'recon' ? '侦察发布 · 查看命令审阅与情报态势。' : n.hour ? "本轮缺少完整的阶段记录。" : "开局状态，尚未进行试算。");
    return;
  }
  const names = new Map([...n.state.units, ...n.state.airbases].map((u) => [u.id, shortName(u)]));
  const name = (id) => names.get(id) ?? id;
  const time = (r) => `H+${r.startHour} 至 H+${r.endHour}`;
  const section = (title, explanation) => {
    add(box, "h3", title).dataset.phase = title.split("　")[0];
    add(box, "small", explanation);
  };
  const line = (text) => add(box, "p", text);
  section(
    `H+${t.from} → H+${t.to} · ${t.seats===undefined?'确认明细受限':t.seats+' 席冻结'}`,
    `${t.trial} · ${t.signed ? "签署摘要匹配" : n.kind==='candidate'?'未核验签署':'签署摘要异常'}`,
  );
  section("3A　制空与航空份额", "合成输入提供制空与总量。有效架次按期初机场系数折算，向下取整。");
  line(`富尔达 ${side[t.superiority.fulda]}　北德 ${side[t.superiority.northag]}` +
    (t.superiority.south ? `　南德 ${side[t.superiority.south]}` : ''));
  airBalance(box, t);
  for (const b of t.budgets) line(`${side[b.side]}可用 ${b.available} − 已分配 ${b.allocated} = 余 ${b.balance}`);
  for (const s of t.shares) {
    const p = line(
      `${name(s.baseId)} · ${mission[s.mission]}　${s.sorties} × ${s.coefficient} → ${s.effectiveSorties}`,
    );
    add(p, "small", `${s.shareId} · ${s.consumedPhase ? "核销于 " + s.consumedPhase : "未交后续阶段核销"}`);
  }
  section("3B　机动与交战", n.kind==='candidate'?'候选轮末 · 尚未计入正式战果。':'起止时间、终点与战损取自已发布结果。');
  for (const m of t.moves) {
    const diff = n.changesFromPrevious.unitMoves.find((x) => x.unitId === m.unitId);
    line(`${time(m)}　${name(m.unitId)} 位移 ${diff?.distanceKm ?? 0} km`);
  }
  battles(box, t, name, time, locate);
  const summary = add(box, "details", "");
  add(summary, 'summary', n.changesFromPrevious.lossEvidence==='legacy-unverified' ? '旧档损失估计 · 缺少事件，无法核实' : n.changesFromPrevious.lossEvidence==='correction' ? '更正节点 · 未计为战损' : '全轮损失合计');
  for (const l of n.changesFromPrevious.losses)
    add(
      summary,
      "p",
      `${l.name??name(l.unitId)}　人员 −${l.personnelDelta}${n.kind==='candidate'?'（候选本轮）':`（累计 ${l.totalPersonnelLosses}）`}　${Object.entries(l.equipmentDelta)
        .map(([k, v]) => `${k} −${v}`)
        .join(" ")}`,
    );
  section("3C　独立空袭与设施", "引擎检查重复核销。设施损伤来自合成输入，新伤下一轮影响架次。");
  strikeBalance(box, t);
  for (const s of t.strikes) {
    const p = line(`${time(s)}　${side[s.side]} → ${name(s.targetAirbaseId)} · ${s.effectiveSorties} 架次`);
    add(p, "small", s.shareIds.join("、"));
  }
  for (const f of n.changesFromPrevious.facilityChanges)
    line(`${name(f.airbaseId)}　剩余修复 ${f.repairHoursBefore} → ${f.repairHoursAfter} h`);
  const v = n.state.victory;
  section("回合终局检查", v?.cities ? `控制目标：${v.cities.join('、')}` : '按本局锁定的胜利条件判定。');
  line(v ? `H+${Number(v.hour.toFixed(2))} · ${v.winner === 'draw' ? '平局' : side[v.winner] + '胜利'} · ${v.unitIds.map(name).join("、")}` : "战役继续。");
}
export function workspace(select, nodes, locate, visit) {
  const log = create("journal", "推演日志"),
    command = create("command", "决策席位 · 所选记录"),
    review = create("review", "命令审阅"),
    detail = create("detail", "单位档案");
  const formation = formationWindow(create("formation", "单位总表"), nodes);
  let current, focusId;
  function showCommand() {
    directory(command.box, current, (unit, move) => {
      command.toggle(false);
      select(unit, move);
    });
  }
  function inspect(u, open = true) {
    if (!u) {
      detail.toggle(false);
      focusId = null;
      return;
    }
    focusId = u.id;
    dossier(detail.box, current, u, select, nodes, visit);
    if (u.formation) {
      const b = document.createElement("button");
      b.textContent = "查看编制图";
      b.className = "open-formation";
      b.onclick = () => formation.open(u.formation.nodeId);
      detail.box.querySelector("h3").before(b);
    }
    if (open) detail.toggle(true);
  }
  detail.win.querySelector(".heading button").onclick = () => select(null);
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
    reviewPanel: review,
    update(n) {
      if (!focusId) detail.toggle(false);
      current = n;
      for (const w of [log, command, review, detail]) w.win.querySelector("b").textContent = n.label;
      log.box.replaceChildren();
      journal(log.box, n, locate);
      log.box.scrollTop = 0;
      const phases = get("phases");
      phases.replaceChildren();
      if (n.trace)
        for (const text of ["3A 制空", "3B 地面", "3C 空袭"]) {
          const b = add(phases, "button", text);
          b.onclick = () => {
            log.toggle(true);
            const target = log.box.querySelector(`[data-phase="${text.slice(0, 2)}"]`);
            log.box.scrollTop += target.getBoundingClientRect().top - log.box.getBoundingClientRect().top - 6;
          };
        }
      showCommand();
      if (focusId)
        inspect(
          [...n.state.units, ...n.state.airbases].find((u) => u.id === focusId),
          false,
        );
    },
  };
}
