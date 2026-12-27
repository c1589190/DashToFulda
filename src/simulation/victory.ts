import { readFileSync } from "node:fs";
import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import type { GroundPhaseOutcome } from "./types.js";

type Ring = [number, number][];
const polygons: Ring[][] = JSON.parse(
  readFileSync(new URL("../../../assets/viewer/germany.json", import.meta.url), "utf8"),
).coordinates;
function contains(ring: Ring, { lat, lon }: GeoPoint) {
  let inside = false;
  let [x, y] = ring.at(-1)!;
  for (const [u, v] of ring) {
    if (y > lat !== v > lat && lon < x + ((lat - y) * (u - x)) / (v - y)) inside = !inside;
    x = u;
    y = v;
  }
  return inside;
}
export function inGermany(point: GeoPoint) {
  return polygons.some(([outer, ...holes]) => contains(outer!, point) && !holes.some((h) => contains(h, point)));
}
import { haversineKm } from '../intelligence/contact.js';
import type { R2CampaignRules } from './r2-campaign-rules.js';

export function determineControl(state: CampaignState, control: NonNullable<R2CampaignRules['cityControl']>, hour: number, groundFronts=false): CampaignState['victory'] {
  const occupiers=cityPresence(state,control,groundFronts).flatMap(({city,present})=>
    present.some(u=>u.side===city.owner) ? [] : present.map(u=>({id:u.id,side:u.side,city:city.id})));
  if (!occupiers.length) return;
  return { hour, unitIds: occupiers.map(u=>u.id).sort(), cities: [...new Set(occupiers.map(u=>u.city))],
    winner: new Set(occupiers.map(u=>u.side)).size > 1 ? 'draw' : occupiers[0]!.side };
}

export function cityPresence(state:CampaignState,control:NonNullable<R2CampaignRules['cityControl']>,groundFronts:boolean){
  const eligible=new Set(control.eligible);
  if (groundFronts) {
    const entities=new Map(state.deployments?.entities.map(e=>[e.id,e]));
    for (const entity of entities.values()) {
      let origin=entity;
      const seen=new Set<string>();
      while(origin.metadata?.groundGroup && typeof origin.metadata.groundSource==='string' && !seen.has(origin.id)) {
        seen.add(origin.id);
        const parent=entities.get(origin.metadata.groundSource);
        if(!parent || parent.side!==entity.side) break;
        if(eligible.has(parent.id)) { eligible.add(entity.id); break; }
        origin=parent;
      }
    }
  }
  return control.cities.map(city=>({city,present:[...eligible].flatMap(id=>{
    const u=state.units[id];
    return u && u.personnel>0 && u.location && haversineKm(city.point,u.location)<=control.radiusKm ? [{id:u.id,side:u.side}]:[];
  })}));
}

export function determineExit(
  state: CampaignState,
  moves: GroundPhaseOutcome["movements"],
): CampaignState["victory"] {
  const exits = moves
    .filter((m) => state.units[m.unitId]!.personnel > 0 && inGermany(m.from) && !inGermany(m.to))
    .sort((a, b) => a.endHour - b.endHour);
  if (!exits.length) return;
  const hour = exits[0]!.endHour;
  const unitIds = exits
    .filter((m) => m.endHour === hour)
    .map((m) => m.unitId)
    .sort();
  const sides = new Set(unitIds.map((id) => state.units[id]!.side));
  return { hour, unitIds, winner: sides.size === 2 ? "draw" : state.units[unitIds[0]!]!.side };
}
