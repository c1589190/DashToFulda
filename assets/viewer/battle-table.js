import { frontLegend } from './battle-front.js';
const dimensions = {antiArmor:'反装甲',infantry:'步战',fireSupport:'火力支援',airDefense:'防空',breakthrough:'突破',defense:'防御'};
const outcomes = ['a-decisive','a-limited','draw','b-limited','b-decisive'];
const labels = ['攻方大胜','攻方小胜','僵持','守方小胜','守方大胜'];
const tactics = { balanced:'均衡',preserve:'保全', 'hold-position':'坚守', 'fire-cover':'火力掩护',
  'anti-armor-ambush':'反装甲伏击', 'armor-first':'装甲优先', 'infantry-first':'步兵优先', breakthrough:'突破',custom:'自定义战术' };
const reasons={capacity:'兑换维度无效或能力不足',organization:'组织度不足',reserveHours:'携行储备不足','time-limit':'超出时限',supply:'补给不足','organization-cost':'组织度不足以支付代价'};
const actions = {move:'机动',advance:'推进',attack:'进攻',defend:'防御',delay:'迟滞',withdraw:'撤退',pursue:'追击',counter:'反击',hold:'驻守',reserve:'预备'};
const num = n=>Number(n.toFixed(2)).toLocaleString('zh-CN');
const time = s=>`H+${Number((s/3600).toFixed(3))}`;
const delta = n=>Math.abs(n)<0.005?'':` (${n>0?'+':''}${num(n)})`;
function el(parent,tag,text='',cls='') {
  const item=document.createElement(tag);item.className=cls;item.textContent=text;parent.append(item);return item;
}
function row(table,values,tag='td') {
  const tr=el(table,'tr');
  for(const value of values) el(tr,tag,value);
  return tr;
}
function probability(card,r) {
  const chosen=outcomes.indexOf(r.outcome);
  let cumulative=0;
  const rolled=r.roll==null?-1:r.cells.findIndex(n=>(cumulative+=n)>=r.roll);
  el(card,'h4',`最终战况 · ${labels[chosen] ?? '待核'}`);
  if(r.rulingBasis) el(card,'p',`裁判依据：${r.rulingBasis}`);
  const grid=el(card,'div','','chances');
  for(const [i,label] of labels.entries()) {
    const cell=el(grid,'div',label,chosen===i?'chosen':'');
    el(cell,'b',`${r.cells[i]}%`);
    const bar=el(cell,'i');bar.style.width=`${r.cells[i]}%`;
  }
  const source={specified:'指定骰值',independent:'独立重投',outcome:'主持指定战况'}[r.ruling] ?? '规则判定';
  if(r.distance) {
    const d=r.distance, pct=n=>`${(100*n).toFixed(1)}%`;
    if(r.front) {
      el(card,'small',`主交战对 ${d.km.toFixed(3)} km · 烈度 ${pct(d.intensity)}`);
    } else el(card,'small',`临时距离规则 · ${d.km.toFixed(3)} km · 烈度 ${pct(d.intensity)} · 战术后再按距离折算`);
    el(card,'small',`反装甲 ${pct(d.factors.antiArmor)} · 步兵 ${pct(d.factors.infantry)} · 火力支援 ${pct(d.factors.fireSupport)} · 突破 ${pct(d.factors.breakthrough)} · 防御 ${pct(d.factors.defense)}`);
  }
  el(card,'small',`${source} · ${rolled<0?'无原骰':`RD100 ${r.roll} → ${labels[rolled]}`} · 有效权重 ${r.weights.map(num).join(' : ')}`);
}
export function battleTable(card,r,name) {
  card.classList.add('battle-data');
  if(r.front) frontLegend(card,r,name);
  if(r.mergedFrom?.length)el(card,'p',`合并另取骰 · 原场 ${r.mergedFrom.join('、')}`);
  else if(r.duration?.continued)el(card,'p',`复战沿用原骰 · 原场 ${r.series}`);
  probability(card,r);
  if(!r.forces?.length){el(card,'small','时段战术与六维明细请在授权主持工作台查看。');return;}
  const sides=['a','b'].map(key=>r.forces.filter(f=>f.party===key));
  const values=fn=>sides.map((side,i)=>fn(side,i));
  const total=(side,fn)=>side.reduce((s,f)=>s+fn(f),0);
  const table=el(card,'table');
  const line=(title,fn)=>row(table,[title,...values(fn)]);
  row(table,['本场投入','攻方','守方'],'th');
  line('原令',side=>side.map(f=>actions[f.order]??f.order??'未记录').join('、'));
  line('实际执行',side=>side.map(f=>[f.execution??'未记录',f.reason].filter(Boolean).join(' · ')).join('、'));
  line('执行战术',side=>side.map(f=>tactics[f.fallback?.preset??f.tactic]??'剧本战术').join('、'));
  if(r.forces.every(f=>f.strength)) {
    line('人员 · 实投 / 在列',side=>`${num(total(side,f=>f.shares))} / ${num(total(side,f=>f.strength.personnel))}`);
    line('装备 · 实投 / 可用',side=>`${num(total(side,f=>f.strength.committed))} / ${num(total(side,f=>f.strength.operable))}`);
  } else line('投入份额',side=>num(total(side,f=>f.shares)));
  row(table,['六维','基础 → 战术后','基础 → 战术后'],'th');
  for(const [key,title] of Object.entries(dimensions)) {
    const tr=line(title,side=>{
      const base=total(side,f=>f.base[key]),result=total(side,f=>f.result[key]);
      return `${num(base)} → ${num(result)}${delta(result-base)}`;
    });
    const scores=values(side=>total(side,f=>f.result[key]));
    for(let i=0;i<2;i++) tr.cells[i+1].style.setProperty('--share',`${100*scores[i]/(scores[0]+scores[1]||1)}%`);
  }
  row(table,['战后核销','攻方','守方'],'th');
  line('人员损失',side=>`${num(total(side,f=>f.personnel))} 人`);
  line('装备损失',side=>`${num(total(side,f=>f.equipment))} 件`);
  line('主力组织度',(_,i)=>`${num(r.organization[i].before)} → ${num(r.organization[i].after)}`);
  line('战后行动',side=>side.map(f=>actions[f.mode]??(f.status==='needs-ruling'?'待裁':'无追撤')).join('、'));
  el(card,'small','基础值已计实投与战备；括号为战术净变化。场景、时长、装甲对位另计入有效权重。');
  el(card,'h4','战术与机制 · 按交火时段');
  for(const f of r.forces){
    const v=el(card,'div','','tactic-window');
    el(v,'b',`${time(f.from)}–${time(f.to)} · ${name(f.id)}`);
    el(v,'div',`指定 ${tactics[f.tactic]??'剧本战术'}${f.fallback?` → 回退至${tactics[f.fallback.preset]}（${reasons[f.fallback.reason]??'条件不满足'}）`:' · 按令执行'} · 预留 ${f.reserved} 秒`);
    if(f.matchup) {
      const {opponents,distance}=f.matchup;
      el(v,'small',`对位 ${opponents.map(name).join('、')} · ${opponents.length>1?'加权':''}距离 ${num(distance.km)} km · 烈度 ${num(100*distance.intensity)}%`);
    }
    const cost=(f.consumed??[]).map(c=>`${({reserve:'携行储备',fuel:'燃油',ammunition:'弹药'})[c.item]??c.item} ${num(c.consumed)}`);
    for(const [k,n] of Object.entries(f.stock)) cost.push(`战术消耗 ${k} ${num(n)}`);
    if(cost.length)el(v,'small',cost.join(' · '));
  }
  for(const m of r.mechanisms??[]) {
    const effect=!m.hasArmorTarget?'无装甲目标':m.matched<m.antiArmor?'金盾生效':'未受装甲削减';
    el(card,'p',`${time(m.fromSecond)} · ${m.posture==='meeting'?'遭遇':m.posture==='attack'?'攻方':'守方'} · ${effect} · 反装甲 ${num(m.antiArmor)} → ${num(m.matched)} · 火力观察 ${num(m.observedFireFraction*100)}%`);
  }
  const details=el(card,'details');el(details,'summary','逐项战损');
  for(const loss of r.losses) el(details,'div',`${name(loss.nodeId)} · ${loss.equipmentId??'人员'} −${loss.whole}`);
}
