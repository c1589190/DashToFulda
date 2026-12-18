"""Equipment catalog expansion from legacy model strings."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from .classify import identity_for_unit
from .old_data import EQUIPMENT_CATALOG_PATH, read_text

# ---------------------------------------------------------------------------
# Equipment catalog extension

def category_for_group(group: str, model: str = "") -> str:
    model_text = model.lower()
    group_text = group.lower()
    if any(k in model_text for k in ["ambulance", "medical", "救护", "医疗", "卫生"]):
        return "medical"
    if any(k in model_text for k in ["recovery", "mtp-at", "m88", "抢修", "维修", "repair", "workshop"]):
        return "maintenance"
    if any(k in model_text for k in ["avlb", "biber", "mtu", "pmp", "bridge", "engineer", "架桥", "舟桥", "工兵"]):
        return "engineer"
    if any(k in model_text for k in ["signal", "radio", "通信", "r-142", "r-145", "r-405"]):
        return "signal"
    if any(k in model_text for k in ["ambulance", "medical", "救护", "医疗", "卫生"]):
        return "medical"
    rules = [
        (("医疗", "卫生"), "medical"),
        (("抢修", "维修", "修理"), "maintenance"),
        (("工程", "工兵", "舟桥", "架桥", "桥"), "engineer"),
        (("通信", "信号"), "signal"),
        (("防空", "高炮", "地空导弹", "野战防空", "近程防空", "自行高炮"), "airDefense"),
        (("反坦克", "坦克歼击"), "antiTank"),
        (("坦克", "两栖侦察坦克", "坦克补差"), "armor"),
        (("步战车", "步兵战车"), "armor"),
        (("装甲输送", "装甲侦察", "履带运输"), "transport"),
        (("炮兵", "火炮", "榴弹炮", "加农炮", "火箭炮", "迫击炮", "自行迫击炮", "师属炮", "牵引炮"), "artillery"),
        (("导弹", "火箭"), "missile"),
        (("直升机", "航空", "作战飞机", "战斗轰炸机", "歼", "轰炸机", "侦察机", "运输机", "教练机", "电子战", "加油机", "运输联络"), "air"),
        (("雷达", "侦测", "声测"), "sensor"),
        (("运输", "补给", "牵引车", "轻型车辆", "油", "弹药"), "logistics"),
        (("指挥",), "command"),
        (("防化",), "chemical"),
        (("机枪", "榴弹发射器", "无后坐力", "步枪", "手枪"), "infantryWeapons"),
        (("舟艇", "舰"), "naval"),
    ]
    for keywords, category in rules:
        if any(k in group_text for k in keywords):
            return category
    return "uncategorized"


def unit_for_model(group: str, model: str) -> str:
    text = f"{group} {model}".lower()
    # Avoid matching words like 'ambulance' inside 'lance'.
    def has(word: str) -> bool:
        if re.fullmatch(r"[a-z0-9./_-]+", word):
            return re.search(r"(?<![a-z])" + re.escape(word) + r"(?![a-z])", text) is not None
        return word in text

    if any(has(k) for k in ["ambulance", "medical", "救护", "医疗", "卫生"]) or "救护" in text:
        return "辆"
    if any(has(k) for k in ["helicopter", "直升机", "ah-1", "oh-58", "uh-1", "mi-8", "mi-24", "mi-2", "ch-53", "scout ah", "gazelle", "alouette", "puma", "sea king", "wessex", "pah-1"]):
        return "架"
    if any(has(k) for k in ["飞机", "aircraft", "战斗机", "轰炸机", "侦察机", "运输机", "教练机", "f-104", "f-4", "f-15", "f-16", "f-111", "a-10", "mig", "su-", "su-7", "tu-", "b-52", "c-130", "c-160", "c-9a", "il-", "an-", "yak", "mirage", "jaguar", "harrier", "phantom", "tornado", "draken", "cf-104", "rf-4", "rf-104", "ec-130", "kc-135", "victor", "br.1150", "do 28", "fiat", "f-35"]):
        return "架"
    if any(has(k) for k in ["防空", "sam", "nike", "hawk", "rapier", "sa-", "s-60", "scud", "missile", "导弹", "lance", "nike hercules", "i-hawk", "mgm-52", "9k52", "9k72", "ss-21", "ssm"]):
        if any(has(k) for k in ["便携", "redeye", "blowpipe", "dragon", "tow", "milan", "9k111", "sa-7", "sa-9", "sa-13", "stinger", "atgm", "dragon"]):
            return "具"
        return "部"
    if any(has(k) for k in ["雷达", "radar", "声测", "侦测", "set"]):
        return "套"
    if any(has(k) for k in ["炮", "howitzer", "mortar", "gun", "mg", "机枪", "榴弹发射器", "grenade", "m203", "ags-17"]):
        if any(has(k) for k in ["机枪", "mg", "榴弹发射器", "grenade", "m203", "ags-17"]):
            return "挺"
        return "门"
    if any(has(k) for k in ["舟桥", "pmp", "舟艇", "boat"]):
        return "套" if "pmp" in text else "艘"
    if any(has(k) for k in ["电台", "radio", "vrc", "通信器材"]):
        return "部"
    return "辆"


def normalize_label(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\s_\-/]+", " ", value.strip().lower())).strip()


def _slugify(value: str) -> str:
    ascii_text = value.lower()
    ascii_text = ascii_text.replace("（", "-").replace("）", "-").replace("(", "-").replace(")", "-")
    ascii_text = re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")
    ascii_text = re.sub(r"-+", "-", ascii_text)
    return ascii_text


def build_expanded_catalog(war_state: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str], dict[str, dict[str, Any]]]:
    """Extend the shared equipment catalog with every legacy numeric model string.

    Returns (catalog, legacy_model_to_id, item_metadata).
    item_metadata[equipment_id] records category, unit, legacy groups and systems.
    """
    catalog = json.loads(read_text(EQUIPMENT_CATALOG_PATH))
    catalog.setdefault("equip", {})
    existing_labels: dict[str, str] = {}
    for item_id, item in catalog["equip"].items():
        labels = [item_id, item.get("name", "")] + list(item.get("aliases") or [])
        for label in labels:
            if label:
                existing_labels[normalize_label(label)] = item_id

    # Gather model occurrences.
    model_info: dict[str, dict[str, Any]] = {}
    for uid, unit in war_state["units"].items():
        country, system = identity_for_unit(uid, unit.get("cname", ""), unit.get("arm", ""), unit.get("type", ""))
        for group in unit.get("equip") or []:
            k = group.get("k") or "其他"
            for model in group.get("models") or []:
                raw = str(model.get("model") or "").strip()
                if not raw:
                    continue
                info = model_info.setdefault(raw, {
                    "groups": Counter(),
                    "chinese": Counter(),
                    "systems": set(),
                    "countries": set(),
                    "units": Counter(),
                    "estimate": False,
                })
                info["groups"][k] += 1
                if model.get("cn"):
                    info["chinese"][str(model["cn"])] += 1
                info["systems"].add(system)
                info["countries"].add(country)
                info["units"][unit_for_model(k, raw)] += 1
                if model.get("estimate"):
                    info["estimate"] = True

    legacy_model_to_id: dict[str, str] = {}
    item_metadata: dict[str, dict[str, Any]] = {}
    used_ids = set(catalog["equip"].keys())
    used_labels = set(existing_labels.keys())

    for raw in sorted(model_info):
        info = model_info[raw]
        norm = normalize_label(raw)
        existing = existing_labels.get(norm)
        if existing:
            legacy_model_to_id[raw] = existing
            item_metadata.setdefault(existing, {
                "category": category_for_group(next(iter(info["groups"])), raw),
                "unit": next(iter(info["units"])),
                "legacyGroups": sorted(info["groups"]),
                "legacyChineseNames": sorted(info["chinese"]),
                "systems": sorted(info["systems"]),
            })
            continue
        base_slug = _slugify(raw)
        if not base_slug:
            base_slug = "legacy-" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:10]
        item_id = base_slug
        if item_id in used_ids or item_id in existing_labels:
            item_id = f"{base_slug}-{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:8]}"
        while item_id in used_ids:
            item_id += "-x"
        used_ids.add(item_id)
        used_labels.add(norm)
        legacy_model_to_id[raw] = item_id
        primary_group = info["groups"].most_common(1)[0][0]
        category = category_for_group(primary_group, raw)
        unit_measure = info["units"].most_common(1)[0][0]
        item_metadata[item_id] = {
            "category": category,
            "unit": unit_measure,
            "legacyGroups": sorted(info["groups"]),
            "legacyChineseNames": sorted(info["chinese"]),
            "systems": sorted(info["systems"]),
        }
        catalog["equip"][item_id] = {
            "id": item_id,
            "name": raw,
            "category": category,
            "systems": sorted(info["systems"]),
            "metadata": {
                "legacyModel": raw,
                "legacyGroups": sorted(info["groups"]),
                "legacyChineseNames": sorted(info["chinese"]),
                "legacyEstimateFlag": bool(info["estimate"]),
                "unit": unit_measure,
            },
        }

    catalog["version"] = max(int(catalog.get("version", 1)), 2)
    catalog["source"] = (
        "DashToFulda 装备目录：保留 28 项既有基础条目，并补充自旧版《富尔达 1980》0.7.0 H+0 数值库存的型号字符串。"
        "仅用于编制录入、稳定 ID 映射与对账；不代表完整历史装备清单或1980年实有数。"
    )
    return catalog, legacy_model_to_id, item_metadata
