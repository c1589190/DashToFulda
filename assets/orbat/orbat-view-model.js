// 参考与许可：编制字段、证据状态及横纵子树布局适配自 dsh-orbat-workbench（MIT，Copyright (c) 2026 M.Hikari 与 ORBAT Workbench contributors）；其兵牌样式参考 Army_Editor 1.8.0（BiliBili@勘茶Kchs_ 与 DeepSeek，上游未声明标准许可证）。
// ORBAT 视图模型：纯函数负责可见树、横纵布局与搜索，不访问 DOM 或存档。

export const NODE_W = 124;
export const NODE_H = 116;
export const HGAP = 12;
export const VGAP = 20;
export const VGAP_V = 14;

export const ECHELON_RANK = {
  theater: 0,
  armyGroup: 1,
  army: 2,
  corps: 3,
  division: 4,
  brigade: 5,
  regiment: 6,
  battalion: 7,
  company: 8,
  platoon: 9,
  section: 10,
  squad: 11,
  team: 12,
  individual: 13,
};

export function normalizeEchelonKey(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  const lower = raw.toLowerCase();
  if (lower in ECHELON_RANK) return lower;
  if (raw === "I") return "company";
  if (raw === "XX") return "division";
  if (raw === "X") return "brigade";
  if (raw === "III") return "regiment";
  if (raw === "II") return "battalion";
  if (raw === "XXX") return "corps";
  if (raw === "XXXX") return "army";
  if (raw === "XXXXX") return "armyGroup";
  if (raw === "•••") return "platoon";
  if (raw === "••") return "squad";
  return "";
}

export function echelonRankOf(value) {
  const key = normalizeEchelonKey(value);
  return key ? ECHELON_RANK[key] : 99;
}

export function listAncestors(data, nodeId) {
  const output = [];
  const seen = new Set();
  let cursor = data.nodes[nodeId]?.parentId ?? null;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    output.push(cursor);
    cursor = data.nodes[cursor]?.parentId ?? null;
  }
  return output.reverse();
}

export function searchOrbatNodes(data, query, limit = 30) {
  const text = String(query ?? "").trim().toLowerCase();
  if (!text) return [];
  const results = [];
  for (const node of Object.values(data.nodes)) {
    const fields = [node.id, node.name, node.shortName, node.callsign, node.echelon?.label]
      .filter((item) => typeof item === "string" && item.length > 0);
    let score = -1;
    for (const field of fields) {
      const lower = field.toLowerCase();
      if (lower === text) score = Math.max(score, 0);
      else if (lower.startsWith(text)) score = Math.max(score, 1);
      else if (lower.includes(text)) score = Math.max(score, 2);
    }
    if (score >= 0) results.push({ node, score });
  }
  results.sort((left, right) => {
    if (left.score !== right.score) return left.score - right.score;
    return left.node.name.localeCompare(right.node.name, "zh-CN") || left.node.id.localeCompare(right.node.id);
  });
  return results.slice(0, limit).map((item) => item.node);
}

function buildVisible(data, collapsed) {
  const childrenMap = new Map();
  const ordered = [];
  const visited = new Set();
  const hidden = new Set();
  const visit = (id) => {
    const node = data.nodes[id];
    if (!node || visited.has(id)) return;
    visited.add(id);
    ordered.push(id);
    const children = Array.isArray(node.childIds) ? node.childIds : [];
    if (collapsed.has(id) && children.length > 0) {
      for (const child of children) hidden.add(child);
      return;
    }
    const visibleChildren = [];
    for (const childId of children) {
      if (!data.nodes[childId]) continue;
      visibleChildren.push(childId);
      visit(childId);
    }
    childrenMap.set(id, visibleChildren);
  };
  visit(data.rootId);
  return { ordered, childrenMap, hiddenCount: hidden.size };
}

function nodeLayout(node, childBoxes) {
  const children = childBoxes ?? [];
  const layout = node.layoutHint === "v" ? "v" : node.layoutHint === "h" ? "h" : node.echelon?.id && echelonRankOf(node.echelon.id) >= 9 ? "v" : "h";
  if (children.length === 0) {
    return { id: node.id, layout, boxW: NODE_W, boxH: NODE_H, children: [] };
  }
  if (layout === "v") {
    let maxWidth = NODE_W;
    let totalHeight = NODE_H;
    for (const child of children) {
      maxWidth = Math.max(maxWidth, child.boxW);
      totalHeight += VGAP_V + child.boxH;
    }
    return { id: node.id, layout, boxW: maxWidth, boxH: totalHeight, children };
  }
  let totalWidth = 0;
  let maxHeight = 0;
  for (const child of children) {
    totalWidth += child.boxW;
    maxHeight = Math.max(maxHeight, child.boxH);
  }
  totalWidth += (children.length - 1) * HGAP;
  return {
    id: node.id,
    layout,
    boxW: Math.max(NODE_W, totalWidth),
    boxH: NODE_H + VGAP + maxHeight,
    children,
  };
}

export function computeOrbatLayout(data, collapsed) {
  if (!data || !data.rootId || !data.nodes || !data.nodes[data.rootId]) {
    return { orderedIds: [], positions: new Map(), links: [], width: 0, height: 0, hiddenCount: 0 };
  }
  const { ordered, childrenMap, hiddenCount } = buildVisible(data, collapsed);
  const boxes = new Map();
  const computeBox = (id) => {
    if (boxes.has(id)) return boxes.get(id);
    const node = data.nodes[id];
    const kids = (childrenMap.get(id) ?? []).map((childId) => computeBox(childId));
    const box = nodeLayout(node, kids);
    boxes.set(id, box);
    return box;
  };
  const rootBox = computeBox(data.rootId);
  const positions = new Map();
  const place = (box, left, top, nodeId) => {
    const width = NODE_W;
    const cx = left + box.boxW / 2;
    const nodeLeft = cx - width / 2;
    positions.set(nodeId, {
      id: nodeId,
      node: data.nodes[nodeId],
      left: nodeLeft,
      top,
      cx,
      y: top,
      width,
      height: NODE_H,
      boxW: box.boxW,
      boxH: box.boxH,
      layout: box.layout,
    });
    if (box.children.length === 0) return;
    if (box.layout === "v") {
      let childTop = top + NODE_H + VGAP_V;
      for (const child of box.children) {
        place(child, cx - child.boxW / 2, childTop, child.id);
        childTop += child.boxH + VGAP_V;
      }
      return;
    }
    const totalWidth =
      box.children.reduce((sum, child) => sum + child.boxW, 0) + (box.children.length - 1) * HGAP;
    let childLeft = cx - totalWidth / 2;
    const childTop = top + NODE_H + VGAP;
    for (const child of box.children) {
      place(child, childLeft, childTop, child.id);
      childLeft += child.boxW + HGAP;
    }
  };
  place(rootBox, 0, 0, data.rootId);
  const links = [];
  const round = (value) => Math.round(value * 100) / 100;
  for (const id of ordered) {
    const pos = positions.get(id);
    if (!pos) continue;
    const childIds = (childrenMap.get(id) ?? []).filter((childId) => positions.has(childId));
    if (childIds.length === 0) continue;
    const bottom = pos.y + NODE_H;
    if (pos.layout === "v") {
      for (const childId of childIds) {
        const child = positions.get(childId);
        links.push(`M${round(pos.cx)} ${round(bottom)} L${round(child.cx)} ${round(child.y)}`);
      }
    } else {
      const midY = bottom + VGAP / 2;
      links.push(`M${round(pos.cx)} ${round(bottom)} L${round(pos.cx)} ${round(midY)}`);
      const first = positions.get(childIds[0]);
      const last = positions.get(childIds[childIds.length - 1]);
      links.push(`M${round(first.cx)} ${round(midY)} L${round(last.cx)} ${round(midY)}`);
      for (const childId of childIds) {
        const child = positions.get(childId);
        links.push(`M${round(child.cx)} ${round(midY)} L${round(child.cx)} ${round(child.y)}`);
      }
    }
  }
  return {
    orderedIds: ordered,
    positions,
    links,
    width: rootBox.boxW,
    height: rootBox.boxH,
    hiddenCount,
  };
}

export function defaultCollapsedSet(data, expandLevel) {
  const threshold = expandLevel ? echelonRankOf(expandLevel) : Number.POSITIVE_INFINITY;
  const collapsed = new Set();
  for (const node of Object.values(data.nodes)) {
    const hasChildren = Array.isArray(node.childIds) && node.childIds.length > 0;
    if (!hasChildren) continue;
    if (echelonRankOf(node.echelon?.id ?? node.echelon?.name) >= threshold) collapsed.add(node.id);
  }
  return collapsed;
}
