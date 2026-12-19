import type { CampaignState } from '../model/campaign.js';
import { syncUnitProjection } from '../deployment/projection.js';
import { reinforcementSchedule } from '../scenario/reinforcement-schedule.js';
import { applyStockDeltaToFormation } from '../mobilization/progress.js';

// Legacy plannedTotals for the seven formations with no equipment at H+0.
const issue: Record<string, Record<string, number>> = {
  'NATO-4ID': {
    'm60-tank':260, 'm113-apc':480, 'm109-155mm':54, 'm110-203mm':12, 'ah-1':30, 'oh-58':60,
    'm163-vulcan':24, 'chaparral-sam':24, 'tow-b7384248':140, 'dragon-missile':250, 'm577-command':60,
    'm548-cargo':54, 'm106-mortar':36, 'm125-mortar':45, 'avlb-bridge':12, m203:405, 'redeye-manpads':36,
    'm35-truck':720, 'light-utility':300, 'fuel-tanker':96, 'ammo-truck':72, 'm88-recovery':48,
    'm113-ambulance':48, 'legacy-12696dcc85':60, 'engineer-truck':36,
  },
  'NATO-RRF': {'f-4e':144}, 'NATO-RRS': {'rf-4c':18, 'f-111f':36, 'a-10a':48},
  'WP-AIR-PVO': {'su-15':42, 'tu-128':8}, 'NATO-CCF': {'f-4e':48, 'f-15a':48},
  'NATO-CCA': {'a-10a':96}, 'NATO-AIR-B52': {'b-52':16},
};

export function reinforcementOverview(state: CampaignState) {
  if (state.campaignId !== 'fulda-1980') return [];
  const schedule = state.reinforcementPlan ?? reinforcementSchedule;
  return state.formations.nodes.flatMap(node => {
    const unitId = node.id, plan = schedule[unitId], side = node.side;
    if (!side || !(node.metadata?.offMap || node.metadata?.reinforcement)) return [];
    const reforgerRecipient = state.reforger?.recipients[unitId];
    if (reforgerRecipient) {
      const arrived = reforgerRecipient.arrived || Boolean(state.units[unitId]);
      const phase =
        !arrived && state.hour < reforgerRecipient.arrivingHour
          ? 'off-map'
          : state.hour < reforgerRecipient.refitEndHour
            ? 'refit'
            : state.hour < reforgerRecipient.assemblyHour
              ? 'assembly'
              : 'available';
      const issued: Record<string, number> = {};
      for (const [model, count] of Object.entries(reforgerRecipient.issued)) {
        if (count > 0) issued[model] = count;
      }
      const planRecipient = state.reforger!.plan.recipients.find(item => item.unitId === unitId);
      return [{
        unitId, name: node.name ?? unitId, side,
        hour: reforgerRecipient.availableHour,
        arrivalHour: reforgerRecipient.arrivingHour,
        refitEndHour: reforgerRecipient.refitEndHour,
        assemblyHour: reforgerRecipient.assemblyHour,
        availableHour: reforgerRecipient.availableHour,
        phase,
        remaining: Math.max(0, reforgerRecipient.availableHour - state.hour),
        arrived,
        ...(Object.keys(issued).length ? { issued } : {}),
        ...(reforgerRecipient.shortageReason ? { shortageReason: reforgerRecipient.shortageReason } : {}),
        seat: arrived ? state.commandAssignments[unitId] ?? `${side}:hq` : `${side}:hq`,
        basis: planRecipient?.arrivalBasis ?? '返德者预置装备换装',
      }];
    }
    if (!plan || !(node.metadata?.offMap || node.metadata?.reinforcement)) return [];
    const arrived = Boolean(node.metadata?.reinforcement || state.units[unitId]);
    return [{unitId, name: node.name ?? unitId, side, hour: plan.hour,
      remaining: arrived ? 0 : Math.max(0, plan.hour - state.hour), arrived,
      seat: arrived ? state.commandAssignments[unitId] ?? `${side}:hq` : `${side}:hq`, basis: plan.basis}];
  }).sort((a,b) => a.hour-b.hour || a.unitId.localeCompare(b.unitId));
}

// Only mutate the trial candidate. A published snapshot carries both the plan and arrival marker.
export function enterReinforcements(state: CampaignState, endHour: number) {
  const roster = reinforcementOverview(state);
  if (!roster.length) return [];
  const schedule = state.reinforcementPlan ??= structuredClone(reinforcementSchedule);
  const due = roster.filter(row => !row.arrived && row.hour <= endHour && !state.reforger?.recipients[row.unitId]);
  if (!due.length) return [];
  if (!state.deployments) throw Error('增援需要部署账本');
  const nodes = new Map(state.formations.nodes.map(node => [node.id, node]));
  for (const {unitId, name, side, hour} of due) {
    const node = nodes.get(unitId)!;
    const {lat, lon} = schedule[unitId]!;
    const parent = nodes.get(`${side}-command`);
    if (!parent || state.units[parent.id]?.side !== side || !Number.isFinite(lat) || !Number.isFinite(lon) ||
        Math.abs(lat)>90 || Math.abs(lon)>180 || !Number.isFinite(hour) || hour < 0) {
      throw Error(`增援位置或总参节点无效 ${unitId}`);
    }
    node.parent_id = parent.id;
    node.metadata = {...node.metadata, reinforcement: {hour, recordedAt: endHour}};
    delete node.metadata.offMap;
    state.commandAssignments[unitId] = `${side}:hq`;
    state.deployments.entities.push({id:unitId, formationNodeId:unitId, name, side, kind:'formation',
      location:{lat,lon}, source:'reinforcement', metadata:{arriveHour:hour}});
    const equipment = issue[unitId];
    if (equipment) applyStockDeltaToFormation(state, unitId, {personnel:0, equipment});
  }
  Object.assign(state, syncUnitProjection(state));
  return due.map(({unitId,hour}) => ({unitId, arriveHour:hour, status:'arrived', hour:endHour}));
}
