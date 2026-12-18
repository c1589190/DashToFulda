"""Special-case formation additions for compressed legacy labels."""

from __future__ import annotations

from .tree import q_est
from .base_builder import BaseBuilder


def ensure_special_structure(builder: BaseBuilder) -> None:
    """Add template-required placeholder units when legacy entries are only descriptive."""
    uid = builder.facts["motherId"]
    country = builder.facts["country"]
    system = builder.facts["system"]
    # East German reserve/mobilization divisions: old subunits only describe projected regiments.
    if uid in {"WP-19MSD", "WP-20MSD", "WP-10MSD", "WP-17MSD"}:
        # Keep the mobilization cadre node(s) from legacy subunits; add projected generic regiments.
        for idx in range(1, 4):
            builder.add_entry(f"拟编第{idx}摩步团", counts={}, location="本土动员", note="按三摩步团、一坦克团建模，不倒填晚期番号；详见review.md", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编坦克团", counts={}, location="本土动员", note="按三摩步团、一坦克团建模，不倒填晚期番号", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编炮兵团", counts={}, location="随师形成", note="按同类摩步师炮兵模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编防空导弹团", counts={}, location="随师形成", note="按同类摩步师防空模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编侦察营", counts={}, location="随师形成", note="按同类摩步师保障模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编工兵营", counts={}, location="随师形成", note="按同类摩步师保障模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编通信营", counts={}, location="随师形成", note="按同类摩步师保障模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编后勤与维修分队", counts={}, location="随师形成", note="按同类摩步师保障模板估算", locator="template:reserve MSD", forced_estimate=True)
        builder.add_entry("拟编防化分队", counts={}, location="随师形成", note="按同类摩步师保障模板估算", locator="template:reserve MSD", forced_estimate=True)
    # East German division support units absent from the compressed legacy subunit labels.
    elif uid in {"WP-4MSD", "WP-11MSD", "WP-8MSD", "WP-1MSD", "WP-7PD", "WP-9PD"}:
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, branch_note in [
            ("师属反坦克营", "反坦克"),
            ("师属火箭炮营", "火箭炮"),
            ("师属侦察营", "侦察"),
            ("师属工兵营", "工兵"),
            ("师属通信营", "通信"),
            ("师属防化分队", "防化"),
            ("师属维修分队", "维修"),
            ("师属医疗分队", "医疗"),
            ("师属物资保障分队", "后勤"),
        ]:
            if not any(k in existing_names for k in [name, branch_note]):
                builder.add_entry(name, counts={}, location="师属", note="旧账仅给整师保障估算，按NVA同类师模板补列，驻区/番号待核", locator="template:NVA division support", forced_estimate=True)
    # US 8ID: legacy 第一梯队 table gives brigade-level tank/M113 values; use as explicit base entries.
    elif uid == "NATO-8ID":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        table = [
            ("第1旅", 58, 108),
            ("第2旅", 58, 108),
            ("第3旅", 58, 108),
            ("第4旅 / Brigade-76", 86, 156),
        ]
        # Attach counts directly to existing brigade nodes if present.
        tank_eq = next((e["equipmentId"] for e in builder.facts["totals"]["equipment"] if e["originalModel"] == "M60A1"), "m60-tank")
        carrier_eq = next((e["equipmentId"] for e in builder.facts["totals"]["equipment"] if e["originalModel"] == "M113"), "m113-apc")
        for name, tanks, carriers in table:
            node = builder.find(name)
            if not node:
                node = builder.add_entry(name, counts={}, location=None, note="第一梯队汇编旅级分项", locator="第一梯队_编成与装备.md", forced_estimate=True)[0]
            node.direct_equipment[tank_eq] = q_est(tanks, basis="第一梯队汇编旅级坦克分项")
            node.direct_equipment[carrier_eq] = q_est(carriers, basis="第一梯队汇编旅级M113分项")
            node.metadata["legacyKnownFromTable"] = {"tanks": tanks, "m113": carriers}
    # US 3ID / 4ID / US5MD / US1CD etc. missing support nodes; add deployable support nodes.
    if system == "us-army" and builder.root.echelon == "division" and uid not in {"NATO-8ID", "NATO-4ID"}:
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, note in [
            ("师属骑兵中队", "侦察"),
            ("师属防空营", "防空"),
            ("师属工兵营", "工兵"),
            ("师属通信营", "通信"),
            ("师属支援司令部", "后勤"),
            ("师属维修与医疗分队", "维修"),
        ]:
            if not any(k in existing_names for k in [name, note]):
                builder.add_entry(name, counts={}, location=None, note="旧账未单列师直属分队；按1980年代美军重型师模板补列", locator="template:US division support", forced_estimate=True)
    # German divisions: add standard support nodes if compressed labels lack them.
    if country == "FRG" and builder.root.echelon == "division":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, keys in [
            ("师属炮兵团", ["炮兵团"]),
            ("师属防空团", ["防空"]),
            ("师装甲侦察营", ["侦察营"]),
            ("师属工兵营", ["工兵"]),
            ("师属通信营", ["通信"]),
            ("师属反坦克营", ["反坦克"]),
            ("师属维修与医疗分队", ["维修", "医疗"]),
            ("师属物资保障分队", ["保障", "后勤"]),
        ]:
            if not any(k in existing_names for k in keys):
                builder.add_entry(name, counts={}, location="师属", note="旧账压缩分项未列；按西德陆军结构4同类师模板补列", locator="template:HS4 division support", forced_estimate=True)
    # British divisions: add standard support nodes under the two task forces if missing.
    if country == "GBR" and builder.root.echelon == "division":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        if not any("侦察" in n or "recce" in n.lower() for n in existing_names.split()):
            pass
        for name, keys in [
            ("师属装甲侦察团", ["装甲侦察团", "侦察团"]),
            ("师属防空与工兵分队", ["防空", "工兵"]),
            ("师属通信与勤务分队", ["通信", "勤务"]),
        ]:
            if not any(k in existing_names for k in keys):
                builder.add_entry(name, counts={}, location="师属", note="旧账师属支援分项待核；按1980 BAOR装甲师模板补列", locator="template:BAOR division support", forced_estimate=True)
    # Dutch divisions: add brigade/division support nodes if missing.
    if country == "NLD" and builder.root.echelon == "division":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, keys in [
            ("师属炮兵与防空分队", ["炮兵", "防空"]),
            ("师属侦察与工兵分队", ["侦察", "工兵"]),
            ("师属通信与后勤分队", ["通信", "后勤"]),
        ]:
            if not any(k in existing_names for k in keys):
                builder.add_entry(name, counts={}, location="师属", note="旧账师直属分项未单列；按1979-80荷军模板补列", locator="template:Dutch division support", forced_estimate=True)
    # Danish division: add support/artillery nodes.
    if uid == "NATO-DKJUT":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, keys in [
            ("师属炮兵团", ["炮兵"]),
            ("师属侦察与工兵分队", ["侦察", "工兵"]),
            ("师属通信与后勤分队", ["通信", "后勤"]),
        ]:
            if not any(k in existing_names for k in keys):
                builder.add_entry(name, counts={}, location="师属", note="旧账师属炮兵与保障为整牌总量；按同类师模板补列", locator="template:Danish division support", forced_estimate=True)
    # Dutch 101st Infantry Brigade: create three generic infantry battalions and artillery group.
    if uid == "NATO-NL101IB":
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for idx in range(1, 4):
            if f"第{idx}步兵营" not in existing_names:
                builder.add_entry(f"第{idx}步兵营", counts={}, location="荷兰本土", note="动员步兵旅营号待核；按三步兵营模板补列", locator="template:NL101IB", forced_estimate=True)
        for name, note in [("旅属炮兵营", "按旅属炮兵营模板补列"), ("旅属工兵与保障分队", "按旅属保障模板补列")]:
            if name not in existing_names:
                builder.add_entry(name, counts={}, location="荷兰本土", note=note, locator="template:NL101IB", forced_estimate=True)
    # HQ/support groups whose legacy labels are compressed: create support subnodes.
    if uid in {"WP-1GTAHQ", "WP-3A", "WP-8GA", "WP-20GASUP", "WP-2GTASUP", "WP-3CAASUP", "WP-5ASUP", "NATO-VCORPS", "NATO-IIICORPS"}:
        existing_names = " ".join(n.name for n in builder.base_nodes)
        for name, keys in [
            ("指挥部与通信分队", ["通信"]),
            ("工兵分队", ["工兵"]),
            ("后勤与维修分队", ["后勤", "保障", "维修"]),
            ("医疗分队", ["医疗"]),
        ]:
            # Only add generic nodes if no matching named node exists; avoid clutter for explicit support groups.
            if not any(k in existing_names for k in keys) and uid in {"WP-1GTAHQ", "WP-3A", "WP-20GASUP"}:
                builder.add_entry(name, counts={}, location="直属", note="旧账只列直属群总量；按同类直属群模板补列", locator="template:support group", forced_estimate=True)
