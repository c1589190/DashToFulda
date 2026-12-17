import { loadPublishedChain } from "../storage/campaign-store.js";
import { buildOrbatViewData } from "../orbat/view-data.js";

export function publishedOrbat(saveDir: string, hour: number) {
  const chain = loadPublishedChain(saveDir);
  const state =
    chain.openingState.hour === hour
      ? chain.openingState
      : chain.rounds.find((r) => r.history.closingHour === hour)?.history.stateAfter;
  if (!state) return null;
  const formations = structuredClone(state.formations);
  // 旧版剧本将军标和实时余额留在部署单位上。只补充展示副本。
  const byNode = new Map(Object.values(state.units).map((u) => [u.formationNodeId, u]));
  for (const node of formations.nodes) {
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
  delete formations.metadata;
  const data = buildOrbatViewData(formations, { state: { ...state, formations }, title: `战役编制 · H+${hour}` });
  const root = data.nodes[data.rootId]!;
  if (!byNode.has(data.rootId) && new Set(Object.values(state.units).map((u) => u.side)).size > 1) {
    root.name = "战区总览";
    root.symbolKey = "overview";
    root.echelon = { id: "theater", label: "战区", symbol: "总览", code: "-" };
    data.symbols.overview = {
      viewBox: "0 0 100 65",
      inner:
        '<path d="M50 9V30H20V50M50 30H80V50" stroke="#e1d9ad" stroke-width="4" fill="none"/><rect x="34" width="32" height="19" fill="#dec187"/><rect x="4" y="42" width="32" height="20" fill="#93bddf"/><rect x="64" y="42" width="32" height="20" fill="#df9b8d"/>',
    };
    return {
      ...data,
      nodes: {
        ...data.nodes,
        [data.rootId]: { ...root, side: "双方", type: "战区总览", branch: "双方合计", symbolFallback: "总览" },
      },
    };
  }
  return data;
}
