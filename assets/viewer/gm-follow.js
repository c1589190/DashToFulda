const stageNames={recon_intake:'侦察收单',recon_frozen:'侦察已冻结',orders_intake:'侦察已发布 · 正式收单',orders_frozen:'原令已冻结 · 未签署',signed:'已签待发',published:'正式发布'};
const sides={red:'红方',blue:'蓝方',draw:'平局'};
function add(parent,tag,text){
  const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;
}
async function call(method,input={}){
  const res=await fetch('/api/runtime/call',{method:'POST',headers:{'Content-Type':'application/json','X-Fulda-Workbench':'local'},body:JSON.stringify({method,input})});
  if(!res.ok) throw Error('请刷新权限和名册');
  return (await res.json()).result;
}
export function installFollow(data,selected,review){
  const button=document.getElementById('gm-follow');button.hidden=false;
  const panel=add(document.body,'dialog','');panel.id='gm-inbox';
  const close=add(panel,'button','关闭');close.onclick=()=>panel.close();
  const mode=add(panel,'button','暂停跟随');
  const latest=add(panel,'button','返回最新');latest.onclick=()=>location.reload();
  const status=add(panel,'p','');const overview=add(panel,'div','');const mail=add(panel,'section','');
  let paused=false,stamp=data.progress,dirty=false,busy=false;
  mode.onclick=()=>{paused=!paused;mode.textContent=paused?'恢复跟随':'暂停跟随';if(!paused&&dirty) location.reload()};
  function summary(){
    overview.replaceChildren();const node=selected();
    if(!node) return;
    const candidate=node.kind==='candidate';
    if(candidate)add(overview,'strong','候选推算 · 尚未正式发布');
    const v=node.state.victory;
    add(overview,'h3',`${node.label} · ${v?`${sides[v.winner]}${v.winner==='draw'?'':'胜'} H+${v.hour} ${(v.cities??[]).join('、')}`:'战役进行中'}`);
    for(const {city,present} of node.state.cityControl??[]){
      const control=new Set(present.map(p=>p.side));
      add(overview,'p',`${city.id} · ${control.size>1?'争夺':control.size?sides[present[0].side]+'控制':'无人维持'}　${present.map(p=>p.id).join('、')}`);
    }
    for(const side of ['red','blue']){
      const eq=new Map();let n=0,unknown=false;
      const end=data.nodes.indexOf(node);
      const scope=end<0?data.nodes.filter(n=>n.hour<=node.openingHour):data.nodes.slice(0,end+1);
      for(const entry of scope){
        const delta=entry.changesFromPrevious;if(!delta) continue;
        if(delta.lossEvidence!=='events'){unknown=true;continue}
        for(const l of delta.losses){
          if(!l.side)unknown=true;
          if(l.side!==side)continue;
          n+=l.personnelDelta;
          for(const [id,value] of Object.entries(l.equipmentDelta))eq.set(id,(eq.get(id)??0)+value);
        }
      }
      add(overview,'p',`${sides[side]}累计损失 ${n} 人　${[...eq].map(([id,v])=>`${id} ×${v}`).join('、')}${unknown?'（部分历史无法核实）':''}`);
    }
  }
  const alert=add(panel,'p','');alert.setAttribute('role','status');mail.before(alert);
  const composer=add(mail,'section',''),list=add(mail,'section','');
  let generation=0;
  async function inbox(changed=false){
    if(!data.capabilities?.communication)return;
    try {
      const request=++generation;
      const [context,page]=await Promise.all([call('get_work_context'),call('gm_seat_inbox',{limit:100})]);
      let batch=page;
      while(batch.messages.length===100 && batch.nextCursor){
        batch=await call('gm_seat_inbox',{limit:100,cursor:batch.nextCursor});
        page.messages.push(...batch.messages);
      }
      if(request!==generation)return;
      list.replaceChildren();alert.textContent=`${changed?'收件已更新 · ':''}未读 ${page.unread} · 待回复 ${page.pending} · 换任待复核 ${page.needsReview}`;
      const seat=composer.querySelector('select')??add(composer,'select','');
      if(!seat.options.length)for(const s of context.seats)add(seat,'option',s.seat);
      const text=composer.querySelector('textarea')??add(composer,'textarea','');text.placeholder='核对披露范围后发送';
      const drafted=Boolean(text.value);
      if(!drafted)composer.dataset.roster=String(page.rosterVersion);
      const stale=drafted && composer.dataset.roster!==String(page.rosterVersion);
      if(stale)alert.textContent+=' · 名册或工作版本有变化，请重新确认收件人';
      seat.onchange=()=>{composer.dataset.roster=String(page.rosterVersion);void inbox()};
      for(const kind of ['notice','reply_required']){
        const send=composer.querySelector(`[data-kind="${kind}"]`)??add(composer,'button',kind==='notice'?'发通知':'要求回复');
        send.dataset.kind=kind;
        send.disabled=context.ended||stale;
        send.onclick=async()=>{
          if(!text.value.trim())return;
          send.disabled=true;
          const body=text.value;
          try{await call('gm_seat_send',{operationId:crypto.randomUUID(),openingHour:context.officialHour,toSeat:seat.value,expectedRosterVersion:page.rosterVersion,kind,text:body});if(text.value===body)text.value='';await inbox()}
          catch{status.textContent='发送未核实，请补读并核对收据';send.disabled=false}
        };
      }
      for(const i of context.inquiries??[]) if(i.target==='gm'&&i.status!=='delivered')add(list,'p',`${i.seat} 直询 · ${i.text}`);
      for(const t of context.todos.filter(t=>t.kind==='ruling_required'))add(list,'p',`${t.seat} · ${t.summary}`);
      for(const m of page.messages.reverse()){
        const row=add(list,'p',`${m.seat} H+${m.gameHour} ${m.review?(m.review.action==='close'?'已关闭':'已重发'):m.expired?'任职已变':m.pending?'待回复':m.kind==='reply'?'回复':'已送达'} · ${m.text}`);
        if(m.needsReview)for(const action of ['close','reissue'])add(row,'button',action==='close'?'复核关闭':'另发新正文').onclick=async()=>{
          const basis=prompt('请填写复核依据');if(!basis?.trim())return;
          const body=action==='reissue'?prompt(`给 ${m.seat} 现任 DM 的新正文`):undefined;
          if(action==='reissue'&&!body?.trim())return;
          try{await call('gm_seat_resolve',{operationId:crypto.randomUUID(),openingHour:action==='close'?m.openingHour:context.officialHour,
            messageId:m.messageId,expectedRosterVersion:page.rosterVersion,action,basis,text:body});await inbox()}
          catch{alert.textContent='处置未核实，请核对名册及收据'}
        };
        if(m.unread)add(row,'button','已读').onclick=async()=>{
          try{await call('gm_seat_ack',{operationId:crypto.randomUUID(),openingHour:m.openingHour,messageId:m.messageId});await inbox()}catch{status.textContent='请重新核实权限'}
        };
      }
    }catch{alert.textContent='收件暂不可用，请重新核实权限'}
  }
  button.onclick=()=>{summary();panel.showModal();void inbox()};
  async function poll(){
    if(busy)return;busy=true;
    try{
      const res=await fetch('/api/host-progress',{cache:'no-store'});
      if([401,403].includes(res.status)){document.body.replaceChildren('会话失效或权限已撤销，请刷新重新登录。');clearInterval(timer);return}
      if(!res.ok)throw Error();
      const next=await res.json();
      if(stamp && (stamp.instanceLine!==next.instanceLine || stamp.scope!==next.scope)){
        document.body.replaceChildren();location.reload();return;
      }
      dirty=next.hour!==data.currentHour || Boolean(data.progress && (next.head!==data.progress.head || next.revision!==data.progress.revision || next.recon!==data.progress.recon));
      if(panel.open && stamp?.expectedWork!==next.expectedWork)await inbox(true);
      const history=!review.following;
      const editing=document.querySelector('dialog[open],input:focus,textarea:focus,select:focus');
      if(dirty&&!paused&&!history&&!editing){location.reload();return}
      if(dirty){
        if(!paused)document.getElementById('current-time').textContent=`H+${next.hour}`;
        const back=document.getElementById('latest');back.hidden=false;back.textContent='有新节点 · 返回最新';back.onclick=()=>location.reload();
      }
      if(next.version!==stamp?.version)await review.refresh(next);
      if(!document.getElementById('gm-status'))return;
      const state=stageNames[next.phase]??'正式节点';
      button.textContent=dirty?'有新节点 · 返回最新':`主持 · ${state}`;
      status.textContent=`正式 H+${next.hour} · ${state}${history||paused?' · 回看中':''}`;
      stamp=next;
    }catch{button.textContent='连接中断 · 正在重连'}finally{busy=false}
  }
  const timer=setInterval(poll,3000);void poll();
}
