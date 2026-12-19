import { readDraft } from "./intel-draft.js";
import { keyOf, locate } from "./intel-map.js";

// Edits are a GM working copy. Never modify an issued report or the official save.
export function intelEditor(box, map, refresh, south) {
  const drafts = new Map();
  let frame, form;
  function key() {
    return JSON.stringify([frame.campaignId, frame.key, frame.view, frame.revision]);
  }
  function stack() {
    return drafts.get(key()) ?? [];
  }
  function close() {
    form = null;
    map.place(false);
    box.replaceChildren();
    box.hidden = true;
  }
  function place(p) {
    if (!form) return;
    form.elements.lon.value = p.lon.toFixed(5);
    form.elements.lat.value = p.lat.toFixed(5);
    map.place(false);
    form.querySelector("[data-pin]").textContent = "地图选点";
  }
  function save(unit, links, action) {
    const next = structuredClone(current());
    next.contacts = next.contacts.filter((u) => keyOf(u) !== keyOf(unit));
    next.contacts.unshift(unit);
    next.links = next.links.filter((l) => l.side !== unit.side || l.intelUnitId !== unit.id);
    if (links.length) next.links.push({ side: unit.side, intelUnitId: unit.id, targetUnitIds: links, kind: "true" });
    const siblings = next.contacts.filter((u) => u.side === unit.side && u.id !== unit.id);
    if (action.merge) {
      const merged = siblings.find((u) => u.id === action.merge);
      merged.status = "merged";
      merged.mergedInto = unit.id;
      merged.history.push({ atHour: frame.hour, change: `草稿 · 合并入 ${unit.id}` });
      for (const l of next.links.filter((l) => l.side === unit.side && l.intelUnitId === merged.id)) {
        next.links.push({ ...l, intelUnitId: unit.id, kind: "merged" });
      }
    }
    if (action.split) {
      const child = structuredClone(unit);
      child.id = action.split;
      child.splitFrom = [unit.id];
      child.designation = "";
      child.identification = "presence";
      child.history = [{ atHour: frame.hour, change: `草稿 · 从 ${unit.id} 拆出` }];
      next.contacts.push(child);
    }
    drafts.set(key(), [...stack(), next]);
    close();
    refresh(keyOf(unit));
  }
  function current() {
    return stack().at(-1) ?? frame;
  }
  function edit(u) {
    if (frame.view !== "gm") return;
    close();
    box.hidden = false;
    box.innerHTML = `<form class="i-form">
      <b>${u ? "修订情报" : "新增情报"} · GM 草稿</b>
      <label>所属阵营<select name="side"><option value="blue">蓝方</option><option value="red">红方</option></select></label>
      <label>情报编号<input name="id" required maxlength="60"></label>
      <label>显示名称 / 番号<input name="designation" maxlength="80"></label>
      <label>兵种<input name="suspectedArm" maxlength="32"></label>
      <label>识别等级<select name="identification"><option value="signs">L1 活动迹象</option><option value="presence">L2 确认存在</option><option value="partial">L3 部分掌握</option><option value="full">L4 充分掌握</option></select></label>
      <label>可信度<select name="confidence"><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label>
      <label>估计规模<input name="size" maxlength="60"></label><label>动向<input name="movement" maxlength="160"></label>
      <label>经度<input type="number" name="lon" min="-180" max="180" step="any"></label>
      <label>纬度<input type="number" name="lat" min="-85" max="85" step="any"></label>
      <label>活动半径 km<input type="number" name="radius" min="0" max="1000" step="any"></label><button data-pin type="button">地图选点</button>
      <label class="wide">自然语言描述<textarea name="description" required maxlength="2000" rows="3"></textarea></label>
      <div class="wide">报告范围　<label><input type="checkbox" name="regions" value="fulda">富尔达</label> <label><input type="checkbox" name="regions" value="northag">北德</label> <label><input type="checkbox" name="regions" value="south">南德</label> <label><input type="checkbox" name="regions" value="hq">总部</label></div>
      <label class="wide">真实目标关联 · 仅 GM 可见<select name="targets" multiple size="3"></select></label>
      ${u ? `<label>合并入本条<select name="merge"><option value="">无</option></select></label><label>拆出新编号<input name="split" maxlength="60"></label>` : ""}
      <small class="wide" role="alert"></small><button type="button" data-cancel>取消</button><button class="active">保存草稿</button>
      </form>`;
    form = box.querySelector("form");
    if (!south) form.querySelector('input[value="south"]').parentElement.remove();
    const fields = form.elements;
    if (u) {
      for (const name of [
        "id",
        "side",
        "designation",
        "suspectedArm",
        "size",
        "description",
        "movement",
        "confidence",
        "identification",
      ])
        if (u[name]) fields[name].value = u[name];
      fields.side.disabled = true;
      fields.id.readOnly = true;
      const p = locate(u);
      if (p) place(p);
      fields.radius.value = u.possibleActivityArea?.radiusKm ?? u.estimatedPosition?.errorRadiusKm ?? "";
      for (const other of current().contacts)
        if (other.side === u.side && other.id !== u.id && !other.mergedInto)
          fields.merge.add(new Option(other.id, other.id));
    }
    for (const name of ["lon", "lat", "radius"]) fields[name].defaultValue = fields[name].value;
    for (const input of fields.regions) input.checked = !u || u.seats.includes(`${u.side}:${input.value}`);
    function targets() {
      fields.targets.replaceChildren();
      const ids = current()
        .links.filter((l) => l.side === u?.side && l.intelUnitId === u?.id)
        .flatMap((l) => l.targetUnitIds);
      for (const unit of current().units)
        if (unit.side !== fields.side.value)
          fields.targets.add(new Option(unit.name, unit.id, false, ids.includes(unit.id)));
      for (const id of new Set(ids))
        if (!current().units.some((unit) => unit.id === id)) fields.targets.add(new Option(id, id, false, true));
    }
    targets();
    fields.side.onchange = targets;
    form.querySelector("[data-cancel]").onclick = close;
    form.querySelector("[data-pin]").onclick = (e) => {
      map.place(true);
      e.target.textContent = "点击地图定位";
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const warn = (text) => (form.querySelector("small").textContent = text);
      const values = Object.fromEntries(new FormData(form));
      const side = fields.side.value;
      const id = values.id.trim();
      const split = values.split?.trim();
      const used = (x) => current().contacts.some((c) => c.side === side && c.id === x);
      if (!id || (!u && used(id)) || (split && used(split))) return warn("情报编号不能为空或重复");
      if (split && values.merge) return warn("请分两次执行合并和拆分");
      const seats = new FormData(form).getAll("regions").map((r) => `${side}:${r}`);
      if (!seats.length) return warn("至少选择一个接收席位");
      if (!values.description.trim()) return warn("请输入情报描述");
      if (Boolean(values.lon) !== Boolean(values.lat) || (!values.lon && values.radius)) return warn("请补全位置");
      if (values.identification === "full" && (!values.designation.trim() || !values.movement.trim() || !values.lon))
        return warn("L4 需要确认番号、位置和动向");
      const point = values.lon ? { lon: Number(values.lon), lat: Number(values.lat) } : undefined;
      const radiusKm = Number(values.radius);
      const moved = !u || ["lon", "lat", "radius"].some((field) => fields[field].value !== fields[field].defaultValue);
      const unit = {
        ...u,
        id,
        side,
        seats,
        status: moved ? "active" : u.status,
        stale: moved ? false : u.stale,
        lastObservedHour: moved ? frame.hour : u.lastObservedHour,
        history: [
          ...(u?.history ?? []),
          { change: "GM 草稿", atHour: frame.hour, description: values.description, estimatedPosition: point },
        ],
        estimatedPosition: moved ? point && { ...point, errorRadiusKm: radiusKm } : u.estimatedPosition,
        possibleActivityArea: moved
          ? point && radiusKm
            ? { kind: "circle", center: point, radiusKm }
            : undefined
          : u.possibleActivityArea,
      };
      for (const name of [
        "designation",
        "description",
        "suspectedArm",
        "size",
        "movement",
        "confidence",
        "identification",
      ])
        unit[name] = values[name].trim();
      save(unit, new FormData(form).getAll("targets"), { split, merge: values.merge });
    };
    box.scrollIntoView({ block: "nearest" });
  }
  function download() {
    const { campaignId, key: node, hour, contacts, links, revision } = current();
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { kind: "gm-intelligence-draft", campaignId, node, hour, revision, contacts, links },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `GM-情报草稿-${node}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function restore(text) {
    const next = readDraft(frame, text);
    drafts.set(key(), [...stack(), next]);
    close();
    refresh();
  }
  return {
    edit,
    close,
    place,
    download,
    restore,
    current,
    load(f) {
      close();
      frame = f;
    },
    count: () => stack().length,
    undo() {
      stack().pop();
      close();
      refresh();
    },
  };
}
