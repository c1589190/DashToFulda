import { createOrbatView } from "/orbat/orbat-view.js";
import { renderNodeDetails } from "/orbat/details.js";

export function formationWindow({ win, box, toggle }, nodes) {
  const launch = document.getElementById("formation-toggle");
  const heading = win.querySelector(".heading");
  const maximize = document.createElement("button");
  maximize.textContent = "□";
  maximize.title = "最大化或还原";
  maximize.onclick = () => win.classList.toggle("maximized");
  heading.lastElementChild.before(maximize);
  box.innerHTML = `<div class="orbat-tools">
 <button data-mode="table">返回单位总表</button><button data-mode="sample">第3装甲师 · 合成样例</button>
 <select aria-label="展开层级"><option value="brigade">展开至旅</option><option value="battalion">展开至营</option><option value="company">展开至连</option><option value="platoon">展开至排</option><option value="all">全部展开</option><option value="none">折叠全部</option></select>
 <button data-action="fit">适应窗口</button><button data-action="export">导出 SVG</button></div>
 <div class="orbat-info"><input type="search" placeholder="查找名称、代号或 ID" aria-label="检索编制节点"><span role="status"></span><div class="results" hidden></div></div>
 <div class="unit-table"><table><thead><tr><th>阵营</th><th>地图单位</th><th>代号</th><th>现有人数</th><th>操作</th></tr></thead><tbody></tbody></table></div>
 <div class="orbat-body"><div class="chart"></div><div class="inspector"><button data-action="locate">地图定位</button><div class="attributes"></div></div></div>`;
  const get = (selector) => box.querySelector(selector);
  const search = get("input"),
    results = get(".results"),
    status = get("[role=status]"),
    level = get("select"),
    locate = get("[data-action=locate]");
  let hour,
    root,
    mode = "table",
    view,
    data,
    key,
    request = 0;
  function details(id) {
    const node = data.nodes[id];
    renderNodeDetails(get(".attributes"), data, id);
    get(".inspector").scrollTop = 0;
    locate.disabled = !node.deployment;
    locate.textContent = !node.deployment
      ? "未部署"
      : mode === "sample"
        ? "定位样例驻地"
        : node.deployment.inherited
          ? "定位上级部署"
          : "地图定位";
  }
  function locateNode(id) {
    const node = data.nodes[id];
    if (!node?.deployment) return;
    toggle(false);
    window.dispatchEvent(
      new CustomEvent("campaign:locate", {
        detail: {
          hour,
          nodeId: id,
          deploymentId: node.deployment.id,
          ...(mode === "sample" ? { sample: { location: node.deployment.location, name: node.name } } : {}),
        },
      }),
    );
  }
  function filter() {
    if (mode === "table") {
      const q = search.value.trim().toLowerCase();
      const rows = get("tbody");
      rows.replaceChildren();
      const units = nodes.find((n) => n.hour === hour)?.state.units ?? [];
      for (const u of units) {
        if (![u.name, u.id, u.symbol?.label].join(" ").toLowerCase().includes(q)) continue;
        const row = rows.insertRow();
        row.dataset.id = u.id;
        for (const value of [u.side === "blue" ? "蓝方" : "红方", u.name, u.symbol?.label ?? "—", u.personnel])
          row.insertCell().textContent = value;
        const b = document.createElement("button");
        b.textContent = "查看编制";
        b.onclick = () => open(u.formation.nodeId);
        row.insertCell().append(b);
      }
      status.textContent = `地图单位 · ${rows.rows.length} / ${units.length}`;
      return;
    }
    results.replaceChildren();
    const q = search.value.trim();
    results.hidden = !q || !view;
    if (results.hidden) return;
    for (const item of view.search(q, 32)) {
      const b = document.createElement("button");
      b.textContent = `${item.name} · ${item.callsign ?? item.id}`;
      b.onclick = () => {
        view.focus(item.id);
        results.hidden = true;
        search.value = "";
      };
      results.append(b);
    }
    if (!results.childElementCount) results.textContent = "未找到匹配节点";
  }
  search.oninput = filter;
  search.onkeydown = (e) => {
    if (e.key === "Enter") results.querySelector("button")?.click();
    if (e.key === "Escape") results.hidden = true;
  };
  level.onchange = () => {
    if (!view) return;
    if (level.value === "all") view.expandAll();
    else if (level.value === "none") view.collapseAll();
    else view.expandToLevel(level.value);
  };
  get("[data-action=fit]").onclick = () => view?.fit();
  get("[data-action=export]").onclick = () => {
    if (!view) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([view.exportSvg()], { type: "image/svg+xml" }));
    link.download = `orbat-${key}.svg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  locate.onclick = () => view?.locateSelected();
  async function load() {
    const table = mode === "table";
    const next = mode === "sample" ? "sample" : `H${hour}-${root}`;
    const title = heading.querySelector("h2");
    title.textContent = table ? "单位总表" : mode === "sample" ? "第3装甲师 · 合成样例" : "单位编制";
    get(".unit-table").hidden = !table;
    get(".orbat-body").hidden = table;
    for (const b of get(".orbat-tools").children)
      b.hidden = table ? b.dataset.mode !== "sample" : b.dataset.mode === "sample";
    heading.querySelector("b").textContent = mode === "sample" ? "独立样例" : `H+${hour}`;
    const token = ++request;
    view?.destroy();
    view = null;
    key = null;
    search.value = "";
    results.hidden = true;
    locate.disabled = true;
    get(".attributes").replaceChildren();
    delete get(".attributes").dataset.nodeId;
    if (table) {
      filter();
      return;
    }
    status.textContent = "正在读取编制…";
    try {
      const res = await fetch(
        "/api/orbat?" + (mode === "sample" ? "source=sample" : `hour=${hour}&root=${encodeURIComponent(root)}`),
      );
      if (!res.ok) throw Error();
      const json = await res.json();
      if (token !== request) return;
      data = json;
      key = next;
      view = createOrbatView(get(".chart"), { data, onSelect: details, onLocate: locateNode });
      level.value = mode === "sample" ? "brigade" : "all";
      level.onchange();
      view.select(data.rootId);
      if (mode === "campaign") title.textContent = data.nodes[data.rootId].name + " · 编制";
      status.textContent = `${Object.keys(data.nodes).length} 节点 · ${mode === "sample" ? "独立合成样例，不计入战局" : "已发布编制"} · 滚轮缩放，拖动平移`;
    } catch {
      if (token === request) {
        status.textContent = "该时点未找到编制，请返回单位总表";
        key = null;
      }
    }
  }
  for (const b of box.querySelectorAll("[data-mode]"))
    b.onclick = () => {
      mode = b.dataset.mode;
      load();
    };
  function open(id) {
    mode = "campaign";
    toggle(true);
    root = id;
    load();
  }
  launch.onclick = () => {
    if (!win.hidden && mode === "table") {
      toggle(false);
      return;
    }
    mode = "table";
    toggle(true);
    load();
  };
  window.addEventListener("campaign:selection", ({ detail }) => {
    const changed = hour !== detail.hour;
    hour = detail.hour;
    if (changed && !win.hidden && mode !== "sample") load();
  });
  return { open };
}
