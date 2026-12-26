import {add, showHistory, showIssues, stageTitle, intensityName, intensityField, showIntensity} from './review-history.js';
import { showR2Adopted, showR2EffectEditor } from './review-r2-effects.js';

const get = id => document.getElementById('review-'+id);
const desk = get('desk'), panel = get('controls'), refresh = get('refresh');
const roles = {host:'主持人', reviewer:'独立审查员', judge:'主裁'};
const regions = {hq:'总参谋部', northag:'北德', fulda:'富尔达', south:'南德'};
const kinds = {command:'命令', hold:'维持现状', request:'支援申请', transfer:'调拨'};
const phaseName = {recon_intake:'侦察收单', recon_frozen:'侦察冻结', orders_intake:'命令收单', orders_frozen:'命令冻结', signed:'已签署', published:'已发布'};
let session, view, changed = false;

function message(text, error = false) {
  get('message').textContent = text;
  get('message').toggleAttribute('data-error',error);
}
function reset() {
  session?.abort.abort();
  session = view = undefined;
  changed = false;
  busy(false);
  refresh.hidden = true;
  get('session').textContent = '半自动推演';
  for (const col of [get('red'), get('blue'), panel]) col.replaceChildren();
  for (const col of [get('red'),get('blue')]) add(col,'p','等待本轮命令。');
  add(panel,'h4','本轮审核流程');
  add(panel,'p','主持人选择主裁和独审员，填写本轮倾向。原令冻结后，独审员先封存预判。');
  add(panel,'p','主裁通过现有推演流程试算，再揭卷复核。争议交主持人处理，真人审核后仍需签署、发布。');
  message('');
}
function busy(active) {
  get('columns').inert = active;
  refresh.disabled = active;
}
async function call(client,method,input = {}) {
  const res = await fetch('/api/runtime/call', {
    method:'POST', signal:client.abort.signal, cache:'no-store', redirect:'error',
    headers:{'X-Fulda-Workbench':'local','Content-Type':'application/json'},
    body:JSON.stringify({method,input}),
  });
  const packet = await res.json();
  if (!res.ok || !packet.ok) {
    const err = Error(packet.message || '请检查当前连接和权限');
    err.code = packet.errorCode;
    err.unauthorized = [401,403].includes(res.status);
    throw err;
  }
  return packet.result;
}
async function sync(action,values) {
  const client = session;
  if (!client || refresh.disabled) return;
  busy(true);
  message(action ? '正在提交…' : '正在读取当前回合…');
  let submitted = false;
  try {
    if (action) {
      const request = { operationId:crypto.randomUUID(), openingHour:view.openingHour, expectedVersion:view.version, ...values };
      if (action === 'r2_adjudication_trial') {
        const candidate = await call(client, action, request);
        if (candidate.status !== 'completed') {
          const current = await call(client,'review_get');
          if (session === client) {
            view.version = current.version;
            message(`未生成可审签候选：${candidate.missing?.join('、') || candidate.errorCode || '需要复核'}`,true);
          }
          return;
        }
      } else await call(client, 'review_act', { ...request, action });
      submitted = true;
    }
    const result = await call(client,'review_get');
    const status = result.role==='host' ? await call(client,'round_status',{openingHour:result.openingHour}) : null;
    if (session !== client) return;
    view = result;
    changed = false;
    render(status);
    message(submitted ? '本轮记录已更新。正式时钟未推进。' : '');
  } catch (err) {
    if (session !== client) return;
    if (err.unauthorized || !view || submitted) reset();
    const hint = err.code ? `${err.message} (${err.code})` : '连接中断，请检查当前战局服务。';
    message((submitted ? '已提交，重新连接可查看进度。' : action && !err.code ? '结果未确认，请先刷新进度。' : '') + hint, true);
  } finally {
    if (!session || session === client) busy(false);
  }
}
function button(parent,title,fn,primary = false) {
  const el = add(parent,'button',title);
  el.type = 'button';
  if (primary) el.className = 'rd-primary';
  el.onclick = fn;
  return el;
}
function field(parent,title,options,required = true) {
  const label = add(parent,'label',title);
  const input = add(label,options ? 'select' : 'textarea');
  input.required = required;
  if (!options) input.maxLength = 4000;
  if (options) for (const [value,name] of options) input.add(new Option(name,value));
  return input;
}
function submit(parent,action,title,values,confirmation) {
  const btn = button(parent,title,()=>{
    for (const input of action==='revise' ? [] : desk.querySelectorAll('[required]')) {
      if (input.closest('[hidden]') || input.disabled) continue;
      if (!input.value.trim()) { input.focus(); message('请填写必填项。',true); return; }
    }
    const payload = values();
    if (payload && (!confirmation || confirm(confirmation))) sync(action,payload);
  },true);
  btn.dataset.reviewAction = action;
}
function orders(side,status,blind,checks) {
  const col = get(side);
  col.replaceChildren();
  const current = view.orders ?? [];
  for (const [key,title] of Object.entries(regions)) {
    const seat = `${side}:${key}`;
    const list = current.filter(order => order.seat === seat);
    const report = status?.seats?.find(item=>item.seat===seat);
    if (!list.length && !report) continue;
    const card = add(col,'div');
    card.className = 'rd-seat';
    add(card,'h4', title);
    if (report) {
      const count = item=>!item?.count ? '未收' : `${item.confirmed}/${item.count} 确认`;
      add(card,'small',`侦察 ${count(report.recon)}　命令 ${count(report.orders)}`);
    }
    for (const order of list) {
      add(card,'small',`${order.id} · ${kinds[order.kind] ?? order.kind}`);
      add(card,'p',order.text || kinds[order.kind] || '未附文字').className = 'rd-order';
      if (order.units?.length) add(card,'small',order.units.join('、'));
      if (order.transfer) add(card,'p',`调拨 ${order.transfer.nodeId} → ${order.transfer.toSeat}`);
      for (const air of order.airOrders ?? []) add(card,'p',`${air.baseId} · ${regions[air.theater]} · ${air.mission} × ${air.sorties}`);
      if (order.actions?.length) {
        const detail=add(card,'details');add(detail,'summary',`行动明细 · ${order.actions.length}`);
        for (const a of order.actions) add(detail,'p',JSON.stringify(a,null,2));
      }
      if (blind) checks.push({id:order.id,input:field(card,'核对点'),level:intensityField(card,'预计烈度（选填）','未确定 / 不涉及',view.intensityRule)});
      const check = view.blind?.checks?.find(item=>item.id===order.id);
      if (check?.note) add(card,'p',`独审　${check.note}`);
      if (check?.intensity) add(card,'small',`预计烈度　${intensityName(check.intensity)}`);
    }
  }
  if (!col.childElementCount) add(col,'p','暂无可见的冻结原令。');
  const units=(view.openingUnits??[]).filter(u=>u.side===side);
  if (units.length) {
    const list=add(col,'details');add(list,'summary',`期初兵力 · ${units.length}`);
    for (const u of units) {
      const entry=add(list,'details'); add(entry,'summary',`${u.name} · ${u.id}`);
      add(entry,'p',`人员 ${u.personnel}　${u.location.lon}°E ${u.location.lat}°N`);
      add(entry,'small',Object.entries(u.equipment).map(([type,n])=>`${type} × ${n}`).join('、'));
    }
  }
}
async function assignGM(container, judge, reviewer, start) {
  if (!confirm('为独立审查员新建一个 GM 身份？请将新凭据仅交给独立审查员。')) return;
  const client = session;
  busy(true);
  try {
    const {participant,credential} = await call(client,'participant_assign',{
      operationId:crypto.randomUUID(), role:'gm', kind:'agent', displayName:'独立审查员',
    });
    if (client !== session) return;
    for (const select of [judge,reviewer]) select.add(new Option(`${participant.displayName} · ${participant.id}`,participant.id));
    reviewer.value = participant.id;
    start.disabled = false;
    container.replaceChildren();
    add(container,'p','独审 GM 已创建。凭据仅在这里显示一次，请单独交给独审员。');
    const key=add(container,'input'); key.readOnly=true; key.autocomplete='off'; key.value=credential; key.onclick=()=>key.select();
    button(container,'已收好，隐藏凭据',()=>container.replaceChildren());
  } catch (err) {
    if (client !== session) return;
    if (err.unauthorized) reset();
    message(err.code ? err.message : '未能确认创建结果，请刷新名单再操作。',true);
  } finally { if (session===client) busy(false); }
}
function setup() {
  const options = (view.participants ?? []).map(p=>[p.id,`${p.displayName || p.id} · ${p.id}`]);
  const judge = field(panel,'主裁',options);
  judge.value = options.some(([id])=>id===view.participantId) ? view.participantId : options[0]?.[0] ?? '';
  const reviewer = field(panel,'独立审查员',[['','请选择另一名 GM'],...options.filter(([id])=>id!==view.participantId)]);
  judge.onchange = () => {
    for (const option of reviewer.options) option.disabled = option.value === judge.value;
    if (reviewer.value === judge.value) reviewer.value = '';
  };
  judge.onchange();
  const note = field(panel,'裁判倾向（选填，仅供主裁参考）',null,false);
  note.maxLength=8000;
  note.placeholder = '可按富尔达、北德、南德分别填写。封存预判前独审员看不到。';
  const disabled = ![...reviewer.options].some(o=>o.value && !o.disabled);
  const roster=add(panel,'div');
  if (disabled) add(roster,'p','当前分工缺少独立 GM。可在这里创建身份或通过现有任职流程指定。');
  submit(panel,'start','开启本轮半自动审核',()=>({judgeId:judge.value,reviewerId:reviewer.value,guidance:note.value.trim()}),'开启后本轮须经过独审和真人审核。确认使用当前分工与倾向？');
  const start = panel.lastElementChild;
  start.disabled = disabled;
  button(roster,'创建独审 GM',()=>assignGM(roster,judge,reviewer,start));
}
function review(events) {
  const major = [...new Set((view.intensityRows ?? []).filter(r=>r.flags?.includes('重大烈度分歧')).map(r=>r.eventId))];
  const options = new Map(events.map(e=>[e.id,e.label || e.id]));
  for (const id of major) if (!options.has(id)) options.set(id,id);
  const issues = add(panel,'div');
  const rows = new Map();
  const create = (eventId='round') => {
    const row = add(issues,'div');
    const event = field(row,'关联事件',[['round','整轮'],...options]);
    event.value=eventId;
    rows.set(row,{event,reason:field(row,'异议与依据')});
    button(row,'移除异议',()=>{ rows.delete(row);row.remove(); });
  };
  const missing = () => major.filter(id=>![...rows.values()].some(r=>r.event.value===id));
  if (major.length) {
    add(panel,'p',`重大烈度分歧须逐事件说明　${major.join('、')}`).className='rd-warning';
    button(panel,'＋ 补齐重大分歧异议',()=>{
      for (const id of missing()) create(id);
      [...rows.values()].find(r=>!r.reason.value.trim())?.reason.focus();
    });
  }
  button(panel,'＋ 提出异议',()=>create());
  submit(panel,'review','提交揭卷审查',()=>{
    if (missing().length) return message(`请为以下重大分歧逐项提出异议　${missing().join('、')}`,true);
    if (!rows.size && !confirm('本轮没有异议，确认独立审查通过？')) return;
    return {issues:[...rows.values()].map(({event,reason},i)=>({id:`Q${i+1}`,eventId:event.value,reason:reason.value.trim()}))};
  });
}
function respond(action) {
  const issues = (view.issues ?? []).filter(i=>action!=='arbitrate' || i.verdict==='maintain');
  const entries = issues.map(i=>{
    showIssues(panel,[i]);
    if (action==='reply') {
      const input = field(panel,'主裁答辩');
      return ()=>({id:i.id,reply:input.value.trim()});
    }
    const arbitration = action==='arbitrate';
    const choice = field(panel,arbitration?'主持人决定':'复核意见', [['','请选择'],...(arbitration ?
      [['judge','接受主裁'],['revise','退回重裁'],['pause','暂停核查']] :
      [['accept','接受解释'],['revise','确认需修订'],['maintain','维持异议']])]);
    const note = field(panel,arbitration?'仲裁意见':'复核理由');
    return ()=>({id:i.id,[arbitration?'choice':'verdict']:choice.value,[arbitration?'note':'explanation']:note.value.trim()});
  });
  if (entries.length) submit(panel,action,{reply:'提交逐项答辩',recheck:'提交复核',arbitrate:'提交全部仲裁意见'}[action],()=>({answers:entries.map(get=>get())}),action==='arbitrate'?'确认一次提交全部决定？':null);
}
function revise(history) {
  const box = add(panel,'details');
  add(box,'summary','退回重裁或取回旧版');
  const source = field(box,'重裁依据',history.map((r,i)=>[r.trialId,`V${i+1} · ${r.trialId}`]).reverse(),false);
  const scope = field(box,'范围',[['local','局部重裁'],['full','整轮重裁']],false);
  const list = add(box,'div');
  const overrides = [];
  source.onchange = scope.onchange = () => {
    list.replaceChildren();
    overrides.length=0;
    if (scope.value==='full') return;
    for (const e of history.find(r=>r.trialId===source.value)?.events ?? []) {
      const row=add(list,'label',`${e.id} · ${e.label}`);
      const input = document.createElement('input');input.type='checkbox';input.value=e.id;row.prepend(input);
      if (source.value!==view.trialId) continue;
      const segments=(view.intensityRows ?? []).filter(r=>r.eventId===e.id);
      if (!segments.length) continue;
      const fields=add(list,'div');fields.hidden=true;
      input.onchange=()=>{fields.hidden=!input.checked;};
      for (const {eventId,segmentId,level} of segments) {
        const select=intensityField(fields,`${segmentId} · 当前${intensityName(level)}`,'交由主裁重判',view.intensityRule);
        overrides.push({eventId,segmentId,select,input});
      }
    }
    if (!list.childElementCount) add(list,'p','此候选无可选事件，请选择整轮重裁。');
  };
  source.onchange();
  const reason = field(box,'重裁原因',null,false);
  submit(box,'revise','提交重裁要求',()=>{
    const eventIds = [...list.querySelectorAll('input:checked')].map(input=>input.value);
    if (!reason.value.trim() || (scope.value==='local' && !eventIds.length)) return message('请填写原因，局部重裁还需选择事件。',true);
    const intensityOverrides=overrides.filter(o=>o.input.checked && o.select.value)
      .map(({eventId,segmentId,select})=>({eventId,segmentId,level:select.value}));
    return {scope:scope.value,reason:reason.value.trim(),eventIds,sourceTrialId:source.value,...(intensityOverrides.length?{intensityOverrides}:{})};
  },'退回后需要重新试算和审核。确认提交？');
}
function render(status) {
  const {stage,role,openingHour,phase,history=[],revision} = view;
  const host = role==='host', reviewer = role==='reviewer', judge = role==='judge' || (host && view.judgeId===view.participantId);
  const frozen = phase==='orders_frozen';
  const checks = [];
  refresh.hidden = false;
  get('session').textContent = `${roles[role]}　H+${openingHour} → H+${openingHour+4}　${phaseName[phase] ?? phase} · ${stageTitle(stage)}`;
  const blind = reviewer && stage==='blind' && frozen;
  for (const side of ['red','blue']) orders(side,status,blind,checks);
  panel.replaceChildren();
  if (view.guidance && !reviewer) { add(panel,'h4','裁判倾向');add(panel,'p',view.guidance); }
  if (view.blind?.prediction) { add(panel,'h4','封存预判'); add(panel,'p',view.blind.prediction); }
  if (revision) { add(panel,'h4',revision.scope==='full'?'整轮重裁':'局部重裁');add(panel,'p',[revision.eventIds?.join('、'),revision.reason].filter(Boolean).join('\n')); }
  for (const r of revision?.intensityOverrides ?? []) add(panel,'p',`主持人指定　${r.eventId} · ${r.segmentId}　${intensityName(r.level)}`);
  if (view.trialId) showIntensity(panel,view.intensityRows);
  showHistory(panel,view);
  showR2Adopted(panel,view.candidate?.r2);
  if (judge && frozen && stage==='revision') showR2EffectEditor(panel,view,values=>sync('r2_adjudication_trial',values),message);
  const events = history.find(h=>h.trialId===view.trialId)?.events ?? [];
  if (stage==='off' && host && ['recon_intake','recon_frozen','orders_intake','orders_frozen'].includes(phase)) return setup();
  if (host && history.length && phase!=='published') revise(history);
  if (!frozen) return add(panel,'p',stage==='blind'?'等待正式命令冻结。':'审核随正式回合进行，签署和发布请使用既有流程。');
  if (blind) {
    const prediction = field(panel,'独立预判、依据与不确定事项');
    add(panel,'p','请逐条填写两侧的原令核对点。封存后主裁才能开始试算。');
    submit(panel,'seal','封存独立预判',()=>({prediction:prediction.value.trim(),checks:checks.map(c=>({id:c.id,note:c.input.value.trim(),...(c.level.value?{intensity:c.level.value}:{})}))}),'封存后不可修改，确认提交？');
  } else if (reviewer && stage==='review') review(events);
  else if (judge && stage==='reply') respond('reply');
  else if (reviewer && stage==='recheck') respond('recheck');
  else if (host && stage==='arbitration') respond('arbitrate');
  else {
    showIssues(panel,view.issues);
    if (host && stage==='ready') submit(panel,'approve','通过真人审核',()=>({}),'确认通过此候选？通过后仍须单独签署和发布。');
    else add(panel,'p',({off:'本轮未开启半自动审核。',blind:'等待独审员封存预判。',draft:'请主裁通过原有工作稿流程试算。',revision:'请主裁修订工作稿并重新试算。',ready:'等待主持人确认候选。',approved:'已通过，请按现有流程签署并发布。',paused:'请主持人核查争议并决定重裁。'})[stage] ?? `等待${stageTitle(stage)}。`);
  }
}
get('desk-toggle').onclick = () => {
  reset(); desk.showModal(); session = {abort:new AbortController()}; sync();
};
get('close').onclick = () => desk.close();
desk.onclose = reset;
desk.oninput = () => { if (view) changed = true; };
refresh.onclick = () => { if (!changed || confirm('刷新会清空尚未提交的内容，继续？')) sync(); };
