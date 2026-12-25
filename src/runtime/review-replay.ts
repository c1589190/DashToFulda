import { canonicalJson } from '../storage/digest.js';
import type { RefereeInput, TrialResult } from '../simulation/types.js';
import { RuntimeError } from './errors.js';

type Scope = 'local' | 'full';
type Row = Record<string, unknown>;
type Event = { id: string; label: string; lane: string; data: Row };
const object = (item: unknown): item is Row => !!item && typeof item === 'object' && !Array.isArray(item);
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const reject = (message: string, eventId?: string): never => {
  throw new RuntimeError('STALE_DEPENDENCY', message, eventId ? {eventId} : undefined);
};

// Repeated names across different phases are legal. Disambiguate them in the
// selector instead of accidentally granting edit access to both records.
function indexEvents(source: RefereeInput | TrialResult): Event[] {
  const events: Event[] = [];
  function add(lane: string, label: string, values: unknown, field: string) {
    if (!Array.isArray(values)) return;
    for (const data of values) {
      if (!object(data)) continue;
      const raw = lane === 'move' ? `move:${data.unitId}:${data.startHour}` : data[field] ?? data.id;
      if (typeof raw !== 'string' || !raw.trim()) continue;
      events.push({id:raw, lane, label:`${label} · ${raw}`, data});
    }
  }
  const result = 'phases' in source && Array.isArray(source.phases);
  const air = result ? source.phases[0]?.outcome : (source as RefereeInput).air;
  const ground = result ? source.phases[1]?.outcome : (source as RefereeInput).ground;
  add('share', '3A 航空份额', air?.shares, 'shareId');
  add('intercept', '3A 拦截', air?.interceptions, 'interceptionId');
  add('move', '3B 机动', ground?.movements, 'unitId');
  add('fight', '3B 交战', ground?.engagements, 'id');
  add('strike', '3C 打击', result ? source.phases[2]?.outcome.strikes : (source as RefereeInput).strikes, 'id');
  add('event', 'R1 事件', source.r1?.events ?? (result ? [] : source.events), 'eventId');
  if (!result) {
    const worksheet = (source as RefereeInput).r1;
    for (const key of ['depotDamage','alliedDraw','reforgerEvents']) add('event','R1 返德者',worksheet?.[key],'eventId');
  }
  const counts = new Map<string,number>();
  for (const {id} of events) counts.set(id,1+(counts.get(id) ?? 0));
  const seen = new Set<string>();
  for (const event of events) {
    if (counts.get(event.id)! > 1) event.id = `${event.lane}:${event.id}`;
    if (seen.has(event.id)) throw new RuntimeError('INVALID_RUNTIME_INPUT','事件编号重复，无法唯一确定重裁范围');
    seen.add(event.id);
  }
  return events;
}

export function reviewEvents(input: RefereeInput | TrialResult): Array<{id:string;label:string}> {
  return indexEvents(input).map(({id,label}) => ({id,label}));
}

function changedDice(eventId: string): never {
  throw new RuntimeError('ORIGINAL_DICE_MISMATCH','重裁必须保留已封存的原骰与用途',{eventId});
}

// Retain all inputs outside the selected rows, including array order, rules,
// free-standing rulings, the air situation and private GM fields.
function masked(input: RefereeInput, selected: Set<string>) {
  const copy = structuredClone(input);
  const events = indexEvents(copy);
  for (const {id,lane,data} of events) {
    if (!selected.has(id)) continue;
    for (const field of Object.keys(data)) delete data[field];
    Object.assign(data,{id,lane});
  }
  return copy;
}

export function checkReplay(previous: RefereeInput, next: RefereeInput, scope: Scope, eventIds: string[]): void {
  if (previous.turn !== next.turn || previous.targetTurn !== next.targetTurn ||
      previous.rulesVersion !== next.rulesVersion || previous.rulesDigest !== next.rulesDigest ||
      previous.synthetic !== next.synthetic || !same(previous.rules,next.rules)) {
    reject('重裁时窗和规则必须与原候选一致');
  }
  const selected = new Set(eventIds);
  if (previous.rulesVersion === 'R2' && scope === 'local') {
    if (!selected.size || selected.size !== eventIds.length) reject('局部重裁须明确选择唯一事件');
    const outside = (input: RefereeInput) => ({ ...input,
      r2Adjudications: (input.r2Adjudications ?? []).filter(row => !selected.has(row.eventId)) });
    if (!same(outside(previous), outside(next))) reject('局部重裁修改了未选事件或全局输入');
    return;
  }
  const oldEvents = new Map(indexEvents(previous).map(e=>[e.id,e]));
  const newEvents = new Map(indexEvents(next).map(e=>[e.id,e]));
  // A different dicePurpose would produce a different persistent key even if
  // the original roll was supplied verbatim. Do not let a revision re-key it.
  for (const [id,prior] of oldEvents) {
    const current = newEvents.get(id);
    if (!current || prior.lane !== current.lane) continue;
    const dice = (row: Row, input: RefereeInput) => {
      const payload = object(row.payload) ? row.payload : {};
      const roll = row.dice ?? payload.dice ?? input.dice?.[id];
      return [roll, roll === undefined ? undefined : row.dicePurpose ?? payload.dicePurpose ?? row.type,
        row.attackerDice, row.defenderDice];
    };
    if (!same(dice(prior.data,previous),dice(current.data,next))) changedDice(id);
  }
  if (scope === 'full') return;
  if (scope !== 'local' || !selected.size || selected.size !== eventIds.length || eventIds.some(id=>!oldEvents.has(id))) {
    throw new RuntimeError('INVALID_RUNTIME_INPUT','局部重裁须选择原候选内的事件，编号不能为空或重复');
  }
  for (const id of selected) {
    const before = oldEvents.get(id)!;
    const after = newEvents.get(id);
    if (!after || before.lane !== after.lane) reject('局部重裁须保留事件编号及所属阶段',id);
    if (before.data.phase !== after!.data.phase) reject('局部重裁不得移动事件所属阶段',id);
  }
  if (!same(masked(previous,selected),masked(next,selected))) reject('局部重裁修改了未选事件或全局输入，请扩大选择范围或使用整轮重裁');
}

function rolled(result: TrialResult) {
  const rolls = new Map<string, {id:string; dice:number[]}>();
  const dice = [...(result.r1?.dice ?? []), ...(result.r1?.events ?? []).map(e=>e.dice),
    ...Object.values(result.phases[0]?.outcome.superiorityDice ?? {}),
    ...(result.phases[1]?.outcome.engagements ?? []).map(e=>e.dice)];
  for (const d of dice) {
    if (!d) continue;
    const key = JSON.stringify([d.eventId,d.purpose]);
    if (rolls.has(key) && !same(rolls.get(key)!.dice,d.dice)) changedDice(d.eventId);
    rolls.set(key,{id:d.eventId,dice:d.dice});
  }
  return rolls;
}

// Changes to one action can affect later events that explicitly depend on it
// or consume the same balance. Keep earlier and unrelated outputs locked.
function resources(row: Row) {
  const keys = new Set<string>();
  function add(prefix: string, value: unknown) {
    for (const v of Array.isArray(value) ? value : [value]) if (typeof v === 'string' && v) keys.add(`${prefix}:${v}`);
  }
  function scan(data: Row) {
    for (const key of ['unitId','unitIds','attackerUnit','defenderUnit','receivingNodeId']) add('unit',data[key]);
    for (const key of ['shareId','shareIds']) add('share',data[key]);
    for (const key of ['baseId','airbaseId','targetAirbaseId']) add('base',data[key]);
    for (const key of ['depotId','targetDepotId']) add('depot',data[key]);
    for (const key of ['resourceRefs','sourceAccount','poolId','taskId','bridgeId','cardId']) add(key,data[key]);
    if (data.targetKind === 'unit') add('unit',data.targetId);
  }
  scan(row);
  if (object(row.payload)) scan(row.payload);
  for (const entries of [row.participants,row.effects,row.combatants]) if (Array.isArray(entries)) entries.filter(object).forEach(scan);
  return keys;
}

function downstream(previous: TrialResult, next: TrialResult, eventIds: string[], events: Event[]) {
  const affected = new Set(eventIds);
  const dependencies = [previous.r1?.replay?.dependencies, next.r1?.replay?.dependencies];
  const times = new Map<string,number>();
  const rows = events.map(({id,data}) => ({id, keys:resources(data),
    time:Number(data.effectiveHour ?? data.startHour ?? data.windowStartHour ?? previous.openingHour),
    refs:[data.parentEventId,data.targetEventId,...(Array.isArray(data.dependencies) ? data.dependencies : [])]}));
  let changed = true;
  while (changed) {
    changed = false;
    for (const {id,keys,time,refs} of rows) {
      if (!affected.has(id)) {
        if (!refs.some(ref=>typeof ref==='string' && affected.has(ref)) &&
            !dependencies.some(dep=>Object.hasOwn(dep ?? {},id) && dep?.[id]?.some(k=>affected.has(k))) &&
            ![...keys].some(key=>time >= (times.get(key) ?? Infinity))) continue;
        affected.add(id);
        changed = true;
      }
      for (const key of keys) if (time < (times.get(key) ?? Infinity)) {
        times.set(key,time);
        changed = true;
      }
    }
  }
  return affected;
}

export function checkReplayResult(previous: TrialResult, next: TrialResult, scope: Scope, eventIds: string[]): void {
  for (const key of ['campaignId','openingHour','closingHour','openingDigest','ordersDigest','reconDigest','rulesVersion','rulesDigest'] as const) {
    if (previous[key] !== next[key]) reject('重裁必须从同一期初、原令和侦察结果重新试算');
  }
  const beforeDice = rolled(previous), afterDice = rolled(next);
  for (const [key,old] of beforeDice) {
    const current = afterDice.get(key);
    if (current && !same(old.dice,current.dice)) changedDice(old.id);
  }
  if (scope === 'full') return;
  const before = indexEvents(previous), after = indexEvents(next);
  const affected = downstream(previous,next,eventIds,[...before,...after]);
  for (const [key,old] of beforeDice) if (!afterDice.has(key) && !affected.has(old.id)) changedDice(old.id);
  for (const [key,current] of afterDice) if (!beforeDice.has(key) && !affected.has(current.id)) changedDice(current.id);
  const oldById = new Map(before.map(e=>[e.id,e]));
  const newById = new Map(after.map(e=>[e.id,e]));
  for (const id of new Set([...oldById.keys(),...newById.keys()])) {
    if (!affected.has(id) && !same(oldById.get(id),newById.get(id))) reject('局部重裁改变了无关事件的结果，请复核依赖关系',id);
  }
}
