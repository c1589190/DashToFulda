import { reconPanel } from './recon-preview.js';
import { button, card, el, resultPanel, seatLabel } from './command-cards.js';
import { seatName, sideName } from './intel-detail.js';

export function readWorkbenchToken() {
  const url = new URL(location.href);
  const explicit = url.searchParams.get('token');
  if (explicit !== null) {
    url.searchParams.delete('token');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  // 本机默认使用服务端身份；显式角色链接只在本标签页内沿用。
  try {
    if (explicit !== null) sessionStorage.setItem('dashToFuldaToken', explicit || 'invalid');
    return sessionStorage.getItem('dashToFuldaToken') ?? '';
  } catch { return explicit === null ? '' : explicit || 'invalid'; }
}

function select(id, label, choices, value, change) {
  const control = el('select');
  control.id = id;
  control.ariaLabel = label;
  for (const [key, name] of choices) control.add(new Option(name, key));
  control.value = value;
  control.onchange = () => change(control.value);
  return control;
}
const confirmed = item => ['confirmed', 'frozen'].includes(item.status);
export function installCommandReview({ box, win, toggle, token, campaignId, locate, onPreview, onClearPreview }) {
  let hour, latest, data, request, seat = '', stage = '', sequence = 0;
  const versions = new Map();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const canShow = () => live() || (stage === 'recon' && data?.round.published);
  const live = () => data?.round.openingHour === hour && hour === data?.officialHour && !data.round.published;
  function clear() {
    sequence++;
    request?.abort();
    request = null;
    onClearPreview();
    for (const node of box.querySelectorAll('.preview-result,.review-busy')) node.remove();
    for (const node of box.querySelectorAll('[data-status].command-preview')) delete node.dataset.status;
    delete win.dataset.scope;
    box.dataset.official = 'true';
  }
  function discard() {
    clear();
    versions.clear();
    data = null;
    win.dataset.state = 'idle';
    box.replaceChildren();
  }
  async function get(path, params, accept) {
    const id = sequence;
    request = new AbortController();
    try {
      const query = new URLSearchParams(params);
      if (path !== 'commands' || !latest) query.set('openingHour', hour);
      const response = await fetch(`/api/runtime/${path}?${query}`,
        { headers, signal: request.signal, cache: 'no-store' });
      const body = await response.json();
      if (id !== sequence || win.hidden) return;
      if (!response.ok || !body.ok) throw Error(body.errorCode ?? `HTTP ${response.status}`);
      accept(body.result);
    } catch (error) {
      if (id !== sequence || win.hidden) return;
      discard();
      win.dataset.state = 'error';
      box.append(el('p', `审阅不可用 · ${error.message}`, 'review-error'), button('重新读取', 'review-refresh', load));
    }
  }
  function load() {
    discard();
    if (win.hidden) return;
    win.dataset.state = 'loading';
    box.append(el('p', `正在读取 H+${hour} 命令…`));
    return get('commands', { includePreview: false }, review => {
      const justPublished = latest && review.officialHour === hour && review.round.published && review.round.targetHour === hour;
      if (review.campaignId !== campaignId || (review.round.openingHour !== hour && !justPublished)) throw Error('战局或回合已变化，请刷新地图');
      data = review;
      if (!data.availableSeats.includes(seat)) seat = '';
      if (!stage) stage = data.round.phase.startsWith('recon') ? 'recon' : 'orders';
      win.dataset.state = 'ready';
      render();
    });
  }
  function preview(scope, container, intent, version) {
    clear();
    if (!canShow() || (version && version.version !== intent.currentVersion)) return;
    box.querySelector('.review-trials').open = false;
    const single = scope === 'single';
    const params = single ? { intentId: intent.intentId, intentVersion: version.version } : { scope, stage };
    if (scope === 'seat') params.seat = seat;
    if (scope === 'side') params.side = seat.split(':')[0];
    const busy = el('small', '正在预演…', 'review-busy');
    container.append(busy);
    if (stage === 'recon') return get('commands', { stage, includePreview: false, openingHour: data.round.openingHour }, fresh => {
      if (fresh.campaignId !== campaignId || fresh.round.openingHour !== data.round.openingHour || fresh.officialHour !== data.officialHour) throw Error('战局已变化，请刷新');
      const rows = fresh.intents.filter(i => single ? i.intentId === intent.intentId : scope === 'seat' ? i.seat === seat : scope === 'side' ? i.seat.startsWith(params.side + ':') : true);
      if (!rows.length || rows.some(i => !data.intents.some(old => old.intentId === i.intentId && old.contentDigest === i.contentDigest && old.status === i.status))) throw Error('申请已变化，请刷新');
      busy.remove();
      const panel = reconPanel(rows, locate, onPreview);
      container.append(panel);
      panel.scrollIntoView({ block:'nearest' });
      box.dataset.official = 'false';
    });
    return get(single ? 'command-preview' : 'command-preview-group', params, result => {
      const current = new Map(data.intents.map(item => [item.intentId, item]));
      const matches = member => {
        const record = current.get(member.intentId);
        return record && record.currentVersion === member.intentVersion && record.stage === stage &&
          record.versions.find(v => v.version === member.intentVersion)?.contentDigest === member.contentDigest &&
          (!member.actionIds || member.status === record.status);
      };
      if (!result.previewOnly || result.published || result.officialHour !== hour || result.stage !== stage ||
          (single ? result.intentId !== intent.intentId || !matches(result) :
            result.scope !== scope || result.seat !== params.seat || result.side !== params.side || !result.members.every(matches))) {
        throw Error('预演与当前选择不一致，请重新读取');
      }
      busy.remove();
      const panel = resultPanel(result, locate);
      container.append(panel);
      container.dataset.status = result.status;
      win.dataset.scope = scope;
      box.dataset.official = 'false';
      onPreview(result);
      panel.scrollIntoView({ block: 'nearest' });
    });
  }
  function choose(value, focus) {
    clear();
    versions.clear();
    seat = value;
    if (seat && matchMedia('(max-width: 880px)').matches) {
      win.dataset.collapsed = 'true';
      focus = '#review-seat';
    }
    render();
    box.querySelector(focus)?.focus({ preventScroll: true });
  }
  function render() {
    const seats = data.availableSeats;
    const list = data.intents.filter(item => item.stage === stage);
    const filtered = list.filter(item => !seat || item.seat === seat);
    const ready = seats.filter(key => {
      const entries = list.filter(item => item.seat === key);
      return entries.length && entries.every(confirmed);
    }).length;
    const top = el('div', '', 'review-header');
    top.append(select('review-stage', '命令阶段', [['recon', '侦察'], ['orders', '正式命令']], stage, value => {
      stage = value;
      choose(seat, '#review-stage');
    }), select('review-seat', '席位', [['', '全部席位'], ...seats.map(key => [key, seatLabel(key)])], seat,
      value => choose(value, '#review-seat')), button('刷新', 'review-refresh', load), button('正式盘面', 'review-official', clear));
    const nav = el('details', '', 'review-nav');
    nav.open = win.dataset.collapsed !== 'true';
    nav.ontoggle = () => { if (nav.isConnected) win.dataset.collapsed = String(!nav.open); };
    nav.append(el('summary', `H+${data.round.openingHour} → H+${data.round.targetHour}　已确认 ${ready}/${seats.length} 席 待澄清 ${list.filter(i => i.status === 'needs_clarification').length} 条`));
    for (const side of ['blue', 'red']) {
      const row = el('div', '', `seat-strip ${side}`);
      row.append(el('b', sideName(side)));
      for (const key of seats.filter(key => key.startsWith(`${side}:`))) {
        const entries = list.filter(item => item.seat === key);
        const marker = !entries.length ? '—' : entries.every(confirmed) ? '✓' : entries.some(i => i.status === 'needs_clarification') ? '!' : '待';
        const btn = button(`${seatName(key)} ${marker}`, 'seat-choice', () => choose(key, `[data-key="${key}"]`));
        btn.dataset.key = key;
        btn.ariaLabel = `${seatLabel(key)} ${entries.length} 条命令`;
        btn.setAttribute('aria-pressed', key === seat);
        row.append(btn);
      }
      if (row.children.length > 1) nav.append(row);
    }
    const controls = el('div', '', 'scope-list');
    const joint = el('div', '', 'command-preview');
    for (const [scope, title] of [['seat', '本席'], ['side', '本方'], ['campaign', '全局']]) {
      if (scope !== 'seat' && !data.canReviewCampaign) continue;
      const run = button(`${title}预演`, `run-${scope}`, () => preview(scope, joint));
      run.disabled = !canShow() || (!seat && scope !== 'campaign');
      if (run.disabled) run.title = live() ? '请先选择席位' : '历史节点只读';
      controls.append(run);
    }
    const trials = el('details', '', 'review-trials');
    trials.append(el('summary', `正式试算 · ${data.trials.length}`));
    trials.ontoggle = () => { if (trials.open && trials.isConnected) clear(); };
    for (const trial of data.trials) trials.append(el('p', `${trial.trialId} · ${trial.status} · ${trial.createdAt}`), el('pre', JSON.stringify(trial.summary ?? trial.errorCode ?? '', null, 2)));
    box.replaceChildren(top, nav, controls, joint, trials);
    if (!live()) box.append(el('p', data.round.openingHour !== hour
      ? `H+${hour} 下一轮尚未开启，当前只读显示上一轮已发布命令`
      : `历史节点只读 · 正式时间 H+${data.officialHour}`, 'review-warning'));
    if (!filtered.length) box.append(el('p', '该阶段暂无命令记录', 'review-empty'));
    for (const intent of filtered) {
      const create = () => card(intent, versions.get(intent.intentId) ?? intent.currentVersion, {
        live: canShow(), locate,
        run: (record, version, target) => preview('single', target, record, version),
        select(value) {
          clear();
          versions.set(intent.intentId, value);
          const next = create();
          article.replaceWith(next);
          article = next;
          next.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        },
      });
      let article = create();
      box.append(article);
    }
    box.scrollTop = 0;
  }
  win.addEventListener('workspace-toggle', event => {
    if (event.detail) load();
    else { discard(); document.getElementById('review-toggle').focus(); }
  });
  win.addEventListener('keydown', event => { if (event.key === 'Escape') toggle(false); });
  matchMedia('(max-width: 880px)').addEventListener('change', event => {
    const nav = box.querySelector('.review-nav');
    if (nav && seat) nav.open = !event.matches;
  });
  window.addEventListener('pageshow', event => { if (event.persisted && !win.hidden) load(); });
  window.addEventListener('pagehide', discard);
  return {
    clear() { if (data) clear(); },
    changeNode(next, isLatest, recon = false) {
      hour = next; latest = isLatest; stage = recon ? 'recon' : ''; seat = ''; load();
    },
  };
}
