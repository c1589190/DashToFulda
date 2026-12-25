import { battleEmblem, battles, battleUnits } from './battles.js';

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
export function battleMap(stage, locate) {
  const root = document.createElement('section');
  root.id = 'battle-map';
  root.innerHTML = '<button id="battle-count"></button><div hidden><button>上一场</button><button>下一场</button><button>全部</button><button>收起</button><div></div></div>';
  stage.append(root);
  const [count, panel] = root.children;
  const [prev, next, all, close, body] = panel.children;
  let events = [], groups = [], node, current;
  const name = id => node.state.units.find(u => u.id === id)?.name ?? id;
  function show(e) {
    panel.hidden = false;
    current = events.indexOf(e);
    body.replaceChildren();
    if (e.site) locate(e);
    if (e.strike) {
      body.textContent = `${time(e)} · ${e.side === 'red' ? '红' : '蓝'}方独立打击 · ${e.site?.name ?? '地点未留档'} · 有效架次 ${e.effectiveSorties}`;
    } else battles(body, { ...node.trace, engagements: [e] }, name, time, locate);
    body.scrollTop = 0;
  }
  function list(items) {
    if (items.length === 1) return show(items[0]);
    panel.hidden = false;
    body.replaceChildren();
    for (const e of items) {
      const button = document.createElement('button');
      const series = e.review?.series;
      const parts = series && events.filter(row=>row.review?.series===series);
      const prefix = parts?.length>1 ? `同场 ${parts.indexOf(e)+1}/${parts.length} · ` : '';
      button.textContent = `${prefix}${time(e)} · ${e.strike ? '独立打击' : '地面交战'} · ${e.site?.name ?? '地点未留档'}`;
      button.onclick = () => show(e);
      body.append(button);
    }
  }
  count.onclick = all.onclick = () => list(events);
  close.onclick = () => { panel.hidden = true; };
  next.onclick = () => show(events[(current + 1) % events.length]);
  prev.onclick = () => show(events[current < 1 ? events.length - 1 : current - 1]);
  return {
    update(value) {
      node = value;
      events = eventsFor(node);
      groups = [];
      current = -1;
      const total = battleCount(events);
      count.textContent = `本节点战斗：${total} 场${events.length>total?` · ${events.length} 段`:''}`;
      count.disabled = !events.length;
      panel.hidden = true;
      body.replaceChildren();
    },
    hit(x, y) {
      const group = groups.find(g => Math.hypot(g.x - x, g.y - y) <= 19);
      if (!group) return false;
      list(group.items);
      return true;
    },
    layout(c, screen, w, h, visible, counters) {
      groups = [];
      if (visible) for (const event of events) {
        if (!event.site) continue;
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
        const units=new Set(items.flatMap(e=>battleUnits(node,e)));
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
        battleEmblem(c, x, y);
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
