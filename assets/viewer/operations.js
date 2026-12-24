const status = {
  ready: '准备中',
  waiting: '等待重试',
  calling: '请求中',
  applying: '处理回复',
  running: '执行中',
  paused: '待主持人处理',
  cancelled: '已取消',
  failed: '失败',
  interrupted: '中断待核对',
  queued: '等待执行实例',
  finished: '已完成',
  completed: '已完成',
};
const issue = {
  NO_SOURCE: '没有可用日志源',
  NO_EVIDENCE: '此范围没有记录，不能据此判断是否执行',
  ROTATED: '日志已轮转，早期记录可能不全',
  TRUNCATED: '部分记录被截短',
  INVALID_LINE: '有旧格式或损坏记录未纳入',
  FILE_LIMIT: '跳过超限文件',
  ROW_LIMIT: '只显示最近 5000 条，请缩小范围',
  SOURCE_UNAVAILABLE: '部分来源不可读',
  SOURCE_CHANGED: '日志正在写入，建议刷新',
  REQUEST_GAP: '范围内请求与返回数量不同，部分用量无法核对',
};
const outcome = {
  ok: '正常',
  started: '开始',
  failed: '失败',
  completed: '完成',
  duplicate: '重复',
  recovered: '恢复',
  ignored: '忽略',
  rejected: '拒绝',
};
const clock = (time) => (time ? new Date(time).toLocaleString('zh-CN', { hour12: false }) : '—');
const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const usage = (calls, known, tokens) =>
  !calls
    ? '尚未调用'
    : `${Number(calls)} 次调用${known ? ` · 已知 ${Number(tokens)} Token` : ''}${calls > known ? ` · ${calls - known} 次用量未知` : ''}`;
const good = (state) =>
  ['finished', 'completed'].includes(state) ? 'success' : ['paused', 'interrupted', 'failed'].includes(state) ? 'warn' : '';
const buttons = (job) => {
  if (!job.version || ['finished', 'cancelled'].includes(job.status)) return '';
  const manual = ['paused', 'interrupted'].includes(job.status);
  return `${manual ? '<button data-act="check">核对回执</button>' : ''}
    ${manual && !job.progress.some((p) => p.needsReview) ? '<button data-act="retry">重试未完成席位</button>' : ''}
    <button data-act="cancel">取消任务</button>`;
};
function task(job, index) {
  const completed = job.progress.filter((p) => p.status === 'completed').length;
  return `<article data-job="${index}"><div class="ops-line"><b>H+${esc(job.openingHour)} · ${job.stage === 'recon' ? '侦察' : '正式命令'}</b>
    <strong class="${good(job.status)}">${status[job.status] ?? '待核对'}</strong><small>${esc(job.operationId)}</small>
    <span class="ops-spacer"></span>${buttons(job)}</div>
    <p>${job.progress.length ? `已确认 ${completed} / ${job.progress.length} 席　` : ''}${usage(job.calls, job.callsWithUsage, job.reportedTokens)}　${clock(job.updatedAt)}</p>
    ${job.status === 'paused' ? `<p class="warn">${job.errorCode === 'AGENT_MODEL_TIMEOUT' ? '模型响应超时。请先核对回执，重试仅处理未确认的席位。' : esc(job.errorCode)}</p>` : ''}
    ${job.status === 'queued' ? '<p>需要已加载相应席位模型的 MCP 服务接管。</p>' : ''}
    <div class="ops-seats">${job.progress
      .map(
        (p) => `<div><b>${esc(p.seat)}</b> · <strong class="${good(p.status)}">${status[p.status] ?? '待核对'}</strong>
    <p>${usage(p.calls, p.withUsage, p.tokens)}</p><small>重试 ${esc(p.retries)} 次 ${p.nextAt ? ` · 下次 ${clock(p.nextAt)}` : ''} ${esc(p.errorCode)}</small>
    ${p.needsReview ? '<p class="warn">写入结果未知，请核对回执</p>' : ''}</div>`,
      )
      .join('')}</div></article>`;
}
function layout() {
  return `<div class="ops-bar"><h2 id="ops-title">运行诊断</h2><button id="ops-jobs" aria-pressed="true">AI 任务</button>
    <button id="ops-logs" aria-pressed="false">诊断日志</button><span class="ops-spacer"></span>
    <button id="ops-refresh">刷新</button><button id="ops-close" aria-label="关闭运行诊断">×</button></div>
    <form id="ops-filter" hidden><label>游戏时间 H+<input type="number" name="hour" min="0" step="any" placeholder="全部"></label>
    <label>模块<input name="operation" placeholder="如 runtime"></label>
    <label>级别<select name="level"><option value="">全部</option>${['error', 'warn', 'info', 'debug'].map((k) => `<option>${k}</option>`).join('')}</select></label>
    <label>试算编号<input name="trialId"></label><label>错误码<input name="errorCode"></label>
    <label>现实时间起<input type="datetime-local" name="from"></label><label>现实时间止<input type="datetime-local" name="to"></label>
    <label>日志来源<select name="archive"><option value="">当前日志</option></select></label>
    <div class="ops-line"><button class="primary">筛选</button><button type="reset">重置</button>
    <button type="button" id="ops-archive">归档整轮</button><button type="button" id="ops-export">导出报告</button></div></form>
    <div id="ops-note" role="status"></div><div id="ops-content"></div>`;
}
function logs(data) {
  const s = data.stats;
  return `<div class="ops-stats">${[
    ['记录', s.total],
    ['失败 / 拒绝记录', s.failures],
    ['调用', s.calls],
    ['已知 Token', s.knownTokens],
    ['用量未知', s.unknownUsage],
  ]
    .map(([label, n]) => `<div><small>${label}</small><b>${n}</b></div>`)
    .join('')}</div>
    <p>可见记录范围：${clock(data.first)} — ${clock(data.last)}　${Object.entries(s.phases)
      .map(([phase, ms]) => `${esc(phase)} ${ms} ms`)
      .join(' · ')}</p>
    <p class="warn">${data.warnings.map((w) => issue[w]).join('；')}</p>
    ${data.records
      .map(
        (
          r,
        ) => `<div class="ops-record"><small>${clock(r.ts)}</small><b>${r.gameHour === undefined ? '—' : `H+${r.gameHour}`}</b>
      <span>${esc(r.event)} ${r.repetitions ? `× ${r.repetitions}` : ''}<small>${esc(r.phase)} ${esc(r.trialId)}</small></span>
      <span class="${['warn', 'error'].includes(r.level) ? 'warn' : ''}">${esc(r.level)} · ${outcome[r.result]}<small>${esc(r.errorCode)} ${{ changed: '已改变正式状态', unchanged: '正式状态未变', unknown: '正式状态待核对' }[r.formalState] ?? ''}</small></span>
      <span>${r.durationMs === undefined ? '—' : `${r.durationMs} ms`}</span></div>`,
      )
      .join('')}
    <div class="ops-line"><button id="ops-first">首页</button><button id="ops-next" ${data.next ? '' : 'disabled'}>下一页</button></div>`;
}
export function installOperations() {
  const dialog = document.getElementById('ops-desk'),
    toggle = document.getElementById('ops-toggle');
  const q = (id) => dialog.querySelector('#ops-' + id);
  let session, timer, busy, tab, jobs;
  toggle.hidden = false;
  function filters() {
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(q('filter')))
      if (value) query.set(key, ['from', 'to'].includes(key) ? new Date(value).toISOString() : value.trim());
    return query;
  }
  async function request(path, body) {
    const res = await fetch('/api/runtime/operations/' + path, {
      method: body ? 'POST' : 'GET',
      signal: session.signal,
      cache: 'no-store',
      headers: { 'X-Fulda-Workbench': 'local', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw Error(data.message || '操作失败，请刷新核对');
    return data.result;
  }
  async function load(action = '', args) {
    if (busy || !dialog.open) return;
    const active = session;
    busy = true;
    const content = q('content'),
      note = q('note');
    note.textContent = '';
    try {
      if (tab === 'jobs') {
        const list = await request('jobs', args);
        if (active !== session) return;
        if (JSON.stringify(jobs) !== JSON.stringify(list))
          content.innerHTML = list.map(task).join('') || '<p>当前工作区没有 AI 任务。任务启动后将在此显示各席进度。</p>';
        jobs = list;
      } else {
        let query = filters();
        if (action === 'archive') {
          if (!query.has('hour') || query.has('archive')) throw Error('请在当前日志中指定游戏时间 H+');
          if (!confirm(`归档 H+${query.get('hour')} 的全部可用记录？其他筛选条件不影响归档。`)) return;
          query = new URLSearchParams({ hour: query.get('hour') });
        }
        if (action === 'next') query.set('cursor', args);
        const data = await request(
          `${action === 'export' ? 'export' : action === 'archive' ? 'archive' : 'diagnostics'}?${query}`,
          action === 'archive' ? {} : undefined,
        );
        if (active !== session) return;
        if (action === 'export') {
          const link = document.createElement('a');
          link.download = 'diagnostics.json';
          link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 10000);
          return;
        }
        const source = q('filter').elements.archive;
        source.replaceChildren(
          new Option('当前日志', ''),
          ...data.archives.map((id) => new Option(`归档 · ${id.slice(0, 8)}`, id)),
        );
        source.value = query.get('archive') || '';
        if (action === 'archive') {
          note.textContent = `已归档 · ${data.archiveId.slice(0, 8)}`;
          return;
        }
        content.innerHTML = logs(data);
        content.scrollTop = 0;
        q('next').onclick = () => load('next', data.next);
        q('first').onclick = () => load();
      }
    } catch (error) {
      if (active !== session) return;
      if (action !== 'export' && action !== 'archive') {
        content.replaceChildren();
        jobs = null;
      }
      note.textContent = error instanceof TypeError ? '连接中断，请刷新核对操作结果。' : error.message;
    } finally {
      if (session === active) busy = false;
    }
  }
  function show(id) {
    if (busy) return;
    tab = id;
    jobs = null;
    dialog.dataset.tab = id;
    q('content').replaceChildren();
    q('filter').hidden = id !== 'logs';
    for (const k of ['jobs', 'logs']) q(k).setAttribute('aria-pressed', String(id === k));
    load();
  }
  toggle.onclick = () => {
    session = new AbortController();
    busy = false;
    dialog.innerHTML = layout();
    dialog.showModal();
    q('close').onclick = () => dialog.close();
    q('refresh').onclick = () => load();
    for (const id of ['jobs', 'logs']) q(id).onclick = () => show(id);
    q('filter').onsubmit = (e) => {
      e.preventDefault();
      load();
    };
    q('filter').onreset = () => queueMicrotask(() => load());
    q('archive').onclick = () => load('archive');
    q('export').onclick = () => load('export');
    q('content').onclick = (e) => {
      const action = e.target.dataset.act;
      if (!action || busy) return;
      const { operationId, version } = jobs[e.target.closest('article').dataset.job];
      if (action === 'retry' && !confirm('为未完成席位重新授权调用预算，可能产生费用。继续？')) return;
      if (action === 'cancel' && !confirm('停止后续操作？已提交的命令和通信仍然保留。')) return;
      load(action, { operationId, version, action });
    };
    show('jobs');
    timer = setInterval(() => {
      if (tab === 'jobs' && !document.hidden) load();
    }, 2500);
  };
  dialog.onclose = () => {
    clearInterval(timer);
    session?.abort();
    session = jobs = null;
    dialog.replaceChildren();
  };
}
