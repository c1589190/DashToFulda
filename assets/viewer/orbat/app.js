// 独立编制图验收页：仅本地加载数据，组件通过回调与页面通信，不直接操作主地图或存档。
import { createOrbatView, searchOrbatNodes } from "/orbat/orbat-view.js";
import { renderNodeDetails } from "/details.js";

const app = {
  data: null,
  view: null,
  selectedId: null,
  selectCalls: [],
  locateCalls: [],
  lastExportSvg: "",
  lastRender: null,
  errors: window.__orbatErrors,
};
window.__orbatApp = app;

const noticeEl = document.getElementById("notice");
const statusEl = document.getElementById("view-status");
const detailsEl = document.getElementById("details");
const locateLogEl = document.getElementById("locate-log");
const searchInput = document.getElementById("search-input");
const searchResults = document.getElementById("search-results");

function updateStatus(info) {
  app.lastRender = info;
  if (!info) return;
  statusEl.textContent = `可见 ${info.visibleNodes} / 总 ${info.totalNodes} · 隐藏 ${info.hiddenNodes} · 渲染 ${info.durationMs.toFixed(1)} ms`;
}

function onSelect(nodeId) {
  app.selectedId = nodeId;
  app.selectCalls.push(nodeId);
  renderNodeDetails(detailsEl, app.data, nodeId);
}

function onLocate(nodeId) {
  const node = app.data?.nodes?.[nodeId];
  app.locateCalls.push({ nodeId, name: node?.name ?? nodeId });
  const item = document.createElement("li");
  item.dataset.nodeId = nodeId;
  item.textContent = `地图定位请求：${node?.name ?? nodeId} (${nodeId})`;
  locateLogEl.prepend(item);
}

function onRender(info) {
  updateStatus(info);
}

function wireToolbar() {
  for (const button of document.querySelectorAll("[data-level]")) {
    button.addEventListener("click", () => {
      const level = button.getAttribute("data-level");
      app.view?.expandToLevel(level);
      app.view?.fit();
    });
  }
  document.getElementById("expand-all").addEventListener("click", () => app.view?.expandAll());
  document.getElementById("collapse-all").addEventListener("click", () => app.view?.collapseAll());
  document.getElementById("fit").addEventListener("click", () => app.view?.fit());
  document.getElementById("locate-selected").addEventListener("click", () => app.view?.locateSelected());
  document.getElementById("export-svg").addEventListener("click", () => {
    const svg = app.view?.exportSvg() ?? "";
    app.lastExportSvg = svg;
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "dash-to-fulda-orbat.svg";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    statusEl.textContent = `已导出 SVG（${svg.length} 字符）`;
  });
}

function renderSearchResults(nodes) {
  searchResults.replaceChildren();
  if (nodes.length === 0) {
    searchResults.hidden = true;
    return;
  }
  searchResults.hidden = false;
  for (const node of nodes) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.nodeId = node.id;
    button.innerHTML = `<strong>${node.callsign ?? node.shortName ?? node.name}</strong> · ${node.name}` +
      `<span class="result-meta">${node.id} · ${node.echelon.label} (${node.echelon.symbol}) · 人员 ${node.operational?.personnel?.total ?? 0}</span>`;
    button.addEventListener("click", () => {
      app.view?.focus(node.id);
      searchResults.hidden = true;
    });
    searchResults.appendChild(button);
  }
}

function wireSearch() {
  searchInput.addEventListener("input", () => {
    if (!app.data) return;
    renderSearchResults(searchOrbatNodes(app.data, searchInput.value, 24));
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") searchResults.hidden = true;
  });
}

async function boot() {
  wireToolbar();
  wireSearch();
  try {
    const response = await fetch("/api/orbat");
    if (!response.ok) throw new Error(`编制数据加载失败：HTTP ${response.status}`);
    const data = await response.json();
    app.data = data;
    noticeEl.textContent = data.notice ?? "合成编制验收样例（非历史实数）";
    document.title = `${data.title} · DashToFulda`;
    const host = document.getElementById("orbat-view");
    app.view = createOrbatView(host, {
      data,
      initialExpandLevel: "brigade",
      onSelect,
      onLocate,
      onRender,
    });
    app.view.select(data.rootId);
    renderNodeDetails(detailsEl, data, data.rootId);
    app.selectedId = data.rootId;
    updateStatus(app.lastRender);
  } catch (error) {
    window.__orbatErrors.push(String(error?.message ?? error));
    noticeEl.textContent = `加载失败：${error?.message ?? error}`;
    statusEl.textContent = "加载失败";
  }
}

boot();
