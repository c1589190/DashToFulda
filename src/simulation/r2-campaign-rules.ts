import { z } from "zod";
import type { CampaignState } from "../model/campaign.js";
import { setReadinessRoute } from "../readiness/access.js";
import { assessReadinessRoutes } from "../readiness/routes.js";
import { readinessSecond, ReadinessError } from "../readiness/model.js";
import { isolatedLane } from "./r2-isolated-routes.js";
import { r2EngagementAuthorization } from "./r2-movement-orders.js";
import { r2EffectRules } from "./r2-loss-budget.js";
import { r2IntensityRules } from "./r2-intensity.js";
import { r2ProbabilityRules } from "./r2-probability.js";
import { r2SceneRules } from "./r2-scene.js";

export const campaignDynamicGround = z.strictObject({ schemaVersion: z.literal(2), scene: r2SceneRules,
  probability: r2ProbabilityRules, intensity: r2IntensityRules, effects: r2EffectRules });

const cityControl = z.strictObject({ radiusKm: z.number().positive().max(100), eligible: z.array(z.string().min(1)).min(2),
  cities: z.array(z.strictObject({ id: z.string().min(1), owner: z.enum(['blue','red']),
    point: z.strictObject({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) }) })).length(2)
}).refine(c => new Set(c.cities.map(x=>x.owner)).size === 2 && new Set(c.cities.map(x=>x.id)).size === 2);
const groundParameters = {
  latitude:z.number().min(-85).max(85), maxLengthKm:z.number().positive(), minimumKm:z.number().positive(),
  discoveryKm:z.number().nonnegative(), pointWeightKm:z.number().positive(),
  radii:z.record(z.string().min(1), z.strictObject({ km:z.number().nonnegative(),
    source:z.enum(['formation','scenario','estimate']), discoveryKm:z.number().nonnegative().optional() })),
};
// 累计秒数、累计系数。首点强制为零，允许平台，纯线性只需两个点。
const durationBands = z.array(z.tuple([z.int().nonnegative(), z.number().nonnegative()])).min(2).max(128)
  .refine(rows => rows.every(([t,k],i) => i ? t>rows[i-1]![0] && k>=rows[i-1]![1] : t===0 && k===0));
const groundFrontRules = z.discriminatedUnion('version', [
  z.strictObject({version:z.literal('ground-fronts-v1'), ...groundParameters}),
  z.strictObject({version:z.literal('ground-fronts-v2'), ...groundParameters, meleeLossMultiplier:z.number().min(1).max(100).default(3)}),
  z.strictObject({version:z.literal('ground-fronts-v3'), ...groundParameters, meleeLossMultiplier:z.number().min(1).max(100).default(3), durationBands}),
]);
export type GroundFrontVersion = z.infer<typeof groundFrontRules>['version'];

/** 新局锁定枢纽和逐段耗时；无此字段的存档使用原版单段撤退。 */
const retreatRules = z.strictObject({
  version: z.literal('hub-v1'),
  hubs: z.array(z.strictObject({ id: z.string().min(1).max(80), side: z.enum(['red','blue']),
    point: z.strictObject({lon:z.number().min(-180).max(180),lat:z.number().min(-90).max(90)}),
    available: z.boolean().optional() })).min(2).max(100),
  // 已按道路、地形折算的整段通行秒数。开局锁定，不在复算时重新读取图集。
  seconds: z.record(z.string(), z.int().positive()),
});
export const r2CampaignRules = z.strictObject({ schemaVersion: z.literal(1), enabled: z.literal(true),
  retreat: retreatRules.optional(),
  scene: z.enum(["plain", "city", "forest", "mountain", "river"]), engagementSeconds: z.int().positive().max(14400),
  pointsPerEffectiveSortie: z.number().finite().positive(), lanes: z.array(isolatedLane).max(2000),
  cityControl: cityControl.optional(), distanceModel: z.literal('range-v1').optional(),
  groundFronts: groundFrontRules.optional(),
  frontage: z.int().positive().optional(),
  knownThreatSeconds: z.record(r2EngagementAuthorization, z.int().nonnegative()).default({ avoid: 3600, "self-defense": 900, screen: 0, active: 0 }),
  contactFireProfiles: z.record(z.string().min(1), z.strictObject({ rangeKm: z.number().positive().max(30),
    durationSeconds: z.int().positive().max(600) })).optional(),
  deploymentSeconds: z.int().min(0).max(3600).default(0),
  objectives: z.array(z.strictObject({ id: z.string().min(1).max(128), point: z.strictObject({
    lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90),
  }) })).max(200).default([]),
  openingRoutes: z.record(z.string().min(1), z.strictObject({ nodeId: z.string().min(1), normalCapacity: z.number().positive(), graph: z.unknown() })).optional(),
}).refine(settings => !(settings.distanceModel && settings.groundFronts) && (settings.distanceModel || Object.values(settings.contactFireProfiles ?? {}).every(p=>p.rangeKm<=8)) &&
  new Set(settings.lanes.map(row => row.id)).size === settings.lanes.length &&
  new Set(settings.objectives.map(row => row.id)).size === settings.objectives.length).refine(({retreat,lanes}) => {
    if (!retreat) return true;
    const {hubs,seconds}=retreat;
    return new Set(hubs.map(h=>h.id)).size===hubs.length &&
      new Set(hubs.map(h=>`${h.point.lon},${h.point.lat}`)).size===hubs.length &&
      ['red','blue'].every(side=>hubs.some(h=>h.side===side)) &&
      hubs.every(h=>lanes.some(l=>l.access?.side===h.side && (!l.withdrawalFor || l.withdrawalFor===h.side) &&
        l.to.lon===h.point.lon && l.to.lat===h.point.lat)) &&
      Object.keys(seconds).length===lanes.length && lanes.every(l=>Object.hasOwn(seconds,l.id));
  }, '枢纽或撤退路段耗时缺失、重复或与本方路网不匹配');
export type R2CampaignRules = z.infer<typeof r2CampaignRules>;

/** 按开局规则包的抽象通路图核算，不向旧局或无图部署补造可达性。 */
export function applyR2OpeningRoutes(state: CampaignState, config: R2CampaignRules) {
  const entities = state.deployments?.entities;
  if (!entities || !config.openingRoutes) throw new ReadinessError("NEEDS_RULING", "R2_OPENING_ROUTES_REQUIRED");
  const control = config.cityControl;
  if (control && (control.eligible.some(id=>!entities.some(e=>e.id===id)) || control.cities.some(c=>
      !entities.some(e=>e.side===c.owner && control.eligible.includes(e.id)) ||
      !config.objectives.some(o=>o.id===c.id && o.point.lon===c.point.lon && o.point.lat===c.point.lat)))) {
    throw new ReadinessError('NEEDS_RULING','INVALID_CITY_CONTROL');
  }
  if (Object.keys(config.contactFireProfiles ?? {}).some(id => !entities.some(row => row.id === id))) {
    throw new ReadinessError("NEEDS_RULING", "R2_CONTACT_FIRE_DEPLOYMENT_UNKNOWN");
  }
  for (const entity of entities) {
    const access = Object.hasOwn(config.openingRoutes, entity.id) ? config.openingRoutes[entity.id] : undefined;
    if (!entity.readiness || !access) throw new ReadinessError("NEEDS_RULING", "R2_OPENING_ROUTES_REQUIRED");
    const result = assessReadinessRoutes(access.graph, { nodeId: access.nodeId, normalCapacity: access.normalCapacity, second: readinessSecond(state.hour) });
    entity.readiness = setReadinessRoute(entity.readiness, result).state;
  }
}
