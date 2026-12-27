const $=id=>document.getElementById(id);
function add(root,tag,text,click){
  const el=document.createElement(tag);el.textContent=text;
  if(click)el.onclick=click;
  root.append(el);return el;
}
const clock=h=>{
  const s=Math.round(h*3600), pad=v=>String(v).padStart(2,'0');
  return `H+${Math.floor(s/3600)}:${pad(Math.floor(s/60)%60)}:${pad(s%60)}`;
};
const keyOf=n=>n.nodeId ?? n.reconRef ?? n.digest ?? `${n.kind}:${n.openingHour}:${n.hour}`;
const eventKey=e=>JSON.stringify([e.contact?'contact':e.strike?'strike':'battle',e.id,e.startHour,e.endHour]);

// 只取已有的轨迹端点和实投快照；其余单位保留明确标示的期初底图。
export function eventMap(opening,node,event){
  if(!opening || !event) return node;
  const at=Math.round(event.startHour*3600), points=new Map();
  for(const m of node.trace?.tracks??[]){
    if(m.fromSecond===at) points.set(m.deploymentId,m.from);
    if(m.toSecond===at) points.set(m.deploymentId,m.to);
  }
  for(const f of event.review?.forces??[]) if(f.strength?.position) points.set(f.id,f.strength.position);
  if(event.movement && event.site) points.set(event.unitId,event.site);
  const units=opening.state.units.map(u=>points.has(u.id)?{...u,location:points.get(u.id)}:u);
  return {...opening,state:{...opening.state,units}};
}

async function read(params,signal){
  const response=await fetch('/api/gm-timeline?'+new URLSearchParams(params),{
    cache:'no-store',signal,headers:{'X-Fulda-Workbench':'local'}});
  if([401,403].includes(response.status)){
    document.body.replaceChildren(response.status===401?'会话已失效，请刷新重新登录。':'当前身份无权查看，请刷新核对任职。');
    throw Error('查看授权已失效');
  }
  if(response.status===409) throw Error('工作版本已变化，请刷新时间线');
  if(!response.ok)throw Error(params.key?'资料缺失或摘要不符，未加载盘面':'时间线查看服务不可用，请核对前后端版本');
  return response.json();
}

function evidence(box,node,entries){
  const candidate=node.kind==='candidate',v=node.state.victory;
  if(node.state.controlUnavailable)add(box,'p','锁定规则资料缺失，城市控制依据不可用');
  if(candidate || v || node.state.cityControl){
    const cities=node.state.cityControl??[];
    const side={blue:'蓝方',red:'红方',draw:'平局'};
    add(box,'strong',`${candidate?'候选推算 · 不计入正式战果':'正式结果'} · ${v?`${side[v.winner]}${v.winner==='draw'?'':'胜'} H+${v.hour} ${(v.cities??[]).join('、')}`:'未达终局'}`);
    for(const {city,present} of cities){
      const control=new Set(present.map(p=>p.side));
      add(box,'p',`${city.id} · ${control.size>1?'争夺':control.size?side[present[0].side]+'控制':'无人维持'}　${present.map(p=>p.id).join('、')}`);
    }
  }
  const changes=node.changesFromPrevious;
  if(candidate)add(box,'p',`期初 H+${node.openingHour} → 候选轮末 ${node.label} · 锁定规则 ${node.rules}`);
  if(changes && changes.lossEvidence!=='correction'){
    const losses=changes.losses;
    add(box,'p',`${candidate?'候选':'本轮'}损失 ${losses.reduce((s,l)=>s+l.personnelDelta,0)} 人 · ${changes.lossEvidence==='events'?'按事件核销':'仅有轮末核销或估算'}，详见回合简报`);
  }
  if(!entries)return;
  for(const d of entries){
    const row=add(box,'details','');
    add(row,'summary',`${d.seat} · 冻结原令 ${d.version?'v'+d.version:''} → 执行`);
    add(row,'p',d.text??d.kind);
    for(const a of d.actions??[]){
      const execution=a.execution?.map(r=>`${r.deploymentId??''} ${r.status} ${r.reason??''} ${(r.encounters??[]).join('、')}`).join('；');
      add(row,'p',`${a.actionId} · ${a.type} ${a.target??''} → ${execution||'未记录'}`);
    }
  }
}

export function installGMReview(data,render,battles,move){
  const dialog=$('branch-desk'),track=$('timeline'),root=$('gm-review');
  const access=data.capabilities, role=access?.role??'正式复盘';
  const identity=add($('gm-status'),'b',role+(access?.readOnly?' · 只读':''));
  const selectionKey=()=>entry?.key??keyOf(node);
  const selected=add($('gm-status'),'span',''),notice=add($('gm-status'),'span','');
  $('gm-status').hidden=false;
  let node,entry,event,orders,entries=[],version=data.progress?.version,detail,index,point,following=true,latest=data.progress,snapshot;
  const formal=()=>entry?data.nodes.find(n=>n.nodeId===entry.opening):data.nodes.findLast(n=>n.kind!=='recon'&&n.hour===node?.trace?.from);
  function message(text=''){notice.textContent=text;}
  function sync(){
    const key=selectionKey();
    const status=entry ? `${entry.title} ${entry.trial??''}` : `${node.label} · ${{recon:'侦察已发布',opening:'开局',commit:'正式发布',correction:'同刻更正'}[node.kind]}`;
    selected.textContent=`正式 H+${latest?.hour??data.currentHour}　选中 ${event?clock(event.startHour)+' · ':''}${status}`;
    if(event)selected.textContent+=` · ${event.review?.front?'接战快照':event.site?'仅定位':'位置未记录'}，底图 ${formal()?.label??'未记录'}`;
    for(const button of document.querySelectorAll('[data-review-key]')){
      const active=button.dataset.reviewKey===key && !event;
      button.setAttribute('aria-pressed',String(active));button.classList.toggle('active',active);
      if(track.contains(button)){
        button.setAttribute('aria-current',active?'step':'false');
        if(active)button.scrollIntoView({block:'nearest',inline:'nearest'});
      }
    }
    for(const b of track.querySelectorAll('[data-hour]'))if(entry||event){b.classList.remove('active');b.setAttribute('aria-current','false')}
    $('gm-event')?.remove();
    if(event){
      const b=add(track,'button',clock(event.startHour)+' · '+(event.movement?'机动':'接战'),()=>{if(!dialog.open)$('branch-toggle').click()});
      b.id='gm-event';b.className='active';b.setAttribute('aria-current','step');b.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    const virtual=!!(entry||event||node.kind==='recon');
    dialog.classList.toggle('gm-virtual',virtual);
    if(virtual)$('latest').hidden=false;
    if(!access?.manage)$('tl-official').textContent=`${identity.textContent} · 正式 H+${latest?.hour??data.currentHour}`;
    document.querySelector('.track').hidden=track.childElementCount<2;
    const active=track.querySelector('.active');
    $('prev').disabled=!active?.previousElementSibling;
    $('next').disabled=!active?.nextElementSibling;
  }
  function reveal(){
    for(const lane of root.querySelectorAll('.gm-lane')){
      const active=lane.querySelector('[aria-pressed=true]');
      const target=active??lane.querySelector('[data-kind]:last-child');
      if(target)lane.scrollLeft=target.offsetLeft-lane.offsetLeft-(lane.clientWidth-target.offsetWidth)/2;
    }
  }
  $('branch-toggle').addEventListener('click',()=>requestAnimationFrame(reveal));
  function draw(){
    root.replaceChildren();
    const lane=label=>{const row=add(root,'div','');row.className='gm-lane';add(row,'b',label);return row};
    const line=lane('正式线');
    data.nodes.forEach((n,i)=>{
      const b=add(line,'button',n.label+(n.kind==='recon'?' 侦察':n.kind==='opening'?' 开局':''),()=>{
        render(i);if(n.kind==='recon')dialog.close();
      });
      b.dataset.reviewKey=keyOf(n);
    });
    for(const opening of new Set(entries.map(e=>e.opening))){
      const group=entries.filter(e=>e.opening===opening);
      const base=data.nodes.find(n=>n.nodeId===opening);
      if(!base)continue;
      const row=lane(`H+${base.hour} 起`);
      for(const e of group){
        const b=add(row,'button',e.title,()=>choose(e));
        b.dataset.reviewKey=e.key;b.dataset.kind=e.kind;
        if(e.trial)add(b,'small',e.trial);
        if(e.at)b.title=`现实时间 ${e.at}`;
      }
    }
    if(node?.trace){
      const events=battles.events.map(e=>({e,key:eventKey(e),title:e.strike?'空袭':e.contact?'未交火':e.review?.mergedFrom?.length?'合并':e.review?.duration?.continued?'复战':'交战'}));
      const seen=new Set();
      for(const m of node.trace.moves){
        const key=JSON.stringify(['move',m.unitId,m.startHour,m.endHour,m.position]);
        if(seen.has(key))continue;seen.add(key);
        events.push({key,title:'机动',e:{...m,startHour:m.endHour,site:m.position,movement:true}});
      }
      if(events.length){
        const row=lane(entry?'试算内':'轮内事件');
        for(const {e,key,title} of events.sort((a,b)=>a.e.startHour-b.e.startHour)){
          const b=add(row,'button',`${clock(e.startHour)} ${title}`,()=>{
            dialog.close();
            if(e.movement){battles.update(node);focus(e,key);move(e)}else battles.show(e);
          });
          b.dataset.event=JSON.stringify([selectionKey(),key]);b.setAttribute('aria-pressed',String(point===key));
          add(b,'small',e.id??e.unitId);
        }
      }
    }
    const box=add(root,'section','');box.id='gm-evidence';
    if(entry)add(box,'p',`${entry.title} ${entry.trial??''} ${entry.at?' · 现实时间 '+entry.at:''} ${entry.note??''}`);
    if(entry?.linked)add(box,'button','转到对应正式战果',()=>choose(entry));
    if(node){
      evidence(box,node,orders);
      if(!orders && access?.privateOrders && node.kind==='commit')add(box,'button','核对冻结原令与执行',()=>loadOrders(node.nodeId));
      sync();
      if(dialog.open)reveal();
    }
  }
  async function loadOrders(key){
    detail?.abort();const request=detail=new AbortController();
    try{
      const result=await read({key,version},request.signal);
      if(!request.signal.aborted){orders=result.orders;draw()}
    }catch(e){if(!request.signal.aborted)message(e.message)}
  }
  async function choose(e){
    if(e.linked){
      const target=data.nodes.findIndex(n=>n.nodeId===e.linked);
      if(target<0)location.reload();else render(target);return;
    }
    const i=data.nodes.findIndex(n=>n.nodeId===e.opening);if(i<0)return;
    detail?.abort();const request=detail=new AbortController();
    message('正在核对…');
    try{
      const result=await read({key:e.key,version},request.signal);
      if(request.signal.aborted)return;
      const virtual=result.node??{...data.nodes[i],nodeId:undefined,kind:'progress',trace:null,changesFromPrevious:null,openingHour:data.nodes[i].hour};
      render(i,{virtual,entry:e,orders:result.orders});
      if(!dialog.open)$('branch-toggle').click();
    }catch(err){if(!request.signal.aborted)message(err.message)}
  }
  function focus(e,key){
    if(!node)return;
    event=e;point=e?(key??eventKey(e)):undefined;
    snapshot=e?eventMap(formal(),node,e):undefined;
    if(e)following=false;
    for(const b of root.querySelectorAll('[data-event]'))b.setAttribute('aria-pressed',String(JSON.stringify([selectionKey(),point])===b.dataset.event));
    if(!e && !entry){
      const button=track.querySelectorAll('[data-hour]')[data.nodes.indexOf(node)];
      button.classList.add('active');button.setAttribute('aria-current','step');
    }
    sync();
  }
  async function refresh(next=latest){
    if(!access)return;
    index?.abort();const request=index=new AbortController();
    try{
      const list=[];let cursor=0;
      do {
        const page=await read({version:next.version,cursor},request.signal);
        list.push(...page.entries);cursor=page.next;
      }while(cursor);
      if(request.signal.aborted)return;
      if(version!==next.version){detail?.abort();message()}
      latest=next;version=next.version;entries=list;
      if(entry)entry=list.find(e=>e.key===entry.key)??entry;
      for(const b of track.querySelectorAll('[data-review-key]'))b.remove();
      for(const e of entries.filter(e=>data.nodes.some(n=>n.nodeId===e.opening) && (!e.linked||e===entry) && (e.kind!=='progress'||e===entry))){
        const b=add(track,'button',e.title,()=>choose(e));b.dataset.reviewKey=e.key;
        if(e.trial)add(b,'small',e.trial);
        if($('timeline-pending'))track.insertBefore(b,$('timeline-pending'));
      }
      draw();
    }catch(e){if(!request.signal.aborted)message(e.message)}
  }
  return {refresh,focus,get following(){return following},get target(){return node?.nodeId},
    get mapNode(){return snapshot??node},
    select(n,options){
      detail?.abort();message();node=n;snapshot=event=point=undefined;entry=options.entry;orders=options.orders;
      dialog.dispatchEvent(new Event('gm-node'));
      following=!!options.follow || n===data.nodes.at(-1);
      for(const b of track.querySelectorAll('[data-progress]'))b.remove();
      if(entry?.kind==='progress'){
        const b=add(track,'button',entry.title,()=>$('branch-toggle').click());b.dataset.reviewKey=entry.key;b.dataset.progress='';
      }
      draw();
    }};
}
