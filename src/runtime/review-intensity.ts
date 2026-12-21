import { z } from 'zod';
import { INTENSITY_LEVELS } from '../simulation/r1-intensity.js';
import type { RefereeInput, TrialResult } from '../simulation/types.js';
import type { RoundWorkFile } from './work-types.js';
import { reviewEvents } from './review-replay.js';
import { RuntimeError } from './errors.js';

type Level = typeof INTENSITY_LEVELS[number];
export const MAJOR_DISAGREEMENT = '重大烈度分歧';
export const overrideSchema = z.strictObject({
  eventId:z.string().trim().min(1).max(256), segmentId:z.string().trim().min(1).max(512),
  level:z.enum(INTENSITY_LEVELS),
});
type Override = z.infer<typeof overrideSchema>;
const segmentSchema = z.object({
  segmentId:z.string(), side:z.enum(['red','blue']), baseRate:z.number(), loss:z.object({personnel:z.number()}),
  intensity:z.object({
    level:z.enum(INTENSITY_LEVELS), reason:z.string(), multiplier:z.number(), source:z.string(),
    flags:z.array(z.string()), baselinePersonnel:z.number(), factor:z.number(),
  }),
});
type Row = Override & {
  reason:string; multiplier:number; source:string; flags:string[]; suggestedLevels:Level[];
  sides:{side:string; rate:number; factor:number; baselinePersonnel:number; personnel:number}[];
};
const key = (eventId:string,segmentId:string)=>JSON.stringify([eventId,segmentId]);

export function intensityRows(round:RoundWorkFile, result:TrialResult, input?:RefereeInput): Row[] {
  const checks = new Map(round.review?.blind?.checks.map(c=>[c.id,c.intensity]));
  const orders = Object.values(round.frozenOrders?.decisions ?? {});
  const events = input ? new Set(reviewEvents(input).map(e=>e.id)) : undefined;
  const rows = new Map<string,Row>();
  for (const fight of result.phases[1].outcome.engagements) {
    // The selector qualifies an engagement when its ID also names a replay event.
    const eventId = events && !events.has(fight.id) && events.has(`fight:${fight.id}`) ? `fight:${fight.id}` : fight.id;
    const combatants = new Set([fight.attackerUnit,fight.defenderUnit]);
    const suggestions = new Set<Level>();
    for (const order of orders) {
      const level = checks.get(order.candidateId);
      if (!level) continue;
      const involved = order.units.some(id=>combatants.has(id)) || order.actions?.some(action=>
        [action.targetUnit,action.targetId,...(action.targetUnitIds??[])].some(id=>id && combatants.has(id)));
      if (involved) suggestions.add(level);
    }
    const suggestedLevels = INTENSITY_LEVELS.filter(level=>suggestions.has(level));
    for (const segment of fight.lossSegments ?? []) {
      if (segment.intensity===undefined) continue; // Older signed candidates have no intensity record.
      const parsed=segmentSchema.safeParse(segment);
      if (!parsed.success) throw new RuntimeError('INVALID_RUNTIME_INPUT','候选的烈度段记录不完整',{eventId});
      const {segmentId,side,baseRate,loss,intensity:i} = parsed.data;
      const k=key(eventId,segmentId);
      const row:Row = rows.get(k) ?? {eventId,segmentId,level:i.level,reason:i.reason,multiplier:i.multiplier,
        source:i.source,flags:[],sides:[],suggestedLevels};
      if (row.level!==i.level || row.multiplier!==i.multiplier || row.sides.some(s=>s.side===side)) {
        throw new RuntimeError('INVALID_RUNTIME_INPUT','交战段烈度不一致或阵营重复',{eventId,segmentId});
      }
      row.sides.push({side,rate:baseRate,factor:i.factor,baselinePersonnel:i.baselinePersonnel,personnel:loss.personnel});
      row.flags=[...new Set([...row.flags,...i.flags])];
      rows.set(k,row);
    }
  }
  for (const row of rows.values()) {
    const index=INTENSITY_LEVELS.indexOf(row.level);
    if (row.suggestedLevels.length && row.suggestedLevels.every(level=>Math.abs(INTENSITY_LEVELS.indexOf(level)-index)>=2)
        && !row.flags.includes(MAJOR_DISAGREEMENT)) row.flags.push(MAJOR_DISAGREEMENT);
  }
  return [...rows.values()];
}

export function validateOverrides(scope:'local'|'full', eventIds:string[], overrides:Override[], rows:Row[]) {
  const selected = new Set(eventIds);
  const valid = new Set(rows.map(row=>key(row.eventId,row.segmentId)));
  for (const {eventId,segmentId} of overrides) {
    if (scope!=='local' || !selected.has(eventId) || !valid.delete(key(eventId,segmentId))) {
      throw new RuntimeError('INVALID_RUNTIME_INPUT','请为局部重裁已选事件的有效交战段指定一次烈度',{eventId,segmentId});
    }
  }
}

export function checkIntensityOverrides(round:RoundWorkFile,result:TrialResult,input?:RefereeInput):void {
  const overrides=round.review?.revision?.intensityOverrides;
  if (!overrides?.length) return;
  const rows=intensityRows(round,result,input);
  for (const {eventId,segmentId,level} of overrides) {
    if (!rows.some(row=>row.eventId===eventId && row.segmentId===segmentId && row.level===level)) {
      throw new RuntimeError('STALE_DEPENDENCY','重裁未按主持人指定的交战段烈度结算',{eventId,segmentId,level});
    }
  }
}
