import { level, locate } from "./intel-map.js";

export const seatName = (s) => ({ hq: "总部", fulda: "富尔达", northag: "北德", south: "南德" })[s.split(":")[1]];
export const sideName = (s) => (s === "red" ? "红方" : "蓝方");
const confidence = { low: "低", medium: "中", high: "高" };
export const status = {
  active: "当前",
  stale: "最后已知",
  merged: "已合并",
  split: "已拆分",
  destroyed: "已消灭",
  historical: "归档",
  "false-report": "误报",
};
export const time = (h) => `H+${Number(h.toFixed(2))}`;
export const source = {
  recon: "主动侦察",
  initial: "期初报告",
  correction: "更正",
  reverse: "反向观察",
  natural: "常态观察",
  engagement: "交战",
  strike: "空袭",
};
export function make(tag, text, cls) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

export function showDetail(box, u, data, editor) {
  box.replaceChildren();
  if (!u) return;
  const title = make("div", `${u.id}　${u.designation || "未确认番号"}`, "i-title");
  if (data.view === "gm") {
    const edit = make("button", "修订");
    edit.onclick = () => editor.edit(u);
    title.append(edit);
  }
  const p = locate(u),
    a = u.possibleActivityArea;
  const area =
    a?.kind === "circle"
      ? `半径 ${Number(a.radiusKm.toFixed(1))} km`
      : ({ polygon: "多边形", route: "路线", point: "点位" }[a?.kind] ??
        (u.estimatedPosition?.errorRadiusKm ? `误差 ${u.estimatedPosition.errorRadiusKm} km` : "范围未知"));
  box.append(
    title,
    make("p", u.description),
    make(
      "div",
      `L${level(u)} · ${status[u.status]} · 可信度${confidence[u.confidence]} · ${time(u.lastObservedHour)}`,
      "i-facts",
    ),
    make("div", [u.suspectedArm, u.size, u.movement].filter(Boolean).join(" · ") || "兵种、规模及动向未明"),
    make("div", p ? `${p.lon.toFixed(3)}°E ${p.lat.toFixed(3)}°N · ${area}` : "尚无定位"),
    make("div", `${sideName(u.side)}获报 · ${u.seats.map(seatName).join(" / ")}`),
  );
  if (data.view === "gm") {
    const targets = data.links
      .filter((l) => l.side === u.side && l.intelUnitId === u.id)
      .flatMap((l) => l.targetUnitIds.map((id) => data.units.find((t) => t.id === id)?.name ?? id));
    box.append(make("div", `裁判关联 · ${[...new Set(targets)].join(" / ") || "无"}`, "i-private"));
  }
  if (u.history.length) {
    const history = make("details", "");
    history.append(make("summary", `观察与修订 · ${u.history.length}`));
    for (const h of [...u.history].reverse()) {
      const report = data.reports.find((r) => r.side === u.side && r.id === h.reportId);
      const label = source[report?.source] ?? source[h.change] ?? (h.change === "report" ? "报告" : h.change);
      history.append(make("p", `${time(h.atHour)}　${label}　${h.description ?? ""}`));
    }
    box.append(history);
  }
}
