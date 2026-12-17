// 参考与许可：编制字段、证据状态及横纵子树布局适配自 dsh-orbat-workbench（MIT，Copyright (c) 2026 M.Hikari 与 ORBAT Workbench contributors）；其兵牌样式参考 Army_Editor 1.8.0（BiliBili@勘茶Kchs_ 与 DeepSeek，上游未声明标准许可证）。
// ORBAT SVG 渲染：所有样式通过 SVG 属性内联，不写入全局 CSS。

export const SVG_NS = "http://www.w3.org/2000/svg";

export const COLORS = {
  background: "#f5f7fa",
  card: "#ffffff",
  cardBorder: "#a9b4c2",
  selected: "#1f4f8a",
  selectedFill: "#eef4fb",
  blue: "#21456b",
  red: "#7b3030",
  text: "#1f2937",
  muted: "#5b6776",
  link: "#8fa0b5",
  badgePersonnel: "#21456b",
  badgeEquipment: "#8a5a1f",
  toggle: "#64748b",
  toggleCollapsed: "#d97706",
  locate: "#475569",
};

const FONT = "'Noto Sans CJK SC', 'Source Han Sans SC', 'Microsoft YaHei', sans-serif";

export function svgEl(doc, tag, attrs = {}, children = []) {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    if (typeof child === "string") el.appendChild(doc.createTextNode(child));
    else el.appendChild(child);
  }
  return el;
}

export function clipText(value, maxChars) {
  const chars = Array.from(String(value ?? ""));
  if (chars.length <= maxChars) return chars.join("");
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}

function formatCount(value) {
  const number = Number(value) || 0;
  if (number >= 10000) return `${(number / 1000).toFixed(0)}k`;
  if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(number);
}

function badge(doc, x, y, width, fill, text) {
  return svgEl(doc, "g", {}, [
    svgEl(doc, "rect", { x, y, width, height: 15, rx: 3, fill }),
    svgEl(doc, "text", {
      x: x + width / 2,
      y: y + 11,
      "text-anchor": "middle",
      "font-family": FONT,
      "font-size": 8.5,
      "font-weight": 600,
      fill: "#ffffff",
    }, [text]),
  ]);
}

function button(doc, action, cx, cy, label, fill, title) {
  return svgEl(doc, "g", {
    "data-action": action,
    transform: `translate(${cx} ${cy})`,
    style: "cursor:pointer",
  }, [
    svgEl(doc, "title", {}, [title]),
    svgEl(doc, "circle", { r: 7, fill, stroke: "#ffffff", "stroke-width": 1 }),
    svgEl(doc, "text", {
      x: 0,
      y: 3.2,
      "text-anchor": "middle",
      "font-family": FONT,
      "font-size": 9,
      "font-weight": 700,
      fill: "#ffffff",
    }, [label]),
  ]);
}

export function renderNodeGroup(doc, node, position, options) {
  const { selected, collapsed, symbol } = options;
  const selectedAttr = selected ? "true" : "false";
  const hasChildren = Array.isArray(node.childIds) && node.childIds.length > 0;
  const border = selected ? COLORS.selected : node.side === "red" ? "#b88a86" : COLORS.cardBorder;
  const fill = selected ? COLORS.selectedFill : COLORS.card;
  const group = svgEl(doc, "g", {
    class: "orbat-node",
    "data-node-id": node.id,
    "data-echelon": node.echelon?.id ?? "",
    "data-layout": position.layout,
    "data-selected": selectedAttr,
    "data-collapsed": collapsed ? "true" : "false",
    "data-has-children": hasChildren ? "true" : "false",
    "data-side": node.side ?? "blue",
    transform: `translate(${position.left} ${position.top})`,
    style: "cursor:pointer",
  });
  group.appendChild(svgEl(doc, "title", {}, [`${node.name}${node.callsign ? ` (${node.callsign})` : ""}`]));
  group.appendChild(svgEl(doc, "rect", {
    class: "orbat-card",
    x: 0.5,
    y: 0.5,
    width: 123,
    height: 115,
    rx: 4,
    fill,
    stroke: border,
    "stroke-width": selected ? 2.5 : 1.1,
  }));
  group.appendChild(svgEl(doc, "rect", {
    class: "orbat-selected-halo",
    x: -2,
    y: -2,
    width: 128,
    height: 120,
    rx: 5,
    fill: "none",
    stroke: COLORS.selected,
    "stroke-width": 1,
    "stroke-opacity": 0.35,
    opacity: selected ? 1 : 0,
  }));
  const symbolGroup = svgEl(doc, "svg", {
    x: 30,
    y: 7,
    width: 64,
    height: 55,
    viewBox: symbol?.viewBox ?? "21 6 158 148",
    preserveAspectRatio: "xMidYMid meet",
    "aria-hidden": "true",
    "pointer-events": "none",
  });
  symbolGroup.innerHTML = symbol?.inner ?? "";
  group.appendChild(symbolGroup);
  const label = clipText(node.callsign || node.shortName || node.name, 13);
  const sub = node.shortName && node.shortName !== label ? node.shortName : node.name !== label ? node.name : "";
  group.appendChild(svgEl(doc, "text", {
    x: 62,
    y: 76,
    "text-anchor": "middle",
    "font-family": FONT,
    "font-size": 11,
    "font-weight": 700,
    fill: COLORS.text,
  }, [label]));
  if (sub) {
    group.appendChild(svgEl(doc, "text", {
      x: 62,
      y: 88,
      "text-anchor": "middle",
      "font-family": FONT,
      "font-size": 9,
      fill: COLORS.muted,
    }, [clipText(sub, 15)]));
  }
  const personnel = node.operational?.personnel ?? node.permanent?.personnel;
  const equipment = node.operational ?? node.permanent;
  const unknownPersonnel = personnel && !personnel.complete && personnel.unknown > 0;
  const personnelText = `人 ${unknownPersonnel ? "?" : formatCount(personnel?.total)}${personnel && !personnel.complete && !unknownPersonnel ? "*" : ""}`;
  const equipmentText = `装 ${formatCount(equipment?.equipmentTotal)}${equipment && !equipment.complete ? "*" : ""}`;
  group.appendChild(badge(doc, 5, 98, 54, COLORS.badgePersonnel, personnelText));
  group.appendChild(badge(doc, 65, 98, 54, COLORS.badgeEquipment, equipmentText));
  if (hasChildren) {
    group.appendChild(button(
      doc,
      "toggle",
      112,
      12,
      collapsed ? "+" : "−",
      collapsed ? COLORS.toggleCollapsed : COLORS.toggle,
      collapsed ? "展开下属" : "折叠下属",
    ));
  }
  group.appendChild(button(doc, "locate", 12, 12, "⌖", COLORS.locate, "在地图上定位该单位"));
  if (node.deployment && !node.deployment.inherited) {
    group.appendChild(svgEl(doc, "circle", {
      cx: 62,
      cy: 65,
      r: 2.2,
      fill: node.side === "red" ? COLORS.red : COLORS.blue,
    }));
  }
  return group;
}

export function createLinksLayer(doc, links) {
  const layer = svgEl(doc, "g", { class: "orbat-links", "pointer-events": "none" });
  for (const d of links) {
    layer.appendChild(svgEl(doc, "path", {
      d,
      fill: "none",
      stroke: COLORS.link,
      "stroke-width": 1.5,
      "stroke-linecap": "square",
      "stroke-linejoin": "miter",
    }));
  }
  return layer;
}

export function createNodesLayer(doc, data, layout, selectedId, collapsed) {
  const layer = svgEl(doc, "g", { class: "orbat-nodes" });
  for (const id of layout.orderedIds) {
    const node = data.nodes[id];
    const position = layout.positions.get(id);
    if (!node || !position) continue;
    const symbol = data.symbols?.[node.symbolKey];
    layer.appendChild(renderNodeGroup(doc, node, position, {
      selected: id === selectedId,
      collapsed: collapsed.has(id),
      symbol,
    }));
  }
  return layer;
}

export function updateNodeSelection(layer, selectedId) {
  for (const group of layer.querySelectorAll(".orbat-node")) {
    const isSelected = group.getAttribute("data-node-id") === selectedId;
    group.setAttribute("data-selected", isSelected ? "true" : "false");
    const card = group.querySelector(".orbat-card");
    if (card) {
      const side = group.getAttribute("data-side");
      const normalBorder = side === "red" ? "#b88a86" : COLORS.cardBorder;
      card.setAttribute("stroke", isSelected ? COLORS.selected : normalBorder);
      card.setAttribute("stroke-width", isSelected ? "2.5" : "1.1");
      card.setAttribute("fill", isSelected ? COLORS.selectedFill : COLORS.card);
    }
    const halo = group.querySelector(".orbat-selected-halo");
    if (halo) halo.setAttribute("opacity", isSelected ? "1" : "0");
  }
}

export function buildExportSvgString(svg, layout, pad = 24) {
  const clone = svg.cloneNode(true);
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("width", String(Math.ceil(layout.width + pad * 2)));
  clone.setAttribute("height", String(Math.ceil(layout.height + pad * 2)));
  clone.setAttribute("viewBox", `0 0 ${Math.ceil(layout.width + pad * 2)} ${Math.ceil(layout.height + pad * 2)}`);
  const viewport = clone.querySelector(".orbat-viewport");
  if (viewport) viewport.setAttribute("transform", `translate(${pad} ${pad})`);
  const background = svgEl(svg.ownerDocument, "rect", {
    x: 0,
    y: 0,
    width: "100%",
    height: "100%",
    fill: COLORS.background,
  });
  clone.insertBefore(background, clone.firstChild);
  for (const button of clone.querySelectorAll("[data-action]")) {
    button.remove();
  }
  return new XMLSerializer().serializeToString(clone);
}
