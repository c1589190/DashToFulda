import { createOrbatView } from "/orbat/orbat-view.js";
import { renderNodeDetails } from "/orbat/details.js";

export function formationWindow({ win, box, toggle }) {
  const launch = document.getElementById("formation-toggle");
  const heading = win.querySelector(".heading");
  const maximize = document.createElement("button");
  maximize.textContent = "□";
  maximize.title = "最大化或还原";
  maximize.onclick = () => win.classList.toggle("maximized");
  heading.lastElementChild.before(maximize);
  box.innerHTML = `<div class="orbat-tools">
 <button data-mode="campaign">战役编制</button><button data-mode="sample">第3装甲师 · 合成样例</button>
 <select aria-label="展开层级"><option value="brigade">展开至旅</option><option value="battalion">展开至营</option><option value="company">展开至连</option><option value="platoon">展开至排</option><option value="all">全部展开</option><option value="none">折叠全部</option></select>
 <button data-action="fit">适应窗口</button><button data-action="export">导出 SVG</button></div>
 <div class="orbat-info"><input type="search" placeholder="查找名称、代号或 ID" aria-label="检索编制节点"><span role="status"></span><div class="results" hidden></div></div>
 <div class="orbat-body"><div class="chart"></div><div class="inspector"><button data-action="locate">地图定位</button><div class="attributes"></div></div></div>`;
  const get = (selector) => box.querySelector(selector);
  const search = get("input"),
    results = get(".results"),
    status = get("[role=status]"),
    level = get("select"),
    locate = get("[data-action=locate]");
  let hour,
    selected,
    mode = "campaign",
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
  async function load(target) {
    const next = mode === "sample" ? "sample" : `H${hour}`;
    heading.querySelector("b").textContent = mode === "sample" ? "独立样例" : `H+${hour}`;
    for (const b of box.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", mode === b.dataset.mode);
    if (key === next && view) {
      view.resize();
      if (target) view.focus(target);
      return;
    }
    const token = ++request;
    view?.destroy();
    view = null;
    key = null;
    search.value = "";
    results.hidden = true;
    locate.disabled = true;
    get(".attributes").replaceChildren();
    status.textContent = "正在读取编制…";
    try {
      const res = await fetch("/api/orbat?" + (mode === "sample" ? "source=sample" : `hour=${hour}`));
      if (!res.ok) throw Error();
      const json = await res.json();
      if (token !== request) return;
      data = json;
      key = next;
      view = createOrbatView(get(".chart"), { data, onSelect: details, onLocate: locateNode });
      level.value = mode === "sample" ? "brigade" : "all";
      level.onchange();
      const id = target && data.nodes[target] ? target : data.rootId;
      if (target) view.focus(id);
      else view.select(id);
      status.textContent = `${Object.keys(data.nodes).length} 节点 · ${mode === "sample" ? "独立合成样例，不计入战局" : "已发布编制"} · 滚轮缩放，拖动平移`;
    } catch {
      if (token === request) {
        status.textContent = "编制读取失败，点击页签重试";
        key = null;
      }
    }
  }
  for (const b of box.querySelectorAll("[data-mode]"))
    b.onclick = () => {
      mode = b.dataset.mode;
      load(mode === "campaign" ? selected : null);
    };
  function open(id) {
    mode = "campaign";
    toggle(true);
    load(id);
  }
  launch.onclick = () => {
    if (!win.hidden) {
      toggle(false);
      return;
    }
    toggle(true);
    load(mode === "campaign" ? selected : null);
  };
  window.addEventListener("campaign:selection", ({ detail }) => {
    hour = detail.hour;
    selected = detail.nodeId;
    if (!win.hidden && mode === "campaign") load(selected);
  });
  return { open };
}
