import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractSubtree } from '../formations/subtree.js';
import { withFormationIndex } from '../formations/validate.js';
import { normalizeEquipmentCatalog } from '../formations/equipment.js';
import { loadPublishedChain } from '../storage/campaign-store.js';
import { buildOrbatViewData } from '../orbat/view-data.js';

export function publishedOrbat(saveDir: string, hour: number, rootId: string) {
  const chain = loadPublishedChain(saveDir);
  const state = chain.openingState.hour === hour ? chain.openingState
    : chain.rounds.find(r => r.history.closingHour === hour)?.history.stateAfter;
  if (!state) return null;
  const byNode = new Map(Object.values(state.units).map(u => [u.formationNodeId, u]));
  const root = byNode.get(rootId) ?? state.formations.nodes.find(n => n.id === rootId && n.metadata?.offMap);
  if (!root) return null;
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
      node.direct.personnel = { status: 'known', value: u.personnel };
      node.direct.equipment = Object.fromEntries(
        Object.entries(u.equipment).map(([k, value]) => [k, { status: 'known' as const, value }]),
      );
    }
  }
  const document = { ...subtree, ...(ideal ? { ideal } : {}) };
  const ids = new Set(subtree.nodes.map(n => n.id));
  const entities = state.deployments?.entities.filter(e => ids.has(e.formationNodeId));
  const deployments = entities ? { schemaVersion: 1 as const, entities } : undefined;
  const units = Object.fromEntries([...byNode].filter(([id]) => ids.has(id)).map(([, u]) => [u.id, u]));
  const catalog = state.campaignId === 'fulda-1980'
    ? normalizeEquipmentCatalog(JSON.parse(readFileSync(resolve('assets/orbat/equipment-catalog.json'), 'utf8')))
    : undefined;
  return withFormationIndex(document, () => buildOrbatViewData(document, {
    state: { ...state, units, deployments, formations: document }, catalog, title: `${root.name} · H+${hour}`,
  }));
}
