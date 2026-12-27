import type { R2TrialSummary } from '../simulation/r2-ground-phase.js';
import { groundBattleMap, groundFrontView } from '../simulation/r2-ground-fronts.js';

/** 只使用接战时已发生的位移。战后发生撤退时，不能用撤退终点补开战坐标。 */
export function battleReviews(summary?: R2TrialSummary, orders?: import('../orders/types.js').FrozenOrders, publishedFacts=Boolean(orders)) {
  const reviews = new Map<string, ReturnType<typeof review>>();
  if (summary) for (const event of summary.engagements) reviews.set(event.contest, review(summary, event, orders, publishedFacts));
  return reviews;
}

/** 仅主持复盘显示没有掷骰的面；去除同面重复调度切片。 */
export function unopposedFronts(summary:R2TrialSummary) {
  const seen=new Set(summary.engagements.map(e=>e.fire.ground?.face.id));
  const scale=6371*Math.PI/180;
  return (summary.coverage??[]).flatMap(row=>row.faces.flatMap(face=>{
    if(seen.has(face.id)) return [];
    const reasons=face.pairs.map(p=>row.notes[JSON.stringify([p.red,p.blue])]);
    const reason=row.notes[face.id]??reasons.find(r=>r && !['ALREADY_SETTLED','ALREADY_BOOKED'].includes(r));
    if(!reason) return [];
    seen.add(face.id);
    return [{id:face.id,reason,second:row.second,front:groundFrontView(row,face),
      site:{name:'未交火接触面',lon:face.point.x/(scale*Math.cos(row.latitude*Math.PI/180)),lat:face.point.y/scale}}];
  }));
}

function review(summary: R2TrialSummary, event: R2TrialSummary['engagements'][number], orders: import('../orders/types.js').FrozenOrders | undefined, publishedFacts:boolean) {
  const { a, b } = event.effects.motion;
  const second = event.contact.fromSecond;
  const points = event.strengths?.slice(0,2).map(row=>row.position) ?? [a, b].flatMap(side => {
    const last = summary.movement.filter(row => row.deploymentId === side.deploymentId && row.toSecond <= second).at(-1);
    const point = last?.to ?? (!side.legs?.length ? side.position : undefined);
    return point ? [point] : [];
  });
  const ground=publishedFacts ? event.fire.ground : undefined;
  const scale=6371*Math.PI/180;
  const snapshot=ground && summary.coverage?.find(row=>row.batch===ground.batch && row.contests.includes(event.contest));
  const map=ground && snapshot && groundBattleMap(snapshot,ground);
  const site = ground ? map?.site ?? { name:'战斗面代表点', lon:ground.face.point.x/(scale*Math.cos(ground.latitude*Math.PI/180)), lat:ground.face.point.y/scale } : points.length ? {
    name: event.strengths ? '接战双方位置中点' : '接战位置（估算）',
    lon: points.reduce((sum, p) => sum + p.lon, 0) / points.length,
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
  } : undefined;
  return {
    ...(site ? { site } : {}),
    review: {
      outcome: event.effects.outcome, weights: event.dice.table.weights, cells: event.dice.table.cells,
      ...(publishedFacts ? {
        ...(map ? {front:map.front} : {}),
        ...(event.duration ? {duration:{continued:event.fire.series!==event.contest,seconds:event.duration.seconds,
          cumulative:event.duration.cumulative,factor:event.duration.factor}} : {}),
        mergedFrom:ground?.mergedFrom, distance: event.distance, series:event.fire.series, scene: event.scene, mechanisms: event.sceneEvidence, intensity: event.intensity.level,
        ruling: event.dice.ruling?.mode, rulingBasis: event.dice.ruling?.basis, originalWeights: event.weightSelection?.rules,
        forces: event.commitments.map((entry, index) => {
          const id = entry.scope.deploymentId;
          const action = summary.actions.find(row=>row.deploymentId===id && row.encounters.includes(event.contest));
          const order = action && orders?.decisions[action.seat]?.actions?.find(a=>a.actionId===action.actionId);
          const binding = order?.parameters?.tacticBinding as {preset?:string;card?:unknown} | undefined;
          const motion = [a,b,...(event.effects.reinforcementMotion ?? [])].find(m=>m.deploymentId===id);
          const pools = event.lossInputs.filter(p=>p.deploymentId===id);
          const nodes = new Set(pools.flatMap(p=>p.sourceNodeIds));
          const losses = event.losses.filter(l=>l.whole && nodes.has(l.nodeId));
          return { id, party: event.participants?.find(p=>p.deploymentId===id)?.side ?? (id===a.deploymentId?'a':'b'),
            from: entry.scope.fromSecond, to: entry.scope.toSecond, base:entry.base, result:entry.result,
            ...(ground ? { matchup:ground.matchups.find(m=>m.deploymentId===id) } : {}),
            strength:event.strengths?.[index], shares:entry.exposedShares, reserved:entry.reservedSeconds,
            execution:action?.status, reason:action?.reason, order:order?.type, tactic: binding?.preset ?? (binding?.card?'custom':order?'balanced':'未记录'), fallback:entry.fallback,
            status:motion?.status, mode:motion?.mode, stock:entry.stock,
            consumed:event.supply.engagement[index]?.map(({item,consumed})=>({item,consumed})),
            personnel:losses.filter(l=>!l.equipmentId).reduce((n,l)=>n+l.whole,0),
            equipment:losses.filter(l=>l.equipmentId).reduce((n,l)=>n+l.whole,0) };
        }),
      } : {}),
      roll: event.dice.roll, participants: event.participants?.map(p => p.deploymentId),
      organization: [a, b].map(({ organization: { before, after } }) => ({ before, after })),
      losses: event.losses.filter(item => item.whole).map(({ nodeId, equipmentId, whole }) => ({ nodeId, equipmentId, whole })),
    },
  };
}
