import {computeContactEvents} from '../dist/src/simulation/r1-contacts.js';
import {haversineKm} from '../dist/src/intelligence/contact.js';

// Reproduce this campaign's original GM march estimates. Reject a different
// route model instead of inferring an entire track from its last position.
const km=(a,b)=>111.2*Math.hypot(a.lat-b.lat,(a.lon-b.lon)*Math.cos((a.lat+b.lat)*Math.PI/360));
export function replayContacts(state,orders,input,closing=[]) {
  const {turn:startHour,targetTurn:endHour,ground,air}=input;
  const {via}=JSON.parse(input.privateGuidance);
  const moves=new Map(ground.movements.map(m=>[m.unitId,m]));
  const actions=new Map();
  for(const order of orders) for(const a of order.actions??[]) if(a.type==='move') {
    for(const id of a.unitIds) actions.set(id,{a,t:order.seat.split(':')[1]});
  }
  const tracks=[];
  for(const u of Object.values(state.units).filter(u=>u.personnel>0)) {
    const m=moves.get(u.id),segments=[];
    let p=u.location,h=startHour;
    const append=(to,time)=>{
      if(time>h)segments.push({from:p,to,startSecond:h*3600,endSecond:time*3600,stationary:p===to});
      p=to;h=time;
    };
    if(m){
      const {a,t}=actions.get(u.id),q=a.destination,mid=via[u.id.slice(3)],sup=air.adjudication.superiority[t];
      const v=mid?{lon:mid[0],lat:mid[1]}:{lon:q.lon,lat:p.lat};
      const speed=({fulda:12,hq:25,northag:25,south:10})[t]*(sup&&sup!==u.side&&sup!=='contested'?.85:1)/1.15;
      append(p,Math.min(m.endHour,a.startHour+.5));
      for(const b of [v,q]){
        if(h>=m.endHour)break;
        const arrival=h+km(p,b)/speed;
        if(arrival>m.endHour){
          const f=(m.endHour-h)/(arrival-h);
          append({lon:p.lon+(b.lon-p.lon)*f,lat:p.lat+(b.lat-p.lat)*f},m.endHour);
        }else append(b,arrival);
      }
      if(!(km(p,m.to)<.001))throw Error('REPLAY_ENDPOINT_MISMATCH');
    }
    append(p,endHour);
    tracks.push({unitId:u.id,side:u.side,segments,corridor:ground.closingCorridors?.[u.id]});
  }
  const events=computeContactEvents(tracks,{startHour,endHour});
  for(const c of closing){
    if(!events.some(e=>e.red===c.red&&e.blue===c.blue&&e.endHour>=c.atHour-1e-7)){
      events.push({...c,eventId:`snapshot:${c.red}:${c.blue}`,startHour:c.atHour,endHour:c.atHour,minDistanceKm:c.distanceKm});
    }
  }
  return events;
}

export function scoutChecks(result,radius=3){
  const scouts=[];
  for(const task of result.tasks){
    if(task.method!=='ground-recon'||!task.executions.length)continue;
    for(const e of task.executions)for(const area of task.actualCoverage){
      if(area.kind!=='point')throw Error('REVIEW_NON_POINT_SCOUTS');
      scouts.push({side:task.side,point:area.point,start:e.startHour,end:e.endHour});
    }
  }
  const pairs=[];
  for(const a of scouts.filter(x=>x.side==='red'))for(const b of scouts.filter(x=>x.side==='blue')){
    const start=Math.max(a.start,b.start),end=Math.min(a.end,b.end);
    if(start>=end)continue;
    const distance=haversineKm(a.point,b.point);
    pairs.push({start,end,distance,overlap:distance<=2*radius});
  }
  return pairs;
}

export function requireReview(events,engagements,rulings={}){
  for(const event of events){
    const decision=rulings[event.eventId];
    const battle=engagements.find(b=>b.id===decision?.battleId&&
      ((b.attackerUnit===event.red&&b.defenderUnit===event.blue)||(b.attackerUnit===event.blue&&b.defenderUnit===event.red))&&
      b.startHour<=event.endHour&&b.endHour>=event.startHour);
    if(!decision?.reason?.trim()||!['no-fire','fire'].includes(decision.outcome)||
        (decision.outcome==='fire'&&!battle))throw Error('CONTACT_REVIEW_REQUIRED');
  }
}

// Called before signing the campaign's manual trials. Only review material
// bound into the referee input may resolve an encounter.
export function checkTrial(service,trial,state,orders,input){
  const stored=service.store.readTrial(input.turn,trial.trialId);
  const outcome=stored.result.phases[1].outcome;
  const events=replayContacts(state,orders,input,outcome.contactCandidates);
  requireReview(events,input.ground.engagements,JSON.parse(input.privateGuidance).reviews);
}
