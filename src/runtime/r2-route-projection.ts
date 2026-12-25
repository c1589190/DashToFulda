import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { r2CampaignRules } from "../simulation/r2-campaign-rules.js";
import { campaignLanes, reachableCampaignDestinations } from "../simulation/r2-campaign-route.js";
import { loadCombatManifest } from "../storage/combat-resources.js";

export function projectR2Routes(saveDir: string, state: CampaignState, side: Side, units: string[]) {
  const context = state.combatRules;
  if (context?.version !== "R2") return undefined;
  try {
    const manifest = loadCombatManifest(saveDir, context);
    const settings = r2CampaignRules.safeParse(manifest.rules.r2Campaign);
    if (!manifest.synthetic || !settings.success) return undefined;
    const lanes = campaignLanes(settings.data, side, true);
    const ordinaryLanes = campaignLanes(settings.data, side);
    return (state.deployments?.entities ?? []).filter(entity => entity.side === side && units.includes(entity.formationNodeId))
      .map(entity => ({ unitId: entity.formationNodeId, destinations: reachableCampaignDestinations(ordinaryLanes, entity.location),
        contactFireAvailable: !!settings.data.contactFireProfiles && Object.hasOwn(settings.data.contactFireProfiles, entity.id), availableRoutes: lanes.filter(lane => lane.from.lon === entity.location.lon &&
        lane.from.lat === entity.location.lat).map(lane => ({ id: lane.id, arrival: lane.to, seconds: lane.durationSeconds,
          ...(lane.withdrawalFor ? { withdrawalOnly: true } : {}) })) }));
  } catch { return undefined; }
}
