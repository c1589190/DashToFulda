import { frontLegend } from './battle-front.js';
const names=['攻方大胜','攻方小胜','僵持','守方小胜','守方大胜'];
const outcomes=['a-decisive','a-limited','draw','b-limited','b-decisive'];
const tactics={balanced:'均衡',preserve:'保全','hold-position':'坚守','fire-cover':'火力掩护','anti-armor-ambush':'反装甲伏击','armor-first':'装甲优先','infantry-first':'步兵优先',breakthrough:'突破',custom:'自定义'};
const time=s=>`H+${Math.floor(s/3600)}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
const num=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});
function add(parent,tag,text,cls='') {
  const el=document.createElement(tag);el.textContent=text;el.className=cls;parent.append(el);return el;
}
async function request(input){
  const res=await fetch('/api/interactive-dice',{method:input?'POST':'GET',cache:'no-store',
    headers:{'x-fulda-workbench':'local','content-type':'application/json'},
    body:input?JSON.stringify({...input,operationId:crypto.randomUUID()}):undefined});
  const data=await res.json();if(!res.ok)throw Error(data.errorCode);return data;
}
function scene(root,event){
  const d=event.distance;
  if(event.front) {
    const front=event.map?.front;
    const kind=front?.meleeLossMultiplier!==undefined ? `白刃战 · 双方战损预算 ×${front.meleeLossMultiplier}` : front?.lines?'中点线':'接触边';
    add(root,'p',`战斗面 ${event.front.segment+1}/${event.front.segments} · ${kind} · ${event.front.length.toFixed(3)} km · 同批投入已锁定`,'d-time');
  }
  const terrain={plain:'平原',forest:'森林',river:'河流',city:'城市',mountain:'山地'};
  add(root,'p',`${time(event.fromSecond)} — ${time(event.toSecond)} · ${terrain[event.scene]??event.scene}${d?` · ${d.km.toFixed(3)} km · 距离烈度 ${(100*d.intensity).toFixed(1)}%`:''}`,'d-time');
  const pair=add(root,'div','','d-pair');
  for(const [i,party] of ['a','b'].entries()){
    const forces=event.forces.filter(f=>f.party===party),red=forces[0].side==='red';
    const card=add(pair,'section','',red?'d-red':'d-blue');
    add(card,'strong',`${i?'守':'攻'}方 · ${red?'红':'蓝'}方`);
    add(card,'b',num(event.weights[i]));add(card,'small','有效权重');
    for(const f of forces){const unit=add(card,'div',f.name);unit.title=f.name;
      add(card,'small',`${tactics[f.tactic]??f.tactic} · 投入 ${num(f.shares)} 份`);}
  }
}
function table(root,cells){
  const list=add(root,'div','','d-table'); let start=1;
  return cells.map((n,i)=>{
    const end=start+n-1;
    const row=add(list,'div','','d-row');add(row,'span',names[i]);
    add(row,'b',n?`${String(start).padStart(2,'0')} – ${String(end).padStart(2,'0')}`:'—');
    const bar=add(row,'div','');add(bar,'i','').style.width=`${n}%`;
    add(row,'span',`${n}%`);start+=n;return {row,end};
  });
}
// 试算提示只链接主持待骰窗，不赋予正式节点 ID 或可分叉的时刻。
function pendingLinks(toggle,open,hide){
  const timeline=document.querySelector('#timeline'), track=timeline.closest('.track');
  const branch=document.querySelector('#branch-desk'), title=document.title;
  const step=document.createElement('button'), link=document.createElement('button');
  step.id='timeline-pending';link.id='tl-pending';
  for(const button of [step,link,toggle]){
    button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','dice-desk');
    button.onclick=()=>{if(branch.open)branch.close();open();};
  }
  document.querySelector('#branch-toggle').addEventListener('click',hide);
  track.addEventListener('click',e=>{if(!step.contains(e.target))hide();});
  return event=>{
    if(!event){
      step.remove();link.remove();document.title=title;
      document.querySelector('#intel-toggle').before(toggle);
    }else{
      const start=time(event.fromSecond).replace(/:00$/,'');
      const label=`试算 ${start} · 待掷骰`;
      step.textContent=link.textContent=toggle.textContent=label;
      document.title=`${label} · ${title}`;
      document.querySelector('#latest').before(toggle);
      document.querySelector('#tl-official').after(link);
      timeline.append(step);
    }
    track.hidden=timeline.childElementCount<2;
    if(event)step.scrollIntoView({block:'nearest',inline:'nearest'});
  };
}
export function installDice(locate,unitName,following=()=>true){
  const toggle=document.createElement('button');toggle.id='dice-toggle';toggle.textContent='战斗判定';
  document.querySelector('#intel-toggle').before(toggle);
  const desk=add(document.body,'dialog','');desk.id='dice-desk';desk.setAttribute('aria-label','战斗判定');
  const heading=add(desk,'div','','d-heading');const title=add(heading,'strong','交互式 RD100');
  const close=add(heading,'button','收起');close.onclick=()=>desk.close();
  const main=add(desk,'div','','d-main'), actions=add(desk,'div','','d-actions');
  const message=add(desk,'p','','d-message');message.role='status';
  let state,busy=false,loading=false,key,seen,epoch=0;
  function show(){if(!desk.open)desk.show(); if(state?.pending)locate(state.pending,desk);}
  const links=pendingLinks(toggle,()=>{show();void refresh();},()=>{if(state?.pending)desk.close();});
  desk.onclose=()=>{if(!desk.open && state?.pending)locate(null);};
  async function send(input){
    if(busy)return;
    busy=true;++epoch;main.inert=actions.inert=true;desk.classList.add('d-busy');
    message.textContent=input.action==='publish'?'正在审签复算并提交，请稍候…':input.action==='submit'?'正在核销战损、继续推演，请稍候…':'正在保存…';
    try{
      const next=await request({...input,openingHour:state.openingHour});
      if(input.action==='publish'){location.reload();return;}
      update(next);show();
    }catch(err){message.textContent=`提交未确认（${err.message}），请刷新核对当前事件。`;key=null;}
    finally{main.inert=actions.inert=false;desk.classList.remove('d-busy');busy=false;}
  }
  function update(data){
    const next=JSON.stringify([data.hour,data.openingHour,data.phase,data.enabled,data.configurable,data.pending?.eventId,data.completed?.digest]);
    if(next===key)return;
    const event=data.pending;
    if(state?.pending && !event)locate(null);
    key=next;state=data;
    main.replaceChildren();actions.replaceChildren();main.scrollTop=0;message.textContent='';
    desk.classList.toggle('with-front',!!event?.map);
    toggle.classList.toggle('active',!!event);
    links(event);
    if(!event)toggle.textContent=data.completed?.needsRuling?'待裁定':data.completed?'待审签':'战斗判定';
    title.textContent=event?`试算 ${time(event.fromSecond)} · 第 ${event.number} 骰`:'交互式 RD100';
    if(data.branch){
      const mode=document.querySelector('#mode');mode.dataset.liveBranch=data.branch;mode.textContent=`试验分支 · ${data.branch}`;
      add(main,'small',`试验分支 ${data.branch} · 正式线不变`);
    }
    if(data.results.length){
      const history=add(main,'details','','d-results'),last=data.results.at(-1);
      const label=r=>`第 ${r.number} 骰 · ${r.mode==='manual'?'手动':'自动'} ${r.roll} → ${names[outcomes.indexOf(r.outcome)]}`;
      add(history,'summary',label(last)+' · 查看核销');
      for(const r of [...data.results].reverse()){
        add(history,'b',label(r));add(history,'div',r.pendingLoss?'战损待本节点总结算':`双方损失 ${r.personnel} 人 · 装备 ${r.equipment} 件`);
        add(history,'small',`主战组织度 ${r.organization.map(([a,b],i)=>`${i?'守':'攻'} ${num(a)} → ${num(b)}`).join(' / ')}`);
      }
    }
    if(event){
      scene(main,event);
      if(event.map){
        const info=add(main,'details','','d-results');
        add(info,'summary','战斗群与接战位置 · 展开单位清单');
        const label=id=>unitName(id) ?? event.forces.find(f=>f.id===id)?.name ?? id;
        frontLegend(info,{front:event.map.front,forces:event.forces},label);
        const controls=add(main,'div','','d-front-controls');
        add(controls,'button','群界全貌').onclick=()=>locate(event,desk);
        add(controls,'button','战斗面特写').onclick=()=>locate(event,desk,true);
      }
      const rows=table(main,event.cells);
      const form=add(actions,'form','');form.id='dice-form';
      form.innerHTML='<label for="dice-roll">RD100</label><input id="dice-roll" inputmode="numeric" autocomplete="off" placeholder="1–100" maxlength="3" required><button id="dice-submit" class="d-primary" disabled>提交骰点</button><button id="dice-auto" type="button">⚄ 自动掷骰</button>';
      const roll=form.querySelector('input'),submit=form.querySelector('#dice-submit');
      function preview(){
        const value=Number(roll.value),valid=/^\d{1,3}$/.test(roll.value)&&value>=1&&value<=100;
        const hit=valid?rows.findIndex(r=>r.end>=value):-1;
        rows.forEach(({row},i)=>row.classList.toggle('d-hit',hit===i));submit.disabled=!valid;
        message.textContent=valid?`预览：${names[hit]} · 提交后锁定`:'输入 1–100 的整数，或点击自动掷骰直接提交。';
      }
      roll.oninput=preview;preview();
      const sendRoll=choice=>send({action:'submit',choice:{eventId:event.eventId,...choice}});
      form.onsubmit=e=>{e.preventDefault();preview();if(!submit.disabled)void sendRoll({mode:'manual',roll:Number(roll.value)});};
      form.querySelector('#dice-auto').onclick=()=>void sendRoll({mode:'auto'});
      if(seen!==event.eventId){seen=event.eventId;if(following())show();desk.scrollTop=0;}
    }else if(data.completed){
      add(main,'p',`H+${data.targetHour} 试算完成 · 共 ${data.results.length} 次交互判定。尚未发布。`);
      if(data.completed.needsRuling){
        message.textContent=`有 ${data.completed.needsRuling} 个交战窗口待裁定。请核查撤退路线、战备及目标控制，保留原骰，暂缓签署。`;
        if(following())show();return;
      }
      const button=add(main,'button',`签署并发布至 H+${data.targetHour}`,'d-primary');button.id='dice-publish';
      button.onclick=()=>{if(confirm(`确认签署并提交至${data.branch?'本分支':'正式线'} H+${data.targetHour}？`))void send({action:'publish',digest:data.completed.digest});};
      if(following())show();
    }else{
      const label=add(main,'label','');const check=add(label,'input','');check.type='checkbox';check.checked=data.enabled;check.disabled=!data.configurable;
      label.append(' 本轮地面战斗逐次掷骰');
      check.onchange=()=>void send({action:'configure',enabled:check.checked});
      message.textContent=data.openingHour===undefined?`此工作台（${location.host}）尚未开轮，没有待掷骰的战斗。请核对试推地址。`:
        data.configurable?'首次试算前可调整。等待需要掷骰的战斗时自动弹出。':'请在开轮后、首次试算前设置。';
    }
  }
  async function refresh(){
    if(loading||busy)return;loading=true;const ticket=epoch;
    try{const data=await request();if(ticket===epoch)update(data);}
    catch(err){if(ticket===epoch){if(err.message==='HOST_REQUIRED'){
      if(state?.pending)locate(null);
      state=undefined;desk.close();links(null);toggle.remove();desk.remove();clearInterval(timer);
    }else message.textContent='读取失败，正在重试…';}}
    finally{loading=false;}
  }
  const timer=setInterval(()=>{if(!document.hidden)void refresh()},4500);
  void refresh();
}
