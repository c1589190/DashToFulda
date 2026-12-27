import { intelMap, level, locate, keyOf, centerOf } from "./intel-map.js";
import { intelEditor } from "./intel-editor.js";

import { make, seatName, sideName, showDetail, source, status, time } from "./intel-detail.js";
const progress = {
  partial: "部分完成",
  completed: "已完成",
  aborted: "已中止",
  "not-executed": "未执行",
  "pending-approval": "待批准",
  "in-progress": "进行中",
};

export function installIntel(grid, vectors, selectedKey, south, branch) {
  const dialog = document.createElement("dialog");
  dialog.id = "intel";
  dialog.setAttribute("aria-label", "GM 情报态势");
  dialog.innerHTML = `<div class="i-bar"><b>情报态势</b><small>GM</small>
    <select id="i-view" aria-label="情报视角"><option value="gm">裁判全图</option></select>
    <select id="i-node" aria-label="查看节点"></select>
    <button id="i-refresh">刷新</button><button id="i-sample">查看样例</button>
    <span id="i-mode"></span><button id="i-close" aria-label="关闭情报态势">×</button></div>
    <div class="i-body"><div class="i-stage">
      <canvas id="i-map"></canvas>
      <div class="i-tools"><label><input type="checkbox" checked data-layer="ranges">可能活动区</label><label><input type="checkbox" checked data-layer="coverage">侦察覆盖</label><label><input type="checkbox" checked data-layer="units">部队</label><label><input type="checkbox" data-layer="history">历史观察点</label></div>
      <div class="i-zoom"><button id="i-minus">−</button><button id="i-fit">复位</button><button id="i-plus">＋</button></div>
      <div class="i-key">◇ 敌情　▭ 已识别部队　<span>▧ 已查范围</span>　虚线为最后已知</div>
    </div><div class="i-side">
    <div id="i-tabs"><button data-tab="contacts">敌情</button><button data-tab="reports">报告</button><button data-tab="tasks">侦察</button><button data-tab="candidates" hidden>接敌</button></div>
    <div id="i-actions"><button id="i-add">＋ 新建</button><button id="i-undo">撤销</button><input id="i-file" type="file" accept="application/json,.json" hidden><button id="i-import">导入</button><button id="i-export">导出草稿</button></div>
    <div id="i-scroll"><div id="i-edit" hidden></div><div id="i-detail"></div>
      <input type="search" id="i-search" aria-label="筛选情报" placeholder="编号、番号、描述或兵种"><div id="i-list"></div></div>
    <div id="i-note" role="status"></div></div></div>`;
  document.body.append(dialog);
  const $ = (id) => dialog.querySelector("#i-" + id);
  for (const side of ["red", "blue"]) {
    $("view").add(new Option(sideName(side) + " · 综合", side));
    for (const region of south ? ["hq", "fulda", "northag", "south"] : ["hq", "fulda", "northag"]) {
      const seat = `${side}:${region}`;
      $("view").add(new Option(`${sideName(side)} · ${seatName(seat)}`, seat));
    }
  }
  let map,
    editor,
    data,
    selected,
    tab = "contacts",
    sample = false,
    request = 0;
  function choose(id, center = true) {
    selected = id;
    tab = "contacts";
    editor.close();
    render();
    $("scroll").scrollTop = 0;
    const u = data.contacts.find((c) => keyOf(c) === id);
    if (u && center) map.focus(locate(u), u.possibleActivityArea?.radiusKm || 12);
  }
  function list() {
    const box = $("list");
    box.replaceChildren();
    const term = $("search").value.trim().toLowerCase();
    function row(text, sub, action, active = false) {
      if (!`${text} ${sub}`.toLowerCase().includes(term)) return;
      const b = make("button", text, "i-row");
      b.append(make("small", sub));
      b.onclick = action;
      b.setAttribute("aria-pressed", String(active));
      box.append(b);
    }
    if (tab === "contacts")
      for (const u of data.contacts) {
        row(
          `${sideName(u.side)}报　${u.id} · ${u.designation || u.suspectedArm || "未知目标"}`,
          `L${level(u)} · ${time(u.lastObservedHour)} · ${status[u.status]}　${u.description}`,
          () => choose(keyOf(u)),
          selected === keyOf(u),
        );
      }
    if (tab === "reports")
      for (const r of [...data.reports].reverse()) {
        row(
          `${time(r.hour)} · ${sideName(r.side)} ${source[r.source] ?? r.source} · ${r.id}`,
          `${r.seats.map(seatName).join("/")}　${r.description ?? "未附描述"}`,
          () => {
            if (r.unit) choose(`${r.side}:${r.unit}`);
            else {
              $("detail").textContent = r.description ?? r.id;
              $("scroll").scrollTop = 0;
            }
          },
        );
      }
    if (tab === "tasks")
      for (const t of data.tasks) {
        row(
          `${t.taskId} · ${progress[t.status] ?? t.status}`,
          `${sideName(t.seat.split(":")[0])}${seatName(t.seat)}　覆盖 ${Math.round(t.coveredFraction * 100)}% ${t.negativeFinding ? "· 已查区域未发现" : ""}`,
          () => {
            const a = t.actualCoverage[0] ?? t.requestArea;
            map.focus(centerOf(a), a?.radiusKm);
            $("detail").textContent = [
              t.taskId,
              t.reason,
              `实查 ${t.actualCoverage.length} 个区域`,
              t.uncovered ? "仍有未查区域" : "",
            ]
              .filter(Boolean)
              .join(" · ");
            $("scroll").scrollTop = 0;
          },
        );
      }
    if (tab === "candidates")
      for (const c of data.candidates ?? []) {
        const a = data.units.find((u) => u.id === c.red),
          b = data.units.find((u) => u.id === c.blue);
        row(
          `${a?.name ?? c.red} / ${b?.name ?? c.blue}`,
          `${time(c.atHour)} · ${c.distanceKm} km · ${c.sameCorridor ? "同一走廊" : "距离接近"}`,
          () => {
            if (a && b) map.focus(centerOf({ points: [a.location, b.location] }), Math.max(8, c.distanceKm));
            $("detail").textContent = "裁判复核候选 · 双方识别情况须另行裁定";
            $("scroll").scrollTop = 0;
          },
        );
      }
    if (!box.childElementCount)
      box.append(
        make(
          "p",
          term
            ? "无匹配记录"
            : tab === "candidates"
              ? "此时点无已记录的轮末接敌候选。"
              : tab === "tasks"
                ? "此时点无侦察回执。选择带“侦察”的节点查看已发布任务。"
                : "该视角尚无已发布情报。可切换节点或查看独立样例。",
          "i-empty",
        ),
      );
  }
  function render() {
    if (tab === "candidates" && data.view !== "gm") tab = "contacts";
    for (const b of dialog.querySelectorAll("[data-tab]")) {
      b.hidden = b.dataset.tab === "candidates" && data.view !== "gm";
      const name = b.dataset.tab;
      b.setAttribute("aria-pressed", String(tab === name));
      b.textContent =
        { contacts: "敌情", reports: "报告", tasks: "侦察", candidates: "接敌" }[name] +
        " " +
        (data[name]?.length ?? 0);
    }
    $("actions").hidden = data.view !== "gm";
    $("undo").disabled = $("export").disabled = !editor.count();
    $("mode").textContent =
      `${sample ? "独立样例" : data.key.endsWith("-recon") ? "侦察发布" : "正式节点"} · ${time(data.hour)}`;
    $("note").textContent =
      data.view === "gm"
        ? `本页草稿 ${editor.count()} 次操作 · 刷新浏览器前请导出，含裁判私有信息。`
        : `当前查看${$('view').selectedOptions[0]?.textContent}当时所见 · 生效 ${time(data.hour)} · 关闭返回主持视角`;
    showDetail($("detail"), tab === "contacts" && data.contacts.find((c) => keyOf(c) === selected), data, editor);
    list();
    map.set(data, selected);
  }
  async function load(node) {
    const ticket = ++request,
      view = $("view").value;
    dialog.classList.add("i-loading");
    $("note").textContent = "读取情报…";
    $("search").value = "";
    editor.close();
    selected = null;
    $('detail').replaceChildren();$('list').replaceChildren();
    if(!sample && node===null){
      $('node').replaceChildren();$('mode').textContent='尚无发布资料';$('note').textContent='当前为轮内记录，请返回时间线选择已发布的侦察或正式节点。';return;
    }
    try {
      const res = await fetch(
        sample ? "/intel-sample.json" : `/api/intelligence?${new URLSearchParams({ node, view, ...(branch?{branch}:{}) })}`,
        branch && !sample ? {headers:{'x-fulda-workbench':'local'}} : undefined,
      );
      if ([401,403].includes(res.status)){document.body.replaceChildren('查看权限已变化，请刷新重新登录。');return;}
      if (!res.ok) throw Error();
      const frame = await res.json();
      if (ticket !== request) return;
      if (sample) {
        frame.view = view;
        if (view !== "gm") {
          const side = view.split(":")[0];
          const match = (s) => s === view || view === s.split(":")[0];
          frame.contacts = frame.contacts.filter((u) => u.seats.some(match));
          frame.units = frame.units.filter((u) => u.side === side);
          frame.reports = frame.reports.filter((r) => r.seats.some(match));
          frame.tasks = frame.tasks.filter((t) => match(t.seat));
          delete frame.links;
        }
      } else {
        if (frame.activeSeats) for (const option of $('view').options) {
          option.hidden = option.value.includes(':') && !frame.activeSeats.includes(option.value);
        }
        $("node").replaceChildren(
          ...frame.frames.map((f) => new Option(`${time(f.hour)} · ${f.recon ? "侦察" : "正式"}`, f.key)),
        );
        $("node").value = node;
      }
      $("node").hidden = sample || dialog.classList.contains('i-inline');
      $("node").disabled = $("node").hidden;
      $("sample").textContent = sample ? "返回战局" : "查看样例";
      if (dialog.classList.contains('i-inline') && tab === 'tasks' && !frame.tasks.length) tab = 'contacts';
      editor.load(frame);
      data = editor.current();
      dialog.classList.remove("i-loading");
      render();
      if (data.contacts.length) {
        const u = data.contacts.find(locate);
        if (u) map.focus(locate(u), Math.max(35, u.possibleActivityArea?.radiusKm ?? 0));
      } else map.reset();
    } catch (err) {
      if (ticket === request) {
        $("note").textContent = "未能读取情报。请刷新或切换节点。";
        $("mode").textContent = "读取失败";
      }
    }
  }
  let initializing;
  async function open(inline) {
    const ticket = ++request;
    const key = selectedKey();
    dialog.classList.toggle('i-inline', inline);
    dialog.classList.add('i-loading');
    $('sample').hidden = $('node').hidden = inline;
    $('mode').textContent = '读取情报…';
    if (!dialog.open) {
      (inline ? document.getElementById('stage') : document.body).append(dialog);
      if (inline) dialog.show(); else dialog.showModal();
    }
    try {
      if (!map) {
        initializing ??= intelMap(
          $("map"),
          grid,
          vectors,
          (id) => choose(id, false),
          (p) => editor.place(p),
        );
        const ready = await initializing;
        if (ticket !== request || !dialog.open) return;
        map = ready;
        editor = intelEditor($("edit"), map, (id) => {
          data = editor.current();
          choose(id);
        }, south);
      }
      sample = false;
      tab = inline ? 'tasks' : 'contacts';
      await load(key);
    } catch {
      initializing = undefined;
      if (ticket === request) $('note').textContent = '地图加载失败，请关闭后重试。';
    }
  }
  function close() {
    request++;
    editor?.close();
    dialog.close();
  }
  document.getElementById('intel-toggle').onclick = () => dialog.open ? close() : open(false);
  $('close').onclick = close;
  dialog.onclose = () => { if (!dialog.open) { request++; editor?.close(); } };
  $("sample").onclick = () => {
    sample = !sample;
    load($("node").value);
  };
  $("node").onchange =
    $("view").onchange =
    $("refresh").onclick =
      () => load(dialog.classList.contains('i-inline') ? selectedKey() : $('node').value || selectedKey());
  $("minus").onclick = () => map.magnify(0.7);
  $("plus").onclick = () => map.magnify(1.4);
  $("fit").onclick = () => map.reset();
  $("add").onclick = () => {
    editor.edit();
    $("scroll").scrollTop = 0;
  };
  $("undo").onclick = () => editor.undo();
  $("export").onclick = () => editor.download();
  $("import").onclick = () => $("file").click();
  $("file").onchange = async () => {
    const file = $("file").files[0];
    $("file").value = "";
    if (!file) return;
    const ticket = request;
    try {
      const text = await file.text();
      if (ticket === request) editor.restore(text);
    } catch {
      $("note").textContent = "导入失败，请检查草稿格式、战局、节点及版本。";
    }
  };
  $("search").oninput = list;
  for (const b of dialog.querySelectorAll("[data-tab]"))
    b.onclick = () => {
      editor.close();
      tab = b.dataset.tab;
      $("search").value = "";
      render();
    };
  for (const c of dialog.querySelectorAll("[data-layer]")) c.onchange = () => map.layer(c.dataset.layer, c.checked);
  return { changeNode(recon) {
    if (recon) void open(true);
    else if (dialog.open) close();
  } };
}
