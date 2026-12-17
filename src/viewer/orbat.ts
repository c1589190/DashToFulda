import { extractSubtree } from "../formations/subtree.js";
import { loadPublishedChain } from "../storage/campaign-store.js";
import { buildOrbatViewData } from "../orbat/view-data.js";

export function publishedOrbat(saveDir: string, hour: number, rootId: string) {
  const chain = loadPublishedChain(saveDir);
  const state =
    chain.openingState.hour === hour
      ? chain.openingState
      : chain.rounds.find((r) => r.history.closingHour === hour)?.history.stateAfter;
  if (!state) return null;
  const byNode = new Map(Object.values(state.units).map((u) => [u.formationNodeId, u]));
  const root = byNode.get(rootId);
  if (!root) return null;
  // 裁切展示树，保留完整状态用于计算部署、扣损与配属。
  const subtree = extractSubtree(state.formations, rootId);
  const ideal = state.formations.ideal;
  for (const node of subtree.nodes) {
    delete node.source;
    const u = byNode.get(node.id);
    if (!u) continue;
    node.side ??= u.side;
    if (u.symbol) {
      node.echelon ??= u.symbol.echelon;
      node.branch ??= u.symbol.arm;
      node.callsign ??= u.symbol.label;
    }
    if (!state.deployments && !state.lossLedger) {
      node.direct.personnel = { status: "known", value: u.personnel };
      node.direct.equipment = Object.fromEntries(
        Object.entries(u.equipment).map(([k, value]) => [k, { status: "known" as const, value }]),
      );
    }
  }
  const document = { ...subtree, ...(ideal ? { ideal } : {}) };
  const scoped = new Map(subtree.nodes.map((n) => [n.id, n]));
  const formations = {
    ...state.formations,
    nodes: state.formations.nodes.map((n) => {
      const copy = scoped.get(n.id);
      return copy ? { ...copy, parent_id: n.parent_id } : n;
    }),
  };
  return buildOrbatViewData(document, { state: { ...state, formations }, title: `${root.name} · H+${hour}` });
}
