import { effectiveSeat } from '../formations/assignment.js';
import { withFormationIndex } from '../formations/validate.js';
import { includedNodeIds } from '../deployment/deployments.js';
import { syncUnitProjection } from '../deployment/projection.js';
import { addReport } from '../intelligence/operations.js';
import type { LoadedScenario } from './loader.js';
import { z } from 'zod';
import { defineFormationCombat } from '../formations/combat-definition.js';
import { formationCombatView } from '../deployment/combat-power.js';
import { campaignDynamicGround, type R2CampaignRules } from '../simulation/r2-campaign-rules.js';
import { campaignLanes, reachableCampaignDestinations } from '../simulation/r2-campaign-route.js';
import { parseTacticRules } from '../tactics/rules.js';
import type { CombatSelection } from '../model/combat-rules.js';
import { isSeatId, seatSide } from '../model/types.js';

export function validateSector(state:LoadedScenario['openingState'],selection:CombatSelection,rules:R2CampaignRules) {
  campaignDynamicGround.parse(selection.rules.dynamicGround);
  parseTacticRules(selection.rules.tactics);
  const component=(kind:string)=>{
    const found=selection.components.filter(c=>c.kind===kind);
    if(found.length!==1) throw Error('RULES_NOT_READY：需要唯一的人员与装备定义');
    return found[0]!.value;
  };
  const definitions=defineFormationCombat(component('equipment'),component('personnel'));
  withFormationIndex(state.formations,()=>{
    for(const unit of state.deployments!.entities){
      const view=formationCombatView(state,unit.id,definitions,{scope:'deployed'});
      if(!view.trainedPower || view.gaps.length) throw Error(`RULES_NOT_READY：${unit.id} 六维资料缺失 ${view.gaps[0]?.code ?? ''}`);
      const destinations=reachableCampaignDestinations(campaignLanes(rules,unit.side),unit.location);
      if(rules.cityControl!.cities.some(c=>!destinations.some(p=>p.lon===c.point.lon && p.lat===c.point.lat) &&
        (unit.location.lon!==c.point.lon || unit.location.lat!==c.point.lat))) throw Error(`RULES_NOT_READY：${unit.id} 无法到达城市目标`);
    }
  });
}

export const sectorProfile = z.strictObject({
  source: z.string(), campaignId: z.string().min(1), name: z.string(), version: z.string(),
  seats: z.array(z.string().refine(isSeatId)).length(2),
  reports: z.array(z.strictObject({ target: z.string(), description: z.string(),
    lon: z.number(), lat: z.number(), errorRadiusKm: z.number().positive() })).default([]),
});

/** 从完整剧本选择独立部署的实际编制，不携带其他防区的战报、指挥权或增援计划。 */
export function selectSector(base: LoadedScenario, profile: z.infer<typeof sectorProfile>): LoadedScenario {
  const source = base.openingState;
  const seats = profile.seats.filter(isSeatId);
  if (source.campaignId !== profile.source || seats.length !== 2 || seatSide(seats[0]!) === seatSide(seats[1]!)) throw Error('INVALID_SECTOR');
  const { formations: tree, deployments } = source;
  if (!deployments) throw Error('MISSING_DEPLOYMENTS');
  const selected = withFormationIndex(tree, () => deployments.entities.filter(entity => {
    const seat = effectiveSeat(tree, source.commandAssignments, entity.formationNodeId);
    return seat && seats.includes(seat);
  }));
  const ids = withFormationIndex(tree, () => new Set(selected.flatMap(d => includedNodeIds(tree, deployments, d.id))));
  const nodes = tree.nodes.filter(n => ids.has(n.id) || n.id === tree.root_id).map(n => ({ ...n,
    parent_id: n.parent_id && !ids.has(n.parent_id) ? tree.root_id : n.parent_id,
    type: n.type ?? n.branch ?? 'support',
  }));
  const formations = { root_id: tree.root_id, nodes, metadata: { activeSeats: seats } };
  const commandAssignments = Object.fromEntries(selected.map(d => [d.formationNodeId, seats.find(s => seatSide(s) === d.side)!]));
  let state: LoadedScenario['openingState'] = syncUnitProjection({ campaignId: profile.campaignId,
    scenarioVersion: profile.version, hour: 0, commandAssignments, formations, units: {}, airbases: {},
    deployments: { ...deployments, entities: selected }, lossLedger: source.lossLedger, dataVersion: source.dataVersion });
  for (const [i, report] of profile.reports.entries()) {
    const target = state.units[report.target];
    if (!target) throw Error('INVALID_SECTOR_REPORT');
    const seat = seats.find(s => seatSide(s) !== target.side)!;
    state = addReport(state, { side: seatSide(seat), intelUnitId: `contact-${i+1}`, observedAtHour: 0,
      identification: 'full', description: report.description, targetUnitIds: [target.id], linkKind: 'true',
      estimatedPosition: { lon: report.lon, lat: report.lat, errorRadiusKm: report.errorRadiusKm },
      recipients: [{ seat, availableAtHour: 0 }] }).state;
  }
  return { ...base, formations, openingState: state, rounds: [], meta: { ...base.meta, name: profile.name,
    campaignId: profile.campaignId, version: profile.version, synthetic: false, seats } };
}
