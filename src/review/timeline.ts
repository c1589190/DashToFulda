import type { AirbaseState, AirbaseStatus, CampaignState } from "../model/campaign.js";
import type { GeoPoint, Side } from "../model/types.js";
import { loadPublishedChain, parseRoundHistory, readCurrentPointer } from "../storage/campaign-store.js";
import { branchLineage, nodeStateForView, readTimelineView } from "../timeline/store.js";
import { reinforcementOverview } from '../simulation/reinforcement-entry.js';
import { publicReforgerSites } from '../reforger/projection.js';

import { cityPresence } from '../simulation/victory.js';
import { loadCombatManifest } from '../storage/combat-resources.js';
import { r2CampaignRules } from '../simulation/r2-campaign-rules.js';
import { withFormationIndex } from '../formations/validate.js';
import { digestOf } from '../storage/digest.js';
import { legacyNodeId } from '../timeline/legacy.js';
import { projectTrace, unitDetails } from "./details.js";
export interface PublicUnit {
  combatRadiusKm?: number;
  radiusEstimated?: boolean;
  symbol?: import("../model/campaign.js").UnitSymbol;
  formation: ReturnType<typeof unitDetails>;
  id: string;
  name: string;
  side: Side;
  location: GeoPoint;
  personnel: number;
  equipment: Record<string, number>;
  losses: {
    personnel: number;
    equipment: Record<string, number>;
  };
}

export interface PublicAirbase {
  id: string;
  name: string;
  side: AirbaseState['side'];
  location: GeoPoint | null;
  role?: string;
  main?: boolean;
  status: AirbaseStatus;
  repairHoursRemaining: number;
}

export interface PublicState {
  victory?: NonNullable<CampaignState["victory"]>;
  cityControl?: ReturnType<typeof cityPresence>;
  campaignId: string;
  hour: number;
  units: PublicUnit[];
  reinforcements?: ReturnType<typeof reinforcementOverview>;
  reserves?: Array<{ id: string; name: string; side: Side; formation: { nodeId: string } }>;
  reforgerSites?: ReturnType<typeof publicReforgerSites>;
  airbases: PublicAirbase[];
}

export interface UnitMoveChange {
  unitId: string;
  name: string;
  from: GeoPoint;
  to: GeoPoint;
  distanceKm: number;
}

export interface UnitLossChange {
  unitId: string;
  name: string;
  personnelDelta: number;
  equipmentDelta: Record<string, number>;
  totalPersonnelLosses: number;
  side?: Side;
}

export interface FacilityChange {
  airbaseId: string;
  name: string;
  fromStatus: AirbaseStatus;
  toStatus: AirbaseStatus;
  repairHoursBefore: number;
  repairHoursAfter: number;
}

export interface NodeChanges {
  fromHour: number;
  toHour: number;
  unitMoves: UnitMoveChange[];
  losses: UnitLossChange[];
  lossEvidence?: 'events'|'legacy-unverified'|'correction';
  facilityChanges: FacilityChange[];
}

export interface TimelineNode {
  trace?: ReturnType<typeof projectTrace>;
  hour: number;
  label: string;
  kind: "opening" | "commit" | "correction";
  digest?: string;
  nodeId?: string;
  parentId?: string | null;
  state: PublicState;
  changesFromPrevious: NodeChanges | null;
}

export interface Timeline {
  campaignId: string;
  currentHour: number;
  currentLabel: string;
  nodes: TimelineNode[];
}

export function formatHour(hour: number): string {
  return `H+${hour}`;
}

export function projectPublicState(state: CampaignState): PublicState {
  // Full-map referee replay only. Restricted seats use the separate R1 projection.
  const reinforcements = reinforcementOverview(state).map((entry) => {
    if (!state.reforger?.recipients[entry.unitId]) return entry;
    const publicEntry = { ...entry } as Record<string, unknown>;
    delete publicEntry.issued;
    delete publicEntry.shortageReason;
    delete publicEntry.phase;
    return publicEntry as unknown as typeof entry;
  });
  const reforgerSites = publicReforgerSites(state);
  const reserves = state.formations.nodes.flatMap(({ id, name, side, metadata }) =>
    metadata?.offMap && side && !state.units[id] ? [{ id, name: name ?? id, side, formation: { nodeId: id } }] : []);
  return withFormationIndex(state.formations, () => ({
    ...(reserves.length ? { reserves } : {}),
    ...(reinforcements.length ? { reinforcements } : {}),
    ...(reforgerSites.length ? { reforgerSites } : {}),
    campaignId: state.campaignId,
    hour: state.hour,
    ...(state.victory ? { victory: structuredClone(state.victory) } : {}),
    units: Object.values(state.units)
      .map((unit) => ({
        ...(unit.symbol
          ? { symbol: { arm: unit.symbol.arm, echelon: unit.symbol.echelon, label: unit.symbol.label } }
          : {}),
        ...(unit.combatRadiusKm && unit.combatRadiusKm > 0 && Number.isFinite(unit.combatRadiusKm)
          ? { combatRadiusKm: unit.combatRadiusKm }
          : {}),
        formation: unitDetails(state, unit.formationNodeId),
        id: unit.id,
        name: unit.name,
        side: unit.side,
        location: { ...unit.location },
        personnel: unit.personnel,
        equipment: { ...unit.equipment },
        losses: {
          personnel: unit.losses.personnel,
          equipment: { ...unit.losses.equipment },
        },
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    airbases: Object.values(state.airbases)
      .map((airbase) => ({
        id: airbase.id,
        name: airbase.name,
        side: airbase.side,
        location: airbase.location && { ...airbase.location },
        ...(airbase.role !== undefined ? { role: airbase.role } : {}),
        ...(airbase.main !== undefined ? { main: airbase.main } : {}),
        status: airbase.status,
        repairHoursRemaining: airbase.repairHoursRemaining,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  }));
}

function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (degree: number): number => (degree * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function diffUnitLosses(
  from: { personnel: number; equipment: Record<string, number> },
  to: { personnel: number; equipment: Record<string, number> },
): { personnelDelta: number; equipmentDelta: Record<string, number> } {
  const equipmentDelta: Record<string, number> = {};
  const models = new Set([...Object.keys(from.equipment), ...Object.keys(to.equipment)]);
  for (const model of [...models].sort()) {
    const delta = (to.equipment[model] ?? 0) - (from.equipment[model] ?? 0);
    if (delta !== 0) equipmentDelta[model] = delta;
  }
  return {
    personnelDelta: to.personnel - from.personnel,
    equipmentDelta,
  };
}

export function eventLosses(history:Pick<import('../storage/types.js').RoundHistoryFile,'stateAfter'|'r2'>) {
  if(!history.r2) return undefined;
  const nodes=new Map(history.stateAfter.formations.nodes.map(n=>[n.id,n]));
  const rows=new Map<string,UnitLossChange>();
  // 每次核销以当段直属编制为准；续战可能共用同一个原骰。
  const seen=new Set<string>();
  for(const e of history.r2.engagements) {
    const id=e.duration?.lossEvent ?? e.contest;
    if(id && seen.has(id)) continue;
    if(id) seen.add(id);
    for(const l of e.losses) {
      if(l.whole<=0) continue;
      const n=nodes.get(l.nodeId);
      const row:UnitLossChange=rows.get(l.nodeId)??{unitId:l.nodeId,name:n?.name??l.nodeId,side:n?.side,
        personnelDelta:0,totalPersonnelLosses:0,equipmentDelta:{}};
      if(l.equipmentId) row.equipmentDelta[l.equipmentId]=(row.equipmentDelta[l.equipmentId]??0)+l.whole;
      else row.personnelDelta+=l.whole;
      rows.set(l.nodeId,row);
    }
  }
  return [...rows.values()];
}

function applyLossEvidence(nodes:TimelineNode[],index:number,history?:import('../storage/types.js').RoundHistoryFile){
  const changes=nodes[index]?.changesFromPrevious;
  if(!changes) return;
  const facts=history && eventLosses(history);
  if(!facts){
    changes.lossEvidence=history?'legacy-unverified':'correction';
    if(!history) changes.losses=[];
    return;
  }
  changes.lossEvidence='events';
  for(const row of facts) row.totalPersonnelLosses=row.personnelDelta+nodes.slice(0,index).reduce((sum,n)=>sum+
    (n.changesFromPrevious?.lossEvidence==='events' ? n.changesFromPrevious.losses.find(l=>l.unitId===row.unitId)?.personnelDelta??0:0),0);
  changes.losses=facts;
}

export function computeNodeChanges(from: PublicState, to: PublicState): NodeChanges {
  const fromUnits = new Map(from.units.map((unit) => [unit.id, unit]));
  const unitMoves: UnitMoveChange[] = [];
  const losses: UnitLossChange[] = [];

  for (const unit of to.units) {
    const previous = fromUnits.get(unit.id);
    if (!previous) continue;
    if (
      Math.abs(previous.location.lon - unit.location.lon) > 1e-9 ||
      Math.abs(previous.location.lat - unit.location.lat) > 1e-9
    ) {
      unitMoves.push({
        unitId: unit.id,
        name: unit.name,
        from: { ...previous.location },
        to: { ...unit.location },
        distanceKm: round(haversineKm(previous.location, unit.location), 2),
      });
    }
    const delta = diffUnitLosses(previous.losses, unit.losses);
    if (delta.personnelDelta !== 0 || Object.keys(delta.equipmentDelta).length > 0) {
      losses.push({
        unitId: unit.id,
        name: unit.name,
        personnelDelta: delta.personnelDelta,
        equipmentDelta: delta.equipmentDelta,
        totalPersonnelLosses: unit.losses.personnel,
      });
    }
  }

  const fromAirbases = new Map(from.airbases.map((airbase) => [airbase.id, airbase]));
  const facilityChanges: FacilityChange[] = [];
  for (const airbase of to.airbases) {
    const previous = fromAirbases.get(airbase.id);
    if (!previous) continue;
    if (previous.status !== airbase.status || previous.repairHoursRemaining !== airbase.repairHoursRemaining) {
      facilityChanges.push({
        airbaseId: airbase.id,
        name: airbase.name,
        fromStatus: previous.status,
        toStatus: airbase.status,
        repairHoursBefore: previous.repairHoursRemaining,
        repairHoursAfter: airbase.repairHoursRemaining,
      });
    }
  }
  return {
    fromHour: from.hour,
    toHour: to.hour,
    unitMoves: unitMoves.sort((a, b) => a.unitId.localeCompare(b.unitId)),
    losses: losses.sort((a, b) => a.unitId.localeCompare(b.unitId)),
    facilityChanges: facilityChanges.sort((a, b) => a.airbaseId.localeCompare(b.airbaseId)),
  };
}

function normalizeAirbase(airbase: AirbaseState): AirbaseState {
  return { ...airbase, location: airbase.location && { ...airbase.location } };
}

export function stateProjector(saveDir:string, refereeReview:boolean) {
  const cache=new Map<string,import('../simulation/r2-campaign-rules.js').R2CampaignRules>();
  function project(state:CampaignState){
    const result=projectPublicState(state), ref=state.combatRules;
    if(ref?.version==='R2' && refereeReview){
      if(!cache.has(ref.digest)) {
        try {
          const raw=loadCombatManifest(saveDir,ref).rules.r2Campaign;
          if(raw) cache.set(ref.digest,r2CampaignRules.parse(raw));
        } catch { return {...result,controlUnavailable:true}; }
      }
      const rules=cache.get(ref.digest);
      if(rules?.cityControl) result.cityControl=cityPresence(state,rules.cityControl,!!rules.groundFronts);
    }
    return result;
  }
  return project;
}

export function buildTimeline(saveDir: string, refereeReview = false, branchId?: string, privateOrders=refereeReview): Timeline {
  const pointer = readCurrentPointer(saveDir);
  const project=stateProjector(saveDir,refereeReview);
  if (branchId && (!refereeReview || pointer.schemaVersion !== 2)) throw Error('BRANCH_UNAVAILABLE');
  if (pointer.schemaVersion === 2) {
    const view = readTimelineView(saveDir,'project');
    const nodes: TimelineNode[] = [];
    const branch = branchId ? view.branches.get(branchId) : view.formalBranch;
    if (!branch) throw Error('BRANCH_UNAVAILABLE');
    const lineage=branchLineage(view,branch);
    for (const item of lineage) {
      const state = project(nodeStateForView(saveDir, view, item));
      const history = item.historyRef ? parseRoundHistory(saveDir, item.historyRef) : undefined;
      nodes.push({
        hour: state.hour,
        label:
          item.kind === "correction"
            ? `${formatHour(item.hour)} 修正`
            : item.label ?? formatHour(state.hour),
        kind: item.kind === "opening" ? "opening" : item.kind === "correction" ? "correction" : "commit",
        ...(history ? { trace: projectTrace(history, refereeReview, privateOrders) } : {}),
        digest: history?.digest ?? item.stateDigest,
        nodeId: item.nodeId,
        parentId: item.parentId,
        state,
        changesFromPrevious: null,
      });
    }
    for (let index = 1; index < nodes.length; index += 1) {
      const previous = nodes[index - 1];
      const current = nodes[index];
      if (previous && current) {
        current.changesFromPrevious = computeNodeChanges(previous.state, current.state);
        const ref=lineage[index]?.historyRef;
        applyLossEvidence(nodes,index,ref ? parseRoundHistory(saveDir,ref):undefined);
      }
    }
    return {
      campaignId: pointer.campaignId,
      currentHour: pointer.hour,
      currentLabel: formatHour(pointer.hour),
      nodes,
    };
  }
  const chain = loadPublishedChain(saveDir);
  const nodes: TimelineNode[] = [];
  const openingState = project(chain.openingState);
  nodes.push({
    hour: openingState.hour,
    label: formatHour(openingState.hour),
    kind: "opening",
    ...(refereeReview ? {nodeId:legacyNodeId(chain.pointer.campaignId,'opening',null,openingState.hour,digestOf(chain.openingState))}:{}),
    state: openingState,
    changesFromPrevious: null,
  });
  for (const round of chain.rounds) {
    const state = project(round.history.stateAfter);
    nodes.push({
      hour: state.hour,
      label: formatHour(state.hour),
      kind: "commit",
      ...(refereeReview ? {nodeId:legacyNodeId(chain.pointer.campaignId,'round',nodes.at(-1)!.nodeId!,state.hour,digestOf(round.history.stateAfter),round.history.digest)}:{}),
      trace: projectTrace(round.history, refereeReview, privateOrders),
      digest: round.history.digest,
      state,
      changesFromPrevious: null,
    });
  }
  nodes.sort((a, b) => a.hour - b.hour);
  for (let index = 1; index < nodes.length; index += 1) {
    const previous = nodes[index - 1];
    const current = nodes[index];
    if (previous && current) {
      current.changesFromPrevious = computeNodeChanges(previous.state, current.state);
      applyLossEvidence(nodes,index,chain.rounds[index-1]?.history);
    }
  }
  return {
    campaignId: chain.pointer.campaignId,
    currentHour: chain.pointer.hour,
    currentLabel: formatHour(chain.pointer.hour),
    nodes,
  };
}

export { normalizeAirbase };
