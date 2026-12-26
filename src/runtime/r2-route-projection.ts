import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { r2CampaignRules } from "../simulation/r2-campaign-rules.js";
import { availableHubs, campaignLanes, reachableCampaignDestinations, resumeLanes, withdrawalLanes } from "../simulation/r2-campaign-route.js";
import { pendingRetreat } from '../simulation/r2-retreat.js';
import { loadCombatManifest } from "../storage/combat-resources.js";

export function projectR2Routes(saveDir: string, state: CampaignState, side: Side, units: string[]) {
  const context = state.combatRules;
  if (context?.version !== "R2") return undefined;
  try {
    const manifest = loadCombatManifest(saveDir, context);
    const settings = r2CampaignRules.safeParse(manifest.rules.r2Campaign);
    if (!settings.success) return undefined;
    const network = campaignLanes(settings.data, side, true);
    return (state.deployments?.entities ?? []).filter(entity => entity.side === side && units.includes(entity.formationNodeId))
      .map(entity => {
        const pending = pendingRetreat(state,settings.data,side,entity.id);
        const origin = pending?.paths.at(-1)?.to ?? entity.location;
        const lanes = settings.data.cityControl || settings.data.retreat ? resumeLanes(network,origin) : network;
        const retreat = settings.data.retreat && {
          hubs: availableHubs(settings.data,side).map(({id,point})=>({id,point})),
          destinations: reachableCampaignDestinations(withdrawalLanes(settings.data,side,origin),origin),
          ...(pending ? {pending:{kind:pending.kind,remainingSeconds:pending.remainingSeconds,destination:origin}} : {}),
        };
        return { unitId: entity.formationNodeId, ...(retreat ? {retreat} : {}),
          destinations: reachableCampaignDestinations(lanes.filter(l=>!l.withdrawalFor), origin),
          contactFireAvailable: !!settings.data.contactFireProfiles && Object.hasOwn(settings.data.contactFireProfiles, entity.id),
          availableRoutes: lanes.filter(lane => lane.from.lon === origin.lon && lane.from.lat === origin.lat)
            .map(lane => ({ id: lane.id, arrival: lane.to, seconds: lane.durationSeconds,
              ...(lane.withdrawalFor ? { withdrawalOnly: true } : {}) })) };
      });
  } catch { return undefined; }
}
