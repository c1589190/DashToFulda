import { loadCombatManifest } from '../storage/combat-resources.js';
import { r2CampaignRules } from '../simulation/r2-campaign-rules.js';
import { r2EngagementAuthorization } from '../simulation/r2-movement-orders.js';
import type { CampaignState } from "../model/campaign.js";
import { activeSeats, activeTheaters, isSeatId, seatSide, type GeoPoint, type SeatId, type Side } from "../model/types.js";
import { effectiveSeat } from "../formations/assignment.js";
import { summarizeNode } from "../formations/summary.js";
import type { FormationNode } from "../formations/model.js";
import { R1_RULES_DEFAULTS } from "../simulation/r1-rules.js";
import { resolveReconRules } from "../reconnaissance/request-resolve.js";
import { haversineKm } from "../intelligence/contact.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile } from "./work-types.js";

export interface QuerySeatScope {
  seat?: SeatId;
  full: boolean;
  side?: Side;
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .replace(/[\s_\-/·.,，。]+/g, "");
}

function nodeSide(state: CampaignState, nodeId: string, nodes: ReadonlyMap<string, FormationNode>): Side | undefined {
  const node = nodes.get(nodeId);
  if (node?.side) return node.side;
  const deployment = state.deployments?.entities.find(
    (item) => item.id === nodeId || item.formationNodeId === nodeId,
  );
  if (deployment?.side) return deployment.side;
  const unit = Object.values(state.units).find((item) => item.formationNodeId === nodeId);
  if (unit?.side) return unit.side;
  const assigned = state.commandAssignments?.[nodeId];
  if (assigned && isSeatId(assigned)) return seatSide(assigned);
  let cursor = node?.parent_id ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = nodes.get(cursor);
    if (parent?.side) return parent.side;
    const parentDeployment = state.deployments?.entities.find(
      (item) => item.id === cursor || item.formationNodeId === cursor,
    );
    if (parentDeployment?.side) return parentDeployment.side;
    const parentUnit = Object.values(state.units).find((item) => item.formationNodeId === cursor);
    if (parentUnit?.side) return parentUnit.side;
    const parentAssigned = state.commandAssignments?.[cursor];
    if (parentAssigned && isSeatId(parentAssigned)) return seatSide(parentAssigned);
    cursor = parent?.parent_id ?? null;
  }
  const descendantUnit = Object.values(state.units).find((item) => {
    let current = nodes.get(item.formationNodeId)?.parent_id ?? null;
    const trail = new Set<string>();
    while (current && !trail.has(current)) {
      if (current === nodeId) return true;
      trail.add(current);
      current = nodes.get(current)?.parent_id ?? null;
    }
    return item.formationNodeId === nodeId;
  });
  return descendantUnit?.side;
}

function nodeAliases(node: FormationNode, state: CampaignState): string[] {
  const raw = node.metadata as Record<string, unknown> | undefined;
  const aliases = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) aliases.add(value.trim());
  };
  add(node.id);
  add(node.name);
  add((node as { short_name?: unknown }).short_name);
  add(raw?.alias);
  add(raw?.aliases);
  add(raw?.legacyLoc);
  add(raw?.motherId);
  if (Array.isArray(raw?.aliases)) {
    for (const item of raw.aliases) add(item);
  }
  const deployment = state.deployments?.entities.find(
    (item) => item.id === node.id || item.formationNodeId === node.id,
  );
  add(deployment?.id);
  add(deployment?.name);
  const unit = Object.values(state.units).find((item) => item.formationNodeId === node.id);
  add(unit?.name);
  return [...aliases];
}

function resolveNode(state: CampaignState, query: string): FormationNode[] {
  const needle = normalizeText(query);
  if (!needle) return [];
  const scored: Array<{ node: FormationNode; score: number }> = [];
  for (const node of state.formations.nodes) {
    const aliases = nodeAliases(node, state);
    let score = 0;
    for (const alias of aliases) {
      const normalized = normalizeText(alias);
      if (!normalized) continue;
      if (normalized === needle) score = Math.max(score, 3);
      else if (normalized.includes(needle) || needle.includes(normalized)) score = Math.max(score, 1);
    }
    if (score > 0) scored.push({ node, score });
  }
  const best = Math.max(0, ...scored.map((item) => item.score));
  return scored.filter((item) => item.score === best).map((item) => item.node);
}

export interface FormationQueryResult {
  seat?: SeatId;
  side?: Side;
  resolvedNodeId?: string;
  matchedBy?: "id" | "alias";
  node?: Record<string, unknown>;
  aliases?: string[];
  ancestors?: Array<{ id: string; name: string }>;
  children?: Array<{ id: string; name: string }>;
  effectiveSeat?: SeatId;
  commandable?: boolean;
  summary?: Record<string, unknown>;
  subtree?: string[];
  count?: number;
  nodes?: Array<Record<string, unknown>>;
  availableSeats?: string[];
}

export function queryFormation(
  state: CampaignState,
  round: RoundWorkFile | null,
  scope: QuerySeatScope,
  input: { nodeId?: string; query?: string; includeSubtree?: boolean } = {},
): FormationQueryResult {
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node] as const));
  const allowed = (id: string) => scope.full || (!!scope.side && nodeSide(state, id, nodes) === scope.side);
  const authorizedIds = new Set(
    state.formations.nodes.filter((node) => allowed(node.id)).map((node) => node.id),
  );
  const query = input.nodeId?.trim() || input.query?.trim();
  if (!query) {
    const list = [...authorizedIds]
      .sort()
      .slice(0, 300)
      .map((id) => {
        const node = nodes.get(id)!;
        return {
          id: node.id,
          name: node.name,
          shortName: (node as { short_name?: string }).short_name,
          side: nodeSide(state, id, nodes),
          effectiveSeat: (() => {
            try {
              return effectiveSeat(state.formations, state.commandAssignments, id) ?? undefined;
            } catch {
              return state.commandAssignments?.[id];
            }
          })(),
        };
      });
    return {
      seat: scope.seat,
      side: scope.side,
      count: authorizedIds.size,
      nodes: list,
      availableSeats: scope.full ? [...activeSeats(state.formations)] : scope.seat ? [scope.seat] : [],
    };
  }
  let node: FormationNode | undefined;
  let matchedBy: "id" | "alias" = "id";
  if (nodes.has(query)) node = nodes.get(query);
  else {
    const matches = resolveNode(state, query).filter((item) => authorizedIds.has(item.id));
    if (matches.length > 1) {
      throw new RuntimeError("AMBIGUOUS_FORMATION_TARGET", "编制名称存在多个匹配，请指定稳定编号", {
        candidates: matches.slice(0, 10).map((item) => item.id),
      });
    }
    node = matches[0];
    matchedBy = "alias";
  }
  if (!node || !authorizedIds.has(node.id)) {
    if (node && !authorizedIds.has(node.id)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权查询该编制", {
        nodeId: node.id,
      });
    }
    throw new RuntimeError("UNKNOWN_FORMATION_NODE", "未找到授权范围内的编制节点", {
      query,
    });
  }
  const ancestors: Array<{ id: string; name: string }> = [];
  let cursor = node.parent_id ?? null;
  const seen = new Set<string>([node.id]);
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = nodes.get(cursor);
    if (!parent) break;
    if (allowed(parent.id)) {
      ancestors.push({ id: parent.id, name: parent.name ?? parent.id });
    }
    cursor = parent.parent_id ?? null;
  }
  let effective: SeatId | null = null;
  try {
    effective = effectiveSeat(state.formations, state.commandAssignments, node.id);
  } catch {
    effective = state.commandAssignments?.[node.id] ?? null;
  }
  const summary = summarizeNode(state.formations, node.id);
  const children = state.formations.nodes
    .filter((item) => item.parent_id === node.id && allowed(item.id))
    .map((item) => ({ id: item.id, name: item.name ?? item.id }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    seat: scope.seat,
    side: scope.side,
    resolvedNodeId: node.id,
    matchedBy,
    node: {
      id: node.id,
      parentId: node.parent_id,
      name: node.name,
      side: nodeSide(state, node.id, nodes),
      ...(node.side ? { declaredSide: node.side } : {}),
      ...(node as { short_name?: string }).short_name
        ? { shortName: (node as { short_name?: string }).short_name }
        : {},
      ...(node.echelon ? { echelon: node.echelon } : {}),
      ...(node.branch ? { branch: node.branch } : {}),
      direct: structuredClone(node.direct),
      ...(node.metadata ? { metadata: structuredClone(node.metadata) } : {}),
    },
    aliases: nodeAliases(node, state),
    ancestors,
    children,
    effectiveSeat: effective ?? undefined,
    commandable: scope.seat ? effective === scope.seat : undefined,
    summary: {
      personnel: summary.personnel,
      equipment: Object.fromEntries(
        Object.entries(summary.equipment).map(([key, value]) => [
          key,
          { total: value.total, complete: value.complete, hasUnknown: value.hasUnknown },
        ]),
      ),
    },
    ...(input.includeSubtree
      ? {
          subtree: summary.includedNodeIds
            .filter((id) => authorizedIds.has(id))
            .slice(0, 300),
        }
      : {}),
  };
}

const STATIC_PLACES: Array<{ name: string; aliases: string[]; point: GeoPoint; source: string }> = [
  { name: "富尔达", aliases: ["Fulda"], point: { lon: 9.675, lat: 50.555 }, source: "gazetteer" },
  { name: "法兰克福", aliases: ["Frankfurt"], point: { lon: 8.682, lat: 50.11 }, source: "gazetteer" },
  { name: "卡塞尔", aliases: ["Kassel"], point: { lon: 9.497, lat: 51.312 }, source: "gazetteer" },
  { name: "汉诺威", aliases: ["Hannover", "Hanover"], point: { lon: 9.732, lat: 52.375 }, source: "gazetteer" },
  { name: "维尔茨堡", aliases: ["Würzburg", "Wurzburg"], point: { lon: 9.929, lat: 49.794 }, source: "gazetteer" },
  { name: "纽伦堡", aliases: ["Nürnberg", "Nurnberg", "Nuremberg"], point: { lon: 11.077, lat: 49.452 }, source: "gazetteer" },
  { name: "斯图加特", aliases: ["Stuttgart"], point: { lon: 9.183, lat: 48.775 }, source: "gazetteer" },
  { name: "慕尼黑", aliases: ["München", "Munchen", "Munich"], point: { lon: 11.582, lat: 48.135 }, source: "gazetteer" },
];

export function queryPlace(
  state: CampaignState,
  round: RoundWorkFile | null,
  scope: QuerySeatScope,
  input: { query?: string; lon?: number; lat?: number } = {},
) {
  const entries: Array<{ name: string; aliases: string[]; point: GeoPoint; source: string; entityId?: string }> = [];
  const add = (entry: { name: string; aliases?: string[]; point: GeoPoint; source: string; entityId?: string }, side?: Side | "civilian") => {
    if (!scope.full && scope.side && side !== undefined && side !== scope.side) return;
    if (!entry.name || !Number.isFinite(entry.point.lon) || !Number.isFinite(entry.point.lat)) return;
    const aliases = [...new Set([entry.name, ...(entry.aliases ?? [])].filter((item): item is string => typeof item === "string" && !!item.trim()))];
    entries.push({ ...entry, aliases });
  };
  for (const place of STATIC_PLACES) add(place);
  for (const base of Object.values(state.airbases)) {
    if (!base.location) continue;
    add(
      {
        name: base.name,
        aliases: [base.id, ...(base.role ? [base.role] : [])],
        point: { ...base.location },
        source: "airbase",
        entityId: base.id,
      },
      base.side,
    );
  }
  for (const entity of state.deployments?.entities ?? []) {
    const legacy = typeof entity.metadata?.legacyLoc === "string" ? entity.metadata.legacyLoc : undefined;
    add(
      {
        name: entity.name,
        aliases: [entity.id, entity.formationNodeId, ...(legacy ? [legacy] : [])],
        point: { ...entity.location },
        source: "deployment",
        entityId: entity.id,
      },
      entity.side,
    );
  }
  for (const unit of Object.values(state.units)) {
    add(
      {
        name: unit.name,
        aliases: [unit.id, unit.formationNodeId],
        point: { ...unit.location },
        source: "unit",
        entityId: unit.id,
      },
      unit.side,
    );
  }
  const rawRules = round?.reconConfig?.rules;
  const rules = resolveReconRules(rawRules);
  for (const place of rules.places ?? []) {
    const point = place.point ?? ("center" in (place.area ?? {}) ? (place.area as { center?: GeoPoint }).center : undefined);
    if (!point) continue;
    add({ name: place.name, aliases: place.aliases ?? [], point, source: "recon_rules" });
  }
  if (input.lon !== undefined || input.lat !== undefined) {
    if (
      typeof input.lon !== "number" ||
      typeof input.lat !== "number" ||
      !Number.isFinite(input.lon) ||
      !Number.isFinite(input.lat) ||
      Math.abs(input.lon) > 180 ||
      Math.abs(input.lat) > 90
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "经纬度无效");
    }
    const point = { lon: input.lon, lat: input.lat };
    const matches = entries
      .filter((entry) => (activeTheaters(state.formations) as readonly string[]).includes("south") || haversineKm(point, entry.point) <= 150)
      .map((entry) => ({ ...entry, distanceKm: Math.round(haversineKm(point, entry.point) * 100) / 100 }))
      .sort((a, b) => a.distanceKm - b.distanceKm || a.name.localeCompare(b.name))
      .slice(0, 8);
    return { seat: scope.seat, side: scope.side, point, matches, count: matches.length };
  }
  const needle = normalizeText(input.query ?? "");
  if (!needle) throw new RuntimeError("INVALID_RUNTIME_INPUT", "地调查询需要名称或经纬度");
  const scored = entries.map((entry) => {
    let score = 0;
    for (const alias of entry.aliases) {
      const normalized = normalizeText(alias);
      if (!normalized) continue;
      if (normalized === needle) score = Math.max(score, 3);
      else if (normalized.includes(needle) || needle.includes(normalized)) score = Math.max(score, 1);
    }
    return { entry, score };
  }).filter((item) => item.score > 0);
  if (scored.length === 0) {
    throw new RuntimeError("UNKNOWN_PLACE", "未找到授权范围内的地点或地图目标", {
      query: input.query,
    });
  }
  const best = Math.max(...scored.map((item) => item.score));
  const matches = scored
    .filter((item) => item.score === best)
    .map((item) => item.entry)
    .sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name) || a.point.lon - b.point.lon)
    .slice(0, 10);
  const primary = matches[0]!;
  return {
    seat: scope.seat,
    side: scope.side,
    query: input.query,
    resolved: matches.length === 1 ? primary : { ...primary, ambiguous: matches.length > 1 },
    matches,
    ambiguous: matches.length > 1,
    count: matches.length,
  };
}

export function queryRules(state: CampaignState, round: RoundWorkFile | null, scope: QuerySeatScope, saveDir?:string) {
  const rulesVersion = state.r1?.rulesVersion ?? R1_RULES_DEFAULTS.version ?? "R1";
  const rawRecon = round?.reconConfig?.rules;
  const recon = resolveReconRules(rawRecon);
  const { privateGuidance: _private, ...safeRecon } = recon;
  if(state.combatRules?.version==='R2') {
    if(!saveDir) throw new RuntimeError('INVALID_ROUND_STATE','请核对锁定规则资源');
    const manifest=loadCombatManifest(saveDir,state.combatRules);
    const rules=manifest.rules.r2Campaign ? r2CampaignRules.parse(manifest.rules.r2Campaign) : undefined;
    const control=rules?.cityControl;
    return {seat:scope.seat,side:scope.side,rulesVersion:'R2',rulesDigest:state.combatRules.digest,
      groundFronts:rules?.groundFronts?.version,phase:round?.phase ?? 'waiting',openingHour:state.hour,
      deadlineHour:round?.reconConfig.deadlineHour,targetHour:round?.targetHour,
      recon:safeRecon,examples:{recon:{kind:'none'},orders:{kind:'hold',units:[]},
        ...(rules?.groundFronts?.version==='ground-fronts-v3' ? {
          source:'从 seat_deployment_page 取本席部署及编制，替换尖括号。正式阶段按 routes.availableRoutes 选非 withdrawalOnly 起步段，或用 routes.destinations 中的坐标作为 destination。',
          observation:{kind:'recon',method:'point-observation',purpose:'观察本部附近地面活动',force:{unitIds:['<deploymentId>']},
            area:{kind:'circle',center:'<location>',radiusKm:2},constraints:{startHour:state.hour,endHour:round?.reconConfig.deadlineHour,returnRequired:true}},
          ...Object.fromEntries(['move','defend'].map(type=>[type,{kind:'command',units:['<formationNodeId>'],actions:[{
            actionId:'a1',type,targetUnit:'<formationNodeId>',startHour:round?.reconConfig.deadlineHour,endHour:round?.targetHour,
            parameters:{...(type==='move'?{routeLaneIds:['<availableRoutes.id>'],engagementAuthorization:'avoid'}:{engagementAuthorization:'self-defense'}),
              tacticSelection:{preset:'balanced'}}}]}])),
        }:{} )},
      identifiers:{recon:'deploymentId',orders:'formationNodeId'},
      engagementAuthorization:[...r2EngagementAuthorization.options],
      ...(control ? {objectives:{cities:control.cities,radiusKm:control.radiusKm,
        condition:'正式轮末失守己方目标城则负，同时失守为平局；争夺或无人维持不判占领'}}:{}),
      counts:{speedTerrains:0,reconMethods:safeRecon.allowedMethods?.length??0,reconPlaces:recon.places?.length??0}};
  }
  return {
    seat: scope.seat,
    side: scope.side,
    rulesVersion,
    ...(state.r1?.rulesDigest ? { rulesDigest: state.r1.rulesDigest } : {}),
    activeTheaters: [...activeTheaters(state.formations)],
    r1: structuredClone(R1_RULES_DEFAULTS),
    recon: structuredClone(safeRecon),
    counts: {
      speedTerrains: Object.keys(R1_RULES_DEFAULTS.ground?.speedRangeKmPerHour?.blue ?? {}).length,
      reconMethods: safeRecon.allowedMethods?.length ?? 0,
      reconPlaces: recon.places?.length ?? 0,
    },
  };
}
