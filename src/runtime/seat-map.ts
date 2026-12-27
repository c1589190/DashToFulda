import type { GeoPoint, SeatId } from '../model/types.js';
import type { IntelArea } from '../intelligence/types.js';
import type { DecisionRuntimeService } from './service.js';
import { digestOf } from '../storage/digest.js';
import { RuntimeError } from './errors.js';

export interface MapMarker {
  ref: string;
  id: string;
  point: GeoPoint;
  radiusKm?: number;
  lastObservedHour?: number;
  stale?: boolean;
  name?: string;
}
export interface SeatMap {
  seat: SeatId;
  atHour: number;
  markers: MapMarker[];
  coverage: IntelArea[];
}
const point = ({lon,lat}:GeoPoint) => ({lon,lat});

// 只接收已经按本席过滤的字段。画图层不能访问盘面或调取情报对象的真实来源。
type Briefing = ReturnType<DecisionRuntimeService['getSeatBriefing']>;
interface Visible {
  seat: SeatId;
  atHour: number;
  commandableUnits: Pick<Briefing['commandableUnits'][number], 'id'|'name'|'location'>[];
  intelligence: { units: Pick<Briefing['intelligence']['units'][number],
    'id'|'estimatedPosition'|'status'|'stale'|'lastObservedHour'>[] };
}
export function mapLayers(brief:Visible, coverage:IntelArea[],
  goals:{cities:{id:string;point:GeoPoint}[];radiusKm:number}):SeatMap {
  const markers:MapMarker[]=goals.cities.map((c,i)=>({ref:`C${i+1}`,id:c.id,point:point(c.point),radiusKm:goals.radiusKm}));
  let e=0;
  for (const u of brief.intelligence.units) {
    if (!u.estimatedPosition || !['active','stale'].includes(u.status) || u.lastObservedHour>brief.atHour) continue;
    markers.push({ref:`E${++e}`,id:u.id,point:point(u.estimatedPosition),radiusKm:u.estimatedPosition.errorRadiusKm,
      lastObservedHour:u.lastObservedHour,stale:u.stale || u.status==='stale'});
  }
  brief.commandableUnits.forEach((u,i)=>markers.push({ref:`F${i+1}`,id:u.id,name:u.name,point:point(u.location)}));
  return {seat:brief.seat,atHour:brief.atHour,markers,coverage};
}

export function currentSeatMap(service:DecisionRuntimeService, token:string, seat:SeatId, line:string, head:string|undefined) {
  const {auth,principal}=service.authenticateDetail(token);
  const appointment=auth.appointments.find(a=>a.role==='dm' && a.seat===seat);
  if (!appointment || !auth.dmSeats.has(seat)) throw new RuntimeError('PERMISSION_DENIED','仅限本席在任 DM');
  auth.require('context.read',{seat});
  auth.require('intel.query.seat',{seat});
  const rules=service.queryRules(principal,{seat});
  if (!('objectives' in rules) || !rules.objectives || rules.groundFronts!=='ground-fronts-v3') {
    throw new RuntimeError('MAP_UNAVAILABLE','当前局未配置 V3 图集目标，请查 seat_briefing');
  }
  const b=service.getSeatBriefing(principal,{seat});
  const areas=b.reconnaissance.published
    ? service.getReconReceipt(principal,{seat,openingHour:b.openingHour,atHour:b.atHour}).tasks.flatMap(t=>t.actualCoverage)
    : [];
  const layers=mapLayers(b,areas,rules.objectives);
  const baseline=digestOf([line,head,rules.rulesDigest,b.campaignId,b.officialHour,b.stage,b.reconnaissance,appointment.appointmentId,
    auth.participant.credentialIssuedAt,layers]);
  return {layers,baseline};
}
