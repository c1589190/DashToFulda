// 可嵌入的交互式军事编制图组件（无框架，独立 DOM，不访问地图或存档）。
import {
  computeOrbatLayout,
  defaultCollapsedSet,
  listAncestors,
  searchOrbatNodes,
} from "./orbat-view-model.js";
import {
  COLORS,
  SVG_NS,
  buildExportSvgString,
  createLinksLayer,
  createNodesLayer,
  svgEl,
  updateNodeSelection,
} from "./orbat-view-render.js";
import { attachOrbatInteractions } from "./orbat-view-interactions.js";

const MIN_SCALE = 0.005;
const MAX_SCALE = 4;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createOrbatView(container, options = {}) {
  if (!container || container.nodeType !== 1) throw new Error("OrbatView 需要有效 DOM 容器");
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? globalThis;
  const listeners = new AbortController();
  const signal = listeners.signal;
  const callbacks = {
    onSelect: options.onSelect,
    onLocate: options.onLocate,
    onRender: options.onRender,
    onToggle: options.onToggle,
  };
  const initialExpandLevel = options.initialExpandLevel ?? "brigade";
  let data = null;
  let rootId = options.rootId ?? null;
  let selectedId = options.selectedId ?? null;
  let collapsed = new Set(options.collapsedIds ?? []);
  let layout = null;
  let transform = { x: 0, y: 0, k: 1 };
  let fitMode = true;
  let destroyed = false;
  let renderCount = 0;
  let renderTotalMs = 0;

  const previousPosition = container.style.position;
  if (!container.style.position) container.style.position = "relative";
  const svg = svgEl(doc, "svg", {
    xmlns: SVG_NS,
    class: "orbat-canvas",
    role: "img",
    "aria-label": "军事编制图",
    style: "display:block;width:100%;height:100%;touch-action:none;user-select:none;background:" + COLORS.background,
  });
  const background = svgEl(doc, "rect", { class: "orbat-background", x: 0, y: 0, width: "100%", height: "100%", fill: COLORS.background });
  const viewport = svgEl(doc, "g", { class: "orbat-viewport" });
  svg.append(background, viewport);
  container.appendChild(svg);

  const applyTransform = () => {
    viewport.setAttribute("transform", `translate(${transform.x} ${transform.y}) scale(${transform.k})`);
    svg.dataset.transform = `${transform.x},${transform.y},${transform.k}`;
  };

  const render = () => {
    if (destroyed || !data) return;
    const started = performance.now();
    renderCount += 1;
    layout = computeOrbatLayout(data, collapsed);
    viewport.replaceChildren();
    if (layout.orderedIds.length > 0) {
      viewport.appendChild(createLinksLayer(doc, layout.links));
      viewport.appendChild(createNodesLayer(doc, data, layout, selectedId, collapsed));
    }
    applyTransform();
    const durationMs = performance.now() - started;
    renderTotalMs += durationMs;
    callbacks.onRender?.({
      durationMs,
      visibleNodes: layout.orderedIds.length,
      hiddenNodes: layout.hiddenCount,
      totalNodes: data ? Object.keys(data.nodes).length : 0,
      renderCount,
    });
  };

  const fit = () => {
    if (!data || !layout) return;
    const width = svg.clientWidth || container.clientWidth || 900;
    const height = svg.clientHeight || container.clientHeight || 600;
    const pad = 24;
    const k = clamp(
      Math.min(
        (width - pad * 2) / Math.max(1, layout.width),
        (height - pad * 2) / Math.max(1, layout.height),
      ),
      MIN_SCALE,
      1,
    );
    transform = {
      x: (width - layout.width * k) / 2,
      y: (height - layout.height * k) / 2,
      k,
    };
    fitMode = true;
    applyTransform();
  };

  const resize = () => {
    if (destroyed || !data) return;
    if (fitMode) {
      fit();
    } else {
      layout = computeOrbatLayout(data, collapsed);
      applyTransform();
    }
  };

  const select = (nodeId) => {
    if (!data || !data.nodes[nodeId]) return false;
    const changed = selectedId !== nodeId;
    selectedId = nodeId;
    const layer = viewport.querySelector(".orbat-nodes");
    if (layer) updateNodeSelection(layer, selectedId);
    if (changed || options.emitInitialSelect) callbacks.onSelect?.(nodeId);
    return true;
  };

  const focus = (nodeId) => {
    if (!data || !data.nodes[nodeId]) return false;
    for (const ancestor of listAncestors(data, nodeId)) collapsed.delete(ancestor);
    collapsed.delete(nodeId);
    fitMode = false;
    render();
    select(nodeId);
    const pos = layout?.positions.get(nodeId);
    if (!pos) return true;
    const width = svg.clientWidth || container.clientWidth || 900;
    const height = svg.clientHeight || container.clientHeight || 600;
    const k = clamp(transform.k, 0.85, 1.4);
    transform = {
      k,
      x: width / 2 - pos.cx * k,
      y: height / 2 - (pos.y + 58) * k,
    };
    applyTransform();
    return true;
  };

  const setData = (nextData) => {
    if (destroyed) throw new Error("OrbatView 已销毁");
    if (!nextData || !nextData.rootId || !nextData.nodes || !nextData.nodes[nextData.rootId]) {
      throw new Error("OrbatViewData 缺少根节点");
    }
    data = options.rootId ? { ...nextData, rootId: options.rootId } : nextData;
    rootId = data.rootId;
    collapsed = options.collapsedIds ? new Set(options.collapsedIds) : defaultCollapsedSet(data, initialExpandLevel);
    if (selectedId && !data.nodes[selectedId]) selectedId = null;
    render();
    fit();
    if (selectedId) select(selectedId);
  };

  const expandNode = (nodeId) => {
    if (!data?.nodes[nodeId]) return false;
    if (collapsed.delete(nodeId)) {
      fitMode = false;
      render();
      callbacks.onToggle?.(nodeId, true);
      return true;
    }
    return false;
  };

  const collapseNode = (nodeId) => {
    const node = data?.nodes[nodeId];
    if (!node || !node.childIds?.length) return false;
    if (!collapsed.has(nodeId)) {
      collapsed.add(nodeId);
      fitMode = false;
      render();
      callbacks.onToggle?.(nodeId, false);
      return true;
    }
    return false;
  };

  const toggleNode = (nodeId) => (collapsed.has(nodeId) ? expandNode(nodeId) : collapseNode(nodeId));

  const expandToLevel = (level) => {
    if (!data) return;
    collapsed = defaultCollapsedSet(data, level);
    render();
    fit();
  };

  const expandAll = () => {
    if (!data) return;
    collapsed = new Set();
    render();
    fit();
  };

  const collapseAll = () => {
    if (!data) return;
    collapsed = new Set(
      Object.values(data.nodes)
        .filter((node) => node.childIds?.length)
        .map((node) => node.id),
    );
    render();
    fit();
  };

  const requestLocate = (nodeId) => {
    if (!data?.nodes[nodeId]) return false;
    callbacks.onLocate?.(nodeId);
    return true;
  };

  const exportSvg = () => {
    if (!svg || !layout || !data) return "";
    return buildExportSvgString(svg, layout, 24);
  };

  const getState = () => ({
    rootId,
    selectedId,
    transform: { ...transform },
    collapsedIds: [...collapsed].sort(),
    visibleNodeIds: layout ? [...layout.orderedIds] : [],
    hiddenNodes: layout?.hiddenCount ?? 0,
    layoutSize: layout ? { width: layout.width, height: layout.height } : { width: 0, height: 0 },
    renderCount,
    averageRenderMs: renderCount > 0 ? renderTotalMs / renderCount : 0,
    destroyed,
  });

  attachOrbatInteractions({
    svg,
    win,
    signal,
    getTransform: () => transform,
    setTransform: (next, nextFitMode) => {
      transform = next;
      fitMode = nextFitMode;
      applyTransform();
    },
    getData: () => data,
    onToggle: toggleNode,
    onSelect: select,
    onLocate: requestLocate,
  });

  const resizeObserver = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => resize()) : null;
  resizeObserver?.observe(container);

  if (options.data) setData(options.data);

  return {
    setData,
    getData: () => data,
    select,
    focus,
    expandToLevel,
    expandNode,
    collapseNode,
    toggleNode,
    expandAll,
    collapseAll,
    fit,
    resize,
    requestLocate,
    locateSelected: () => (selectedId ? requestLocate(selectedId) : false),
    exportSvg,
    search: (query, limit) => (data ? searchOrbatNodes(data, query, limit) : []),
    getState,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      listeners.abort();
      resizeObserver?.disconnect();
      svg.remove();
      container.style.position = previousPosition;
      data = null;
      layout = null;
    },
  };
}

export { computeOrbatLayout, searchOrbatNodes };
