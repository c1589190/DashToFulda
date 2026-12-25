import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { r2CampaignRules } from "../simulation/r2-campaign-rules.js";
import { campaignLanes, reachableCampaignDestinations, resumeLanes } from "../simulation/r2-campaign-route.js";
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
        const lanes = settings.data.cityControl ? resumeLanes(network,entity.location) : network;
        return { unitId: entity.formationNodeId, destinations: reachableCampaignDestinations(lanes.filter(l=>!l.withdrawalFor), entity.location),
        contactFireAvailable: !!settings.data.contactFireProfiles && Object.hasOwn(settings.data.contactFireProfiles, entity.id), availableRoutes: lanes.filter(lane => lane.from.lon === entity.location.lon &&
        lane.from.lat === entity.location.lat).map(lane => ({ id: lane.id, arrival: lane.to, seconds: lane.durationSeconds,
          ...(lane.withdrawalFor ? { withdrawalOnly: true } : {}) })) };
      });
  } catch { return undefined; }
}
