import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { syncUnitProjection } from '../deployment/projection.js';
import type { EchelonId, Quantity } from '../formations/model.js';
import type { CampaignState, UnitSymbol } from '../model/campaign.js';
import type { SeatId, Side } from '../model/types.js';

type Stock = Record<string, number>;
interface Subunit {
  name: string; arm: string; echelon: EchelonId; weight: number; equipment?: Stock;
}
interface Card extends Omit<Subunit, 'weight' | 'arm' | 'echelon'>, UnitSymbol {
  id: string; lat: number; lon: number; town: string; label: string; radius: number;
  personnel: number; equipment: Stock; children: Subunit[];
}

const transfers = [
  {id:'NATO-3ID', town:'Würzburg', lat:49.7944, lon:9.9294},
  {id:'NATO-2ACR', town:'Nürnberg', lat:49.4521, lon:11.0767},
  {id:'NATO-12PD', town:'Veitshöchheim', lat:49.8322, lon:9.8817},
];

function estimate(value: number): Quantity {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('南德编制数量无效');
  return {status:'estimated', value, basis:'1980 南德剧本估算，按建制分配'};
}

function stock(items: Stock) {
  return Object.fromEntries(Object.entries(items).filter(([,n])=>n!==0).map(([k,n])=>[k,estimate(n)]));
}

function addCard(state: CampaignState, side: Side, card: Card, seatHQ = false, country = side==='red'?'USSR':'USA') {
  const {id, name, lat, lon, arm, echelon, label, children} = card;
  const seat = `${side}:south` as const;
  const parent = seatHQ ? `${side}-command` : `${side}-south-hq`;
  if (state.units[id] || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180)
    throw Error(`南德兵牌重复或坐标错误 ${id}`);
  const remaining = {...card.equipment};
  const weight = children.reduce((sum, child) => sum + child.weight, 0);
  let issued = 0, cumulative = 0;
  children.forEach((child, i) => {
    if (!(child.weight > 0)) throw Error(`无效分配权重 ${id}`);
    cumulative += child.weight;
    const due = Math.round(card.personnel * cumulative / weight);
    for (const [key,n] of Object.entries(child.equipment ?? {})) remaining[key] = (remaining[key] ?? 0) - n;
    state.formations.nodes.push({id:`${id}-sub-${i+1}`,parent_id:id,name:child.name,side,country,
      echelon:child.echelon, branch:child.arm, direct:{personnel:estimate(due-issued),equipment:stock(child.equipment ?? {})}});
    issued = due;
  });
  const headquarters = arm === 'headquarters';
  state.formations.nodes.push({id,parent_id:parent,name,side,echelon,branch:arm,short_name:label,
    ...(!seatHQ ? {country} : {}),
    direct:{personnel:estimate(card.personnel-issued),equipment:stock(remaining)},
    metadata:{assignedSeat:seat, ...(!seatHQ ? {motherId:id,personnelTarget:estimate(card.personnel)} : {})},
    source:{kind:'estimate',note:'南德战区，城镇中心为地图代表点'}});
  state.commandAssignments[id]=seat;
  state.deployments!.entities.push({id,formationNodeId:id,side,name,location:{lat,lon},kind:headquarters?'headquarters':'formation',
    ...(headquarters ? {hq:{echelon,type:'headquarters',seatId:seat}} : {}),source:'explicit',
    metadata:{assignedSeat:seat,legacyLoc:card.town,positionStatus:'town-centre'}});
}

export function attachSouthernFront(state: CampaignState, directory: string, files: Record<Side,string>) {
  if (!state.deployments || state.hour !== 0) throw Error('仅可在开局部署南德兵牌');
  const cards = new Map<string,Card>();
  for (const side of ['blue','red'] as const) {
    const force: Card[] = JSON.parse(readFileSync(join(directory,files[side]),'utf8'));
    const command = force.find(c => c.id === (side==='red'?'WP-CGF':'NATO-US7CSUP'))!;
    const hq: Card = {...command,id:`${side}-south-hq`,name:`${side==='red'?'华约':'北约'}南德指挥部`,
      label:side==='red'?'SUD R':'SUD B',arm:'headquarters',echelon:'corps',radius:0,personnel:32,equipment:{},children:[]};
    for (const card of [hq,...force]) {
      addCard(state,side,card,card===hq);
      cards.set(card.id,card);
    }
  }
  for (const {id,town,lat,lon} of transfers) {
    const root = state.formations.nodes.find(n=>n.id===id)!;
    const entity = state.deployments.entities.find(e=>e.id===id)!;
    if (root.parent_id!=='blue-central-hq' || entity.side!=='blue') throw Error(`南德转隶不匹配 ${id}`);
    state.commandAssignments[id]='blue:south';
    root.parent_id='blue-south-hq';
    root.metadata={...root.metadata,assignedSeat:'blue:south'};
    entity.location={lat,lon};
    entity.metadata={...entity.metadata,assignedSeat:'blue:south',legacyLoc:town,positionStatus:'town-centre'};
  }
  projectCards(state,cards.values());
}

export interface SouthernRoster { side: Side; country: string; file: string }

export function addSouthernAllies(state: CampaignState, directory: string, rosters: SouthernRoster[]) {
  if (state.hour !== 0 || !state.deployments) throw Error('仅可在开局增加南德部队');
  const cards: Card[] = [];
  for (const {side,country,file} of rosters) {
    if (state.units[`${side}-south-hq`]?.side !== side) throw Error(`缺少对应南德指挥部 ${side}`);
    const force: Card[] = JSON.parse(readFileSync(join(directory,file),'utf8'));
    for (const card of force) {
      addCard(state,side,card,false,country);
      cards.push(card);
    }
  }
  projectCards(state,cards);
}

/** Add the REFORGER follow-on formations as off-map trees; reforger initialization owns arrival and stock. */
export function addSouthernFollowOn(
  state: CampaignState,
  directory: string,
  rosters: SouthernRoster[],
) {
  if (state.hour !== 0 || !state.deployments) throw Error('仅可在开局增加南德后续部队');
  const ids = new Set<string>();
  for (const {side,country,file} of rosters) {
    if (state.units[`${side}-south-hq`]?.side !== side) throw Error(`缺少对应南德指挥部 ${side}`);
    for (const card of JSON.parse(readFileSync(join(directory,file),'utf8')) as Card[]) {
      addCard(state,side,card,false,country);
      ids.add(card.id);
    }
  }
  if (!ids.size) return;
  for (const id of ids) {
    const node = state.formations.nodes.find(item => item.id === id)!;
    node.parent_id = state.formations.root_id;
    node.metadata = {...node.metadata, offMap:{status:'reforger-pending'}};
    delete state.units[id];
  }
  state.deployments!.entities = state.deployments!.entities.filter(e=>!ids.has(e.id));
  Object.assign(state,syncUnitProjection(state));
}

function projectCards(state: CampaignState, cards: Iterable<Card>) {
  Object.assign(state,syncUnitProjection(state));
  for (const card of cards) {
    const unit = state.units[card.id]!;
    unit.symbol={arm:card.arm,echelon:card.echelon,label:card.label};
    if (card.radius>0) unit.combatRadiusKm=card.radius;
  }
}

/** Put national air contingents under the right regional seat. 4 ATAF and 16 VA
 * are multi-sector air forces: their existing aggregate counters stay with the
 * theatre HQ rather than being duplicated for one sector.
 */
export function reassignSouthernAirCommand(state: CampaignState) {
  const commands: Record<string,SeatId> = {
    'NATO-1CAG':'blue:south',
    'NATO-2LWD':'blue:south',
    'NATO-4LWD':'blue:northag',
    'NATO-AIR-CAP':'blue:hq',
    'NATO-AIR-CAS':'blue:hq',
    'NATO-AIR-SPEC':'blue:hq',
    'WP-AIR-CAP':'red:hq',
    'WP-AIR-CAS':'red:hq',
    'WP-AIR-SPEC':'red:hq',
  };
  for (const [id,seat] of Object.entries(commands)) {
    const unit = state.units[id];
    const node = state.formations.nodes.find(item=>item.id===id);
    if (!unit || !node) throw Error(`空军转隶对象不存在 ${id}`);
    if (unit.symbol?.arm !== 'air') throw Error(`空军转隶对象兵种不符 ${id}`);
    state.commandAssignments[id]=seat;
    node.metadata={...(node.metadata??{}),assignedSeat:seat};
    node.parent_id = seat.endsWith(':south') ? `${seat.split(':')[0]}-south-hq`
      : seat.endsWith(':northag') ? `${seat.split(':')[0]}-north-hq` : `${seat.split(':')[0]}-command`;
    const entity=state.deployments?.entities.find(item=>item.id===id);
    if(entity) entity.metadata={...(entity.metadata??{}),assignedSeat:seat};
  }
  return state;
}
