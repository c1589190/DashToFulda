import { drawTree, showSummary, lineage, label, hour, short, esc, value, retired } from './timeline-view.js';
import { showEditor } from './timeline-editor.js';
import { showStart, showCompare, showReplay } from './timeline-operations.js';

export function installTimeline(campaignId, center, selectFormal, recons, review, manage) {
  const $ = id => document.getElementById(id);
  const dialog = $('branch-desk'), toggle = $('branch-toggle'), body = $('tl-body');
  const refreshBtn = $('tl-refresh'), message = $('tl-message');
  const trialKey = `timeline.trials:${campaignId}`;
  let trials = new Set();
  try { trials = new Set(JSON.parse(localStorage.getItem(trialKey) || '[]')); } catch { /* 仅本次有效 */ }
  let busy = false, session, ctx;
  $('tl-history').onclick = () => {
    if (!ctx || busy) return;
    ctx.history = !ctx.history;
    select(ctx.b.branchId,ctx.n.nodeId);
  };
  toggle.hidden = false;
  toggle.onclick = () => {
    if (dialog.open) return;
    dialog.show(); toggle.setAttribute('aria-expanded','true');
    if(manage)run(() => refresh(undefined,review.target));
    else void review.refresh();
  };
  $('tl-close').onclick = () => dialog.close();
  function clear() {
    session?.abort();
    session = null; ctx = null; busy = false;
    toggle.setAttribute('aria-expanded','false');
    $('tl-history').hidden = body.hidden = true;
    body.replaceChildren(); body.inert = refreshBtn.disabled = false;
    message.textContent = '';
    if(manage)$('tl-official').textContent='';
    dialog.removeAttribute('aria-busy');
    returnToDesk();
  }
  dialog.onclose = clear;
  dialog.onkeydown = e => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();
    if (dialog.classList.contains('tl-locating')) returnToDesk();
    else if (ctx?.panel && !ctx.panel.hidden) ctx.hidePanel();
    else dialog.close();
  };
  function returnToDesk() {
    dialog.classList.remove('tl-locating');
    $('tl-return')?.remove();
  }
  function locate(location, id) {
    center(location);
    const button = document.createElement('button');
    button.id = 'tl-return';
    button.textContent = `${hour(ctx.n.hour)} · ${id} · ${value(location)}　仅定位坐标，底图为原视图　↩ 返回对比`;
    button.onclick = returnToDesk;
    dialog.append(button); dialog.classList.add('tl-locating'); button.focus();
  }
  function notify(text = '', warn = false) {
    message.textContent = text;
    message.classList.toggle('tl-warn', warn);
  }
  async function run(fn) {
    if (busy || !dialog.open) return;
    busy = true;
    const active = session ??= new AbortController();
    body.inert = refreshBtn.disabled = true;
    dialog.setAttribute('aria-busy','true'); notify('正在核对时间线…');
    try {
      await fn();
      if (message.textContent === '正在核对时间线…') notify();
    } catch (error) {
      if (session !== active || !dialog.open) return;
      if ([401,403].includes(error.status)) {
        clear(); toggle.setAttribute('aria-expanded','true');
        notify(error.status===401?'会话已失效，请重新登录。':'分支管理需要主推权限。',true);return;
      }
      if (error.status === 409 && /CONFLICT|STALE|ACTIVE_CANDIDATES/.test(error.code)) {
        notify(`${error.message}。请刷新并重新核对节点。`,true);
        ctx?.panel?.replaceChildren();
      } else notify(error instanceof TypeError ? '连接中断。写入结果待核对，请先刷新时间线。' : error.message,true);
    } finally {
      if (session === active) {
        busy = false; body.inert = refreshBtn.disabled = false;
        dialog.removeAttribute('aria-busy');
        if (body.contains(document.activeElement) || body.hidden) return;
        body.querySelector('[data-node][aria-pressed=true]')?.focus({preventScroll:true});
      }
    }
  }
  async function request(path, input) {
    const active = session;
    const res = await fetch('/api/runtime/timeline/' + path, {
      method:input ? 'POST' : 'GET', cache:'no-store', signal:active.signal,
      headers:{ 'X-Fulda-Workbench':'local', 'Content-Type':'application/json' },
      ...(input ? { body:JSON.stringify({ ...input, campaignId, operationId:crypto.randomUUID() }) } : {}),
    });
    const payload = await res.json();
    if (active !== session || !dialog.open) throw Error('已断开');
    if (!res.ok || !payload.ok) throw Object.assign(Error(payload.message || '读取失败，请刷新'),{status:res.status,code:payload.errorCode});
    return payload.result;
  }
  function select(branchId, nodeId, replay) {
    if (busy && !ctx?.refreshing) return;
    const {data} = ctx;
    const b = data.branches.find(x => x.branchId === branchId && (ctx.history || !retired(x))) ?? data.branches.find(x => x.isFormal);
    const path = lineage(data,b);
    const selected = path.find(x => x.nodeId === nodeId) ?? path.at(-1);
    const n = ctx.history ? selected : path.findLast(x => x.hour === selected.hour);
    let details;
    Object.assign(ctx, {b,n,path, editor:id => details ??= request(`nodes/${encodeURIComponent(id)}?includeState=editor`).catch(error => { details = null; throw error; }),
      powerView:(id, deploymentId) => request(`nodes/${encodeURIComponent(id)}?includeState=editor&combatPowerId=${encodeURIComponent(deploymentId)}`),
      r2Review:id => request(`nodes/${encodeURIComponent(id)}?includeR2Review=true`).then(value => value.history)});
    if (b.isFormal && !ctx.refreshing) selectFormal(n.nodeId, n.hour);
    if(!b.isFormal)dialog.classList.remove('gm-virtual');
    ctx.recons = recons;
    drawTree(ctx);
    for (const button of body.querySelectorAll('[data-recon-index]')) {
      button.onclick = () => {
        if (busy) return;
        dialog.close();
        recons[Number(button.dataset.reconIndex)].open();
      };
    }
    const { tools, panel } = ctx;
    function tool(id, text, action) {
      const btn = document.createElement('button');
      btn.id = `tl-${id}`; btn.textContent = text;
      tools.append(btn);
      btn.onclick = () => run(async () => {
        panel.oninput = panel.onchange = null; panel.replaceChildren();
        ctx.openPanel(text);
        for (const el of tools.children) el.setAttribute('aria-pressed',String(el === btn));
        await action(ctx);
      });
    }
    tool('summary','节点详情',showSummary);
    if (!b.isFormal) tool('map','分支地图',()=>location.assign(`/?${new URLSearchParams({branch:b.branchId,node:n.nodeId})}`));
    if (n.kind === 'round') tool('combat','战果复盘',async () => {
      const history = await ctx.r2Review(n.nodeId);
      const events = history?.r2Review?.engagements;
      panel.innerHTML = events?.length ? events.map(event => `<details open><summary>${esc(event.contest)} · ${esc(event.effects.outcome)}</summary>
        ${event.distance ? `<p>${event.distance.model==='range-v1'?'临时距离规则':'地面覆盖'} · ${event.distance.km.toFixed(3)} km · 烈度 ${(event.distance.intensity*100).toFixed(1)}%</p>`:''}
        ${event.fire?.ground?.meleeLossMultiplier!==undefined ? `<p>白刃战 · 双方实投战损预算 ×${esc(event.fire.ground.meleeLossMultiplier)}</p>`:''}
        <p>判定表 ${esc(value(event.dice.table.cells))} · ${event.dice.roll === undefined ? '无骰' : `骰 ${esc(event.dice.roll)}`}
        ${event.dice.ruling ? ` · 裁定 ${esc(event.dice.ruling.basis)}` : ''}</p>
        ${event.dice.origin ? `<p>源轮 ${esc(event.dice.origin.roundDigest.slice(0,16))} · 原稿 ${esc(event.dice.origin.diceDigest.slice(0,16))}</p>` : ''}
        <p>攻方组织度 ${esc(event.effects.motion.a.organization.before)} → ${esc(event.effects.motion.a.organization.after)} · 守方 ${esc(event.effects.motion.b.organization.before)} → ${esc(event.effects.motion.b.organization.after)}</p>
        <p>损失 ${esc(value(event.losses.filter(item => item.whole).map(({nodeId,equipmentId,whole})=>({nodeId,equipmentId,whole}))))}</p>
        ${event.retention ? `<p>保留 ${esc(event.retention.effects.join('、'))} · ${esc(event.retention.reason)}</p>` : ''}</details>`).join('') :
        '<p>本节点没有 R2 交战记录。旧规则使用地图交战详情。</p>';
      if (b.isFormal && history?.r2Review) {
        const box = document.createElement('div');
        box.innerHTML = '<button id="tl-public-preview">预览公开简讯</button>';
        panel.append(box);
        $('tl-public-preview').onclick = () => run(async () => {
          const { approval, preview } = await request('public-round', { nodeId:n.nodeId });
          box.innerHTML = '<pre id="tl-public-content"></pre><button id="tl-public-download">确认并下载公开简讯</button>';
          $('tl-public-content').textContent = JSON.stringify(preview, null, 2);
          $('tl-public-download').onclick = () => run(async () => {
            const { bulletin } = await request('public-round', { nodeId:n.nodeId, approval });
            const file = document.createElement('a');
            file.download = `r2-round-h${bulletin.openingHour}.json`;
            file.href = URL.createObjectURL(new Blob([JSON.stringify(bulletin, null, 2)], { type:'application/json' }));
            file.click(); setTimeout(() => URL.revokeObjectURL(file.href), 1000);
          });
        });
      }
    });
    if (data.upgradeRequired) tool('upgrade','升级存档',async () => {
      if (!confirm('将备份原存档并启用分支格式。升级后需要兼容此格式的程序。确认升级？')) return;
      const result = await request('upgrade',{});
      await refresh(null,null,`已升级，备份：${result.backupPath || '已存在'}`);
    });
    else {
      tool('fork','创建分支',showFork);
      if (b.activeReplayId) tool('progress','重推进度',async () => {
        const result = await request(`replays/${encodeURIComponent(b.activeReplayId)}`);
        await refresh(b.branchId,null,'',result);
      });
      else if (!b.isFormal && !retired(b) && b.headNodeId === n.nodeId) {
        tool('correct','更正状态',showEditor);
        tool('replay','原令重推',showStart);
      }
    }
    tool('compare','对比节点',showCompare);
    if (!b.isFormal && !retired(b) && !b.activeReplayId) {
      const mark = document.createElement('button');
      mark.textContent = trials.has(branchId) ? '改为候选线' : '标为试验线';
      mark.title = '只改变本机显示，不修改战局';
      mark.onclick = () => {
        if (trials.has(branchId)) trials.delete(branchId); else trials.add(branchId);
        select(branchId,n.nodeId);
        try { localStorage.setItem(trialKey,JSON.stringify([...trials])); } catch { notify('标记仅本次有效'); }
      };
      tools.append(mark);
    }
    if (replay && b.activeReplayId === replay.replayId) {
      ctx.openPanel('重推进度'); showReplay(ctx,replay);
    } else if (replay?.status === 'completed') ctx.openPanel('对比节点');
    if (!busy) {
      notify();
      if (n.correction && nodeId && !ctx.history) { ctx.openPanel('更正记录'); showSummary(ctx); }
    }
  }
  function showFork({panel,b,n}) {
    panel.innerHTML = `<h3>从 ${esc(label(n))} 建立沙盒</h3><form>
      <label>分支名称<input name="branchName" required maxlength="80" value="${hour(n.hour)} 修正"></label>
      <button class="tl-primary" id="tl-create">创建并查看分支</button></form>`;
    panel.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const name = e.target.elements.branchName.value.trim();
      run(async () => {
        if (!name) throw Error('请填写分支名称');
        const {branch} = await request('fork', {sourceNodeId:n.nodeId,sourceBranchId:b.branchId,name,
          expectedVersion:b.revision,expectedHeadNodeId:b.headNodeId});
        await refresh(branch.branchId,null,'已建立沙盒，可更正状态或重推。');
      });
    };
  }
  async function refresh(branchId, nodeId, text, replay) {
    const url = `nodes?limit=200&campaignId=${encodeURIComponent(campaignId)}`;
    const data = await request(url);
    while (data.page.hasMore) {
      const part = await request(`${url}&cursor=${encodeURIComponent(data.page.nextCursor)}`);
      if (!part.nodes.length || part.page.total !== data.page.total) throw Error('节点已变化，请刷新');
      data.nodes.push(...part.nodes); data.page = part.page;
    }
    data.map = new Map(data.nodes.map(n => [n.nodeId,n]));
    const formal = data.formal;
    $('tl-official').textContent = `正式 · ${hour(formal.hour)} / ${short(formal.headNodeId)}`;
    // 同一会话内保留上下文引用，完成重推后直接比较最新节点。
    ctx ??= {body,run,select,refresh,get:request,post:request,locate,trials};
    Object.assign(ctx, {data, refreshing:true});
    body.hidden = refreshBtn.hidden = false;
    select(branchId || formal.branchId,nodeId,replay);
    ctx.refreshing = false;
    notify(text);
  }
  refreshBtn.onclick = () => {
    void review.refresh();
    if(manage)run(() => refresh(ctx?.b?.branchId,ctx?.b?.isFormal?review.target:undefined));
  };
  dialog.addEventListener('gm-node',()=>{
    if(!dialog.open || busy || !ctx || !review.target)return;
    const formal=ctx.data.branches.find(b=>b.isFormal);
    if(ctx.n.nodeId===review.target && ctx.b===formal)return;
    ctx.refreshing=true;
    try{select(formal.branchId,review.target)}finally{ctx.refreshing=false}
  });
}
