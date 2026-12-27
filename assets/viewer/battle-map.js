import { battleEmblem, battles, battleUnits } from './battles.js';

import { frontLegend } from './battle-front.js';

export function battleCount(events) {
  return new Set(events.map(e=>e.review?.series ?? e)).size;
}

export function eventsFor(node) {
  const trace = node.trace;
  if (!trace) return [];
  const strikes = trace.strikes.map(strike => {
    const base = node.state.airbases.find(b => b.id === strike.targetAirbaseId);
    return { ...strike, strike: true, site: base?.location && { ...base.location, name: base.name } };
  });
  return [...trace.engagements, ...strikes].sort((a, b) => a.startHour - b.startHour);
}

const time = e => `H+${Number(e.startHour.toFixed(3))} → H+${Number(e.endHour.toFixed(3))}`;
export function battleMap(stage, locate, clear, inspect, reviewFocus) {
  const root = document.createElement('section');
  root.id = 'battle-map';
  root.innerHTML = '<button id="battle-count"></button><div hidden><button>上一场</button><button>下一场</button><button>全部</button><button aria-label="关闭战斗详情" title="关闭战斗详情" class="battle-close">×</button><div></div></div>';
  stage.append(root);
  const [count, panel] = root.children;
  const [prev, next, all, close, body] = panel.children;
  let events = [], groups = [], node, current, pending;
  const reasons={MOVING:'沿原令继续机动',REINFORCEMENT:'等待增援展开或接替',NO_OPPOSITION:'无有效对抗',NO_DEPLOYMENT_WINDOW:'来不及展开',GRAZING:'短暂相切',UNAVAILABLE:'无可投入单位',
    NO_IDENTIFICATION:'无有效识别',NO_INITIATOR:'无人获准主动开火',NOT_READY:'战备不足',NO_GROUND_POWER:'无有效地面战力'};
  const unit = id => node.state.units.find(u => u.id===id && !u.hidden && u.visible!==false);
  const name = id => unit(id)?.name ?? id;
  function selectedRow() {
    return (pending?.desk ?? body).querySelector('.front-key .front-selected');
  }
  function selectSource(id) {
    const previous=selectedRow();
    previous?.classList.remove('front-selected');
    previous?.querySelector('button')?.remove();
    const row=[...(pending?.desk ?? body).querySelectorAll('.front-key [data-source]')].find(r=>r.dataset.source===id);
    if(!row) return;
    for(let p=row.parentElement;p;p=p.parentElement) if(p.tagName==='DETAILS')p.open=true;
    row.classList.add('front-selected');
    // 轮末档案仅显式打开，不把轮末位置或存量当成接战时的值。
    const u=!pending && unit(id);
    if(u && inspect) {
      const button=document.createElement('button');
      button.textContent=`查看 ${node.label} 单位档案`;
      button.onclick=()=>inspect(u);
      row.append(button);
    }
    row.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function release() {
    current = -1;
    root.classList.remove('inspecting');
    reviewFocus?.(null);
    clear();
  }
  function show(e) {
    reviewFocus?.(e);
    panel.hidden = false;
    current = events.indexOf(e);
    root.classList.add('inspecting');
    body.replaceChildren();
    if (e.contact) {
      body.textContent=`未交火接触面 · ${reasons[e.reason]??'待核对'}`;
      frontLegend(body,e.review,name);
    } else if (e.strike) {
      body.textContent = `${time(e)} · ${e.side === 'red' ? '红' : '蓝'}方独立打击 · ${e.site?.name ?? '地点未留档'} · 有效架次 ${e.effectiveSorties}`;
    } else battles(body, { ...node.trace, engagements: [e] }, name, time, locate);
    if(!e.review && !e.combatants)body.append(' · 未记录分段实际扣账，仅有轮末核销');
    body.scrollTop = 0;
    locate(e);
  }
  function list(items) {
    if (items.length === 1) return show(items[0]);
    if (current>=0) release();
    panel.hidden = false;
    body.replaceChildren();
    for (const e of items) {
      const button = document.createElement('button');
      const series = e.review?.series;
      const parts = series && events.filter(row=>row.review?.series===series);
      const prefix = parts?.length>1 ? `同场 ${parts.indexOf(e)+1}/${parts.length} · ` : '';
      const front=e.review?.front;
      const label=front ? `${front.segment+1}/${front.segments} 段 · ${front.length.toFixed(3)} km` : e.site?.name ?? '地点未留档';
      const kind=e.contact?'未交火':e.strike?'独立打击':front?.meleeLossMultiplier!==undefined?'白刃战':'地面交战';
      button.textContent = `${prefix}${time(e)} · ${kind} · ${label}`;
      if (front && !e.contact) {
        const names=document.createElement('small');
        names.textContent=front.groups.map(g=>name(g.source)).join('、');
        button.append(names);
      }
      button.onclick = () => show(e);
      body.append(button);
    }
  }
  count.onclick = all.onclick = () => list(events);
  close.onclick = () => { panel.hidden = true; release(); };
  next.onclick = () => show(events[(current + 1) % events.length]);
  prev.onclick = () => show(events[current < 1 ? events.length - 1 : current - 1]);
  return {
    show,
    get events(){return events},
    get focus() { return pending ?? events[current]; },
    get selectedSource() { return selectedRow()?.dataset.source; },
    selectSource,
    preview(event) {
      if(!pending && !event) return;
      panel.hidden=true;
      pending=event;
      current=-1;
      root.classList.toggle('inspecting',!!event);
      if(!event) clear();
    },
    marker(x,y) { return groups.find(g => Math.hypot(g.x - x, g.y - y) <= 19); },
    update(value) {
      node = value;
      pending=undefined;
      events = eventsFor(node);
      groups = [];
      current = -1;
      root.classList.remove('inspecting');
      const total = battleCount(events);
      count.textContent = `本节点战斗：${total} 场${events.length>total?` · ${events.length} 段`:''}`;
      const contacts=node.trace?.groundContacts??[];
      for(const row of contacts) events.push({id:row.id,contact:true,reason:row.reason,site:row.site,startHour:row.second/3600,endHour:row.second/3600,
        review:{front:row.front,participants:row.front.disks.map(d=>d.id)}});
      if(contacts.length) count.textContent+=` · 未交火 ${contacts.length} 面`;
      count.disabled = !events.length;
      prev.disabled = next.disabled = all.disabled = events.length < 2;
      panel.hidden = true;
      body.replaceChildren();
    },
    hit(x, y) {
      const group = this.marker(x,y);
      if (!group) return false;
      list(group.items);
      return true;
    },
    layout(c, screen, w, h, visible, counters) {
      groups = [];
      // 分面特写隔离整场背景。旧局只移除当前场及其命中区，保留其他场次。
      if (visible && !this.focus?.review?.front) for (const event of events) {
        if (!event.site || event===this.focus) continue;
        const [x, y] = screen(event.site);
        if (x < -17 || y < -17 || x > w + 17 || y > h + 17) continue;
        const nearby = groups.find(g => Math.hypot(g.x - x, g.y - y) < 39);
        if (nearby) nearby.items.push(event);
        else groups.push({ x, y, items: [event] });
      }
      const occupied = counters.map(g => ({x:g.x,y:g.y,dx:(g.width ?? 20)/2,dy:(g.height ?? 20)/2}));
      c.save();
      let links = 0;
      for (const group of groups) {
        const {x:ax,y:ay,items} = group;
        const badge = items.length>1 || items[0].strike;
        const radius = badge ? 32 : 21;
        search: for (let r=0; r<Math.hypot(w,h); r+=12) {
          const n = Math.max(1,Math.ceil(r/3));
          for(let i=0;i<n;i++) {
            const theta=i*2*Math.PI/n;
            const x=ax+r*Math.sin(theta), y=ay-r*Math.cos(theta);
            if (x<radius || y<radius || x>w-radius || y>h-radius || occupied.some(o=>Math.abs(o.x-x)<o.dx+radius && Math.abs(o.y-y)<o.dy+radius)) continue;
            Object.assign(group,{x,y}); break search;
          }
        }
        occupied.push({x:group.x,y:group.y,dx:radius,dy:radius});
        const line=(x,y,color,dash)=>{
          c.setLineDash(dash); c.beginPath(); c.moveTo(group.x,group.y); c.lineTo(x,y);
          c.lineWidth=4; c.strokeStyle='#fff8dcbb'; c.stroke(); c.lineWidth=2; c.strokeStyle=color; c.stroke();
        };
        if (group.x!==ax || group.y!==ay) line(ax,ay,'#674a22',[]);
        // 新规则位置来自锁面快照，不把战后追撤终点连到接触边上。
        const units=new Set(items.flatMap(e=>e.review?.front ? [] : battleUnits(node,e)));
        for(const g of counters){
          const participant=g.items.find(item=>units.has(item));
          if(!participant) continue;
          line(g.x,g.y,participant.side==='red'?'#a1311d':'#154e87',[6,4]); links++;
        }
      }
      c.restore();
      c.canvas.dataset.battleLinks=String(links);
      c.canvas.dataset.battleMarkers = String(groups.length);
    },
    draw(c) {
      c.save();
      for (const { x, y, items } of groups) {
        battleEmblem(c, x, y, items.every(e=>e.contact));
        if (items.length > 1 || items[0].strike) {
          c.fillStyle = '#992e21';
          c.fillRect(x + 6, y - 24, 24, 17);
          c.fillStyle = '#fff'; c.font = 'bold 12px sans-serif'; c.textAlign = 'center';
          c.fillText(items.length > 1 ? String(items.length) : '击', x + 18, y - 11);
        }
      }
      c.restore();
    },
  };
}
