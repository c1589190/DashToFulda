// 编制图交互：滚轮缩放、指针平移、点击选择与展开/定位按钮事件。
const MIN_SCALE = 0.005;
const MAX_SCALE = 4;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function attachOrbatInteractions(options) {
  const { svg, win, signal, getTransform, setTransform, getData, onToggle, onSelect, onLocate } = options;
  let drag = null;
  let suppressClick = false;

  const onWheel = (event) => {
    if (!getData()) return;
    event.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const old = getTransform();
    const factor = Math.exp(-event.deltaY * 0.0015);
    const newK = clamp(old.k * factor, MIN_SCALE, MAX_SCALE);
    const contentX = (mx - old.x) / old.k;
    const contentY = (my - old.y) / old.k;
    setTransform({ k: newK, x: mx - contentX * newK, y: my - contentY * newK }, false);
  };

  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (event.target?.closest?.("[data-action]")) return;
    suppressClick = false;
    const current = getTransform();
    drag = {
      startX: event.clientX,
      startY: event.clientY,
      originX: current.x,
      originY: current.y,
      moved: false,
    };
  };

  const onPointerMove = (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    suppressClick = true;
    const current = getTransform();
    setTransform({ ...current, x: drag.originX + dx, y: drag.originY + dy }, false);
  };

  const onPointerUp = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) {
      suppressClick = false;
      return;
    }
    win.setTimeout(() => {
      suppressClick = false;
    }, 0);
  };

  const onClick = (event) => {
    const target = event.target;
    const actionEl = target?.closest?.("[data-action]");
    const nodeEl = target?.closest?.(".orbat-node");
    const nodeId = nodeEl?.getAttribute("data-node-id") ?? actionEl?.closest?.(".orbat-node")?.getAttribute("data-node-id");
    if (actionEl && nodeId) {
      event.stopPropagation();
      const action = actionEl.getAttribute("data-action");
      if (action === "toggle") onToggle(nodeId);
      else if (action === "locate") {
        onSelect(nodeId);
        onLocate(nodeId);
      }
      return;
    }
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (nodeId) onSelect(nodeId);
  };

  const onDoubleClick = (event) => {
    const nodeEl = event.target?.closest?.(".orbat-node");
    const nodeId = nodeEl?.getAttribute("data-node-id");
    if (nodeId) onToggle(nodeId);
  };

  svg.addEventListener("wheel", onWheel, { passive: false, signal });
  svg.addEventListener("pointerdown", onPointerDown, { signal });
  win.addEventListener("pointermove", onPointerMove, { signal });
  win.addEventListener("pointerup", onPointerUp, { signal });
  win.addEventListener("pointercancel", onPointerUp, { signal });
  svg.addEventListener("click", onClick, { signal });
  svg.addEventListener("dblclick", onDoubleClick, { signal });
}
