"""Shared legacy classification, template sources and name helpers."""

from __future__ import annotations

import re
from typing import Any

from .classify import classify_name, clean_display_name, parse_location_suffix, split_combined_names
from .tree import Node, q_est, q_known, q_unknown, q_value

TEMPLATE_SOURCE = {
    "soviet": {
        "kind": "standard",
        "title": "FM 100-2-3 The Soviet Army: Troops, Organization and Equipment; CIA DOC_0000969829; Fire and Fury Soviet TO&Es 1980-89",
        "url": "https://irp.fas.org/doddir/army/fm100-2-3.pdf",
        "note": "1980年代苏军坦克师/摩步师团营连排结构与本文采用的分项权重；不是1980年8月逐师点验表。",
    },
    "nva": {
        "kind": "standard",
        "title": "NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)",
        "url": "https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf",
        "note": "东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。",
    },
    "us": {
        "kind": "standard",
        "title": "US Army 1980s TO&Es (Fire and Fury v2.7), FM 71-3 (1980), Army of Excellence histories",
        "url": "http://www.fireandfury.com/orbats/modcwus.pdf",
        "note": "美军1980年代装甲/机械化师、装甲骑兵团与营连排结构模板；3AD/8ID/11ACR 的旧账总数与公开研究冲突另记。",
    },
    "frg": {
        "kind": "standard",
        "title": "Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)",
        "url": "http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm",
        "note": "西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。",
    },
    "british": {
        "kind": "standard",
        "title": "British BAOR 1980 task-force organisation (Fire and Fury British TO&Es 1980-89; Hansard 1980-12-16)",
        "url": "https://www.fireandfury.com/orbats/modcwbritish.pdf",
        "note": "1980年英军装甲师特遣队/装甲团/机步营模板；1981年恢复旅名不倒填。",
    },
    "belgian": {
        "kind": "standard",
        "title": "Belgian 1980 organisation references (Fire and Fury Belgian TO&Es; 1980 brigade records)",
        "url": "http://www.fireandfury.com/orbats/modcwbelgian.pdf",
        "note": "比军1980年装甲/机步师营连排模板；单坦克营40辆、机步营44辆等采用旧账尺度。",
    },
    "dutch": {
        "kind": "standard",
        "title": "Royal Netherlands Army 1978-80 organisation (ORBAT85 OTAS; Dutch 4th Division references)",
        "url": "https://www.orbat85.nl/reference/unit-organisation-and-equipment.html",
        "note": "荷军1979-80装甲旅/装甲步兵旅与营连排模板；1983年后豹2/改编未倒填。",
    },
    "danish": {
        "kind": "standard",
        "title": "Danish Jutland Division 1980 organisation template (legacy research plus generic NATO battalion templates)",
        "url": "",
        "note": "丹麦日德兰师按旧账整师估值分摊到旅营连排的估算模板。",
    },
    "generic": {
        "kind": "standard",
        "title": "Generic 1980 NATO/Warsaw Pact battalion/company/platoon template",
        "url": "",
        "note": "仅用于旧账只到整牌/营级时的估算细分；不替代具体番号与当月点验。",
    },
}

AIR_UNIT_IDS = {
    "NATO-2LWD", "NATO-4LWD", "NATO-1CAG", "NATO-CCF", "NATO-CCA", "NATO-RRF",
    "NATO-RRS", "NATO-AIR-CAP", "NATO-AIR-CAS", "NATO-AIR-SPEC", "NATO-EUROA",
    "NATO-WGNORTHAIR", "NATO-WGNAVAL", "NATO-NATOTRANS", "NATO-USUKAIR",
    "NATO-NATOAUX", "WP-AIR-PVO", "NATO-AIR-B52", "WP-AIR-CAP", "WP-AIR-CAS",
    "WP-AIR-SPEC", "WP-EGTRANS", "WP-SOVTRANS", "NATO-USUKAIR",
}
AIR_DEFENSE_UNIT_IDS = {"NATO-SAM", "WP-EGAF", "WP-3LVD", "WP-3CAASUP", "WP-2GTASUP", "WP-20GASUP"}


def template_source(facts: dict[str, Any]) -> dict[str, Any]:
    system = facts.get("system", "")
    if system.startswith("soviet"):
        return TEMPLATE_SOURCE["soviet"]
    if system.startswith("east-german"):
        return TEMPLATE_SOURCE["nva"]
    if system.startswith("us-"):
        return TEMPLATE_SOURCE["us"]
    if system.startswith("west-german"):
        return TEMPLATE_SOURCE["frg"]
    if system.startswith("british") or system.startswith("royal-air"):
        return TEMPLATE_SOURCE["british"]
    if system.startswith("belgian"):
        return TEMPLATE_SOURCE["belgian"]
    if system.startswith("royal-netherlands"):
        return TEMPLATE_SOURCE["dutch"]
    if system.startswith("danish"):
        return TEMPLATE_SOURCE["danish"]
    return TEMPLATE_SOURCE["generic"]


def source_key(facts: dict[str, Any]) -> str:
    system = facts.get("system", "")
    if system.startswith("soviet"):
        return "soviet"
    if system.startswith("east-german"):
        return "nva"
    if system.startswith("us-"):
        return "us"
    if system.startswith("west-german"):
        return "frg"
    if system.startswith("british") or system.startswith("royal-air"):
        return "british"
    if system.startswith("belgian"):
        return "belgian"
    if system.startswith("royal-netherlands"):
        return "dutch"
    if system.startswith("danish"):
        return "danish"
    return "generic"


def equipment_kind(eq_id: str, meta: dict[str, Any] | None) -> str:
    meta = meta or {}
    groups = " ".join(meta.get("legacyGroups") or [])
    names = " ".join(meta.get("legacyChineseNames") or [])
    category = meta.get("category") or ""
    text = f"{eq_id} {names} {groups}".lower()
    model_text = f"{eq_id} {names}".lower()
    id_text = eq_id.lower()
    # Model-specific checks first so generic group strings like 抢修与医疗 cannot misclassify.
    if any(k in model_text for k in ["ambulance", "医疗", "卫生", "救护", "medical"]):
        return "medical"
    if any(k in id_text for k in ["avlb", "biber", "mtu", "pmp", "engineer", "m728"]) or any(k in model_text for k in ["架桥车", "舟桥", "工兵", "工程车", "工程作业车", "工程装甲"]):
        return "engineer"
    if any(k in id_text for k in ["recovery", "m88", "mtp-at"]) or any(k in model_text for k in ["抢修", "救援", "维修", "修理"]):
        return "maintenance"
    if any(k in model_text for k in ["通信", "signal", "radio", "r-142", "r-145", "r-405"]):
        return "signal"
    if any(k in model_text for k in ["雷达", "radar", "prv-", "p-12", "p-18"]) or category == "sensor":
        return "sensor"
    if any(k in text for k in ["防空", "高炮", "sam", "flak", "gepard", "rapier", "nike", "hawk", "blowpipe", "sa-2", "sa-3", "sa-4", "sa-6", "sa-7", "sa-8", "sa-9", "sa-13", "s-60", "prtl", "bofors", "vulcan", "chaparral", "redeye", "zu-23", "zsu", "l/70", "i-hawk"]):
        if "反坦克" not in groups or "防空" in groups or "地空导弹" in groups:
            return "airDefense"
    if any(k in groups for k in ["反坦克", "坦克歼击"]) or any(k in id_text for k in ["tow", "dragon", "milan", "mt-12", "9k111", "9m14", "9p148", "atgm", "jpk", "jagdpanzer", "striker", "carl-gustav", "spg-9", "red-arm"]):
        if "防空" not in groups:
            return "antiTank"
    if "坦克" in groups or any(k in id_text for k in ["m60-tank", "m60a1", "m60a3", "leopard", "chieftain", "centurion", "t-55", "t-62", "t-64", "t-72", "t-80", "pt-76", "amx-30", "m48-tank"]):
        if any(k in text for k in ["反坦克", "歼击", "jagdpanzer", "jpk"]):
            return "antiTank"
        if "pt-76" in id_text or "两栖侦察" in text:
            return "reconTank"
        return "tank"
    if any(k in id_text for k in ["bmp", "marder", "ypr-765-pri", "m2-ifv", "m3-cav", "amx-13-vci"]) or "步战车" in groups or "步兵战车" in groups:
        return "ifv"
    if any(k in id_text for k in ["m113-apc", "fv432", "yp-408", "m75", "btr", "spw", "m548", "ypr-765", "m113a1", "m113-c"]) or "装甲输送" in groups or "履带运输" in groups:
        return "apc"
    if any(k in id_text for k in ["m106", "m125", "120-pm", "120mm", "81mm", "mo-120", "m30-107", "m40"]) or "迫击炮" in groups:
        return "mortar"
    if any(k in id_text for k in ["bm-21", "bm-27", "lars", "rm-70", "mlrs"]) or "火箭炮" in groups:
        return "rocket"
    if (category != "logistics" and "tractor" not in id_text) and (any(k in id_text for k in ["m109", "m110", "m107", "m114", "2s1", "2s3", "2s5", "d-30", "d-20", "m-46", "abbot", "fh70", "fh-105", "howitzer", "gun"]) or any(k in groups for k in ["炮兵", "自行火炮", "牵引火炮", "自行榴弹炮", "牵引榴弹炮", "师属炮", "师属重炮", "重型自行加农炮"])):
        return "artillery"
    if any(k in id_text for k in ["scud", "ss-21", "9k52", "9k72", "mgm-52", "lance", "ssm"]) or "导弹" in groups or "核支援" in groups:
        if "防空" not in groups and "反坦克" not in groups:
            return "missile"
    if any(k in id_text for k in ["ah-1", "oh-58", "uh-1", "mi-8", "mi-24", "mi-2", "ch-53", "scout-ah", "gazelle", "alouette", "puma", "sea-king", "wessex", "pah-1"]) or "直升机" in groups:
        return "aviation"
    # Identifier prefixes are anchored: unanchored "il-" also matches Soviet
    # ZIL trucks, and "an-" matches unrelated vehicle names. Those trucks were
    # previously sent to air formations by the template allocator.
    aircraft_id_prefixes = (
        "f-", "rf-", "cf-", "nf-", "mig-", "su-", "tu-", "il-", "an-", "yak-",
        "b-", "c-", "kc-", "ec-",
    )
    if category == "air" or any(k in groups for k in ["作战飞机", "战斗轰炸机", "歼击机", "截击机", "歼轰机", "轰炸机", "侦察机", "运输机", "教练机", "电子战", "加油机", "攻击机"]) or id_text.startswith(aircraft_id_prefixes) or any(k in id_text for k in ["mirage", "jaguar", "harrier", "phantom", "tornado", "draken", "victor", "buccaneer"]):
        return "aircraft"
    if any(k in id_text for k in ["m577", "armoured-cp", "btr-command", "fv432-cp", "amx-pc", "m113-command"]) or category == "command":
        return "command"
    if any(k in id_text for k in ["truck", "fuel", "ammo", "tanker", "cargo", "utility", "light-utility", "m35", "m151", "m548"]):
        return "logistics"
    if category == "chemical" or "防化" in groups or "chemical" in groups:
        return "chemical"
    if category == "logistics" or any(k in groups for k in ["运输", "补给", "轻型车辆", "牵引车", "专用补给"]):
        return "logistics"
    if any(k in groups for k in ["榴弹发射器", "机枪", "无后坐力", "反坦克"]):
        return "infantryWeapons"
    if category == "infantryWeapons":
        return "infantryWeapons"
    if category == "naval" or any(k in groups for k in ["舟艇", "海军"]):
        return "naval"
    if category == "armor":
        return "tank"
    if category == "transport":
        return "apc"
    if category == "artillery":
        return "artillery"
    if category == "airDefense":
        return "airDefense"
    if category == "antiTank":
        return "antiTank"
    if category == "missile":
        return "missile"
    return "support"


def root_branch_and_type(facts: dict[str, Any], unit_old: dict[str, Any]) -> tuple[str, str]:
    uid = facts["motherId"]
    branch = facts.get("branch") or "support"
    type_key = facts.get("typeKey") or "support"
    if uid in AIR_UNIT_IDS:
        branch, type_key = "air", "air"
    elif uid in AIR_DEFENSE_UNIT_IDS and ("防空" in facts["name"] or "防空" in facts.get("type", "")):
        branch, type_key = "airDefense", "airDefense"
    elif uid in {"WP-8GA", "WP-3A", "WP-1GTAHQ", "WP-2GTA", "NATO-VCORPS", "NATO-IIICORPS"}:
        branch, type_key = "headquarters", "headquarters"
    elif unit_old.get("arm") == "hq" and "航空" not in facts["name"]:
        branch, type_key = "headquarters", "headquarters"
    elif branch == "support" and type_key == "support":
        # Preserve the legacy arm when the Chinese type did not give a better key.
        arm = unit_old.get("arm")
        if arm:
            fallback = {
                "armor": ("armor", "armor"),
                "mech": ("mechanizedInfantry", "mechanizedInfantry"),
                "infantry": ("infantry", "infantry"),
                "cavalry": ("cavalry", "cavalry"),
                "sam": ("airDefense", "airDefense"),
                "artillery": ("artillery", "artillery"),
                "air": ("air", "air"),
                "hq": ("headquarters", "headquarters"),
            }.get(arm)
            if fallback:
                branch, type_key = fallback
    return branch, type_key


def classify_subunit(name: str, root_branch: str, root_type: str) -> tuple[str, str, str]:
    branch, typ = classify_name(name)
    echelon = "battalion"
    if any(k in name for k in ["旅部", "团部", "师部", "营部", "军部", "指挥所"]):
        echelon = "company"
    elif any(k in name for k in ["司令部", "指挥部"]):
        echelon = "battalion"
    elif any(k in name for k in ["小队", "分队", "班"]):
        echelon = "company"
    elif "排" in name:
        echelon = "platoon"
    elif any(k in name for k in ["营", "中队", "大队", "battalion", "squadron"]):
        echelon = "battalion"
    elif "旅" in name or "brigade" in name.lower():
        echelon = "brigade"
    elif any(k in name for k in ["联队", "团", "群", "regiment", "wing"]) and "大队" not in name:
        echelon = "regiment"
    elif "师" in name and "师属" not in name and "师部" not in name:
        echelon = "division"
    elif any(k in name for k in ["连", "炮兵连", "company", "battery", "troop"]):
        echelon = "company"
    if branch == "support" and typ == "support":
        # A bare brigade/regiment/battalion name inherits the root branch.
        if root_branch in {"armor", "mechanizedInfantry", "infantry", "airborne", "cavalry", "artillery", "airDefense", "air"}:
            branch, typ = root_branch, root_type
    return echelon, branch, typ


def parse_entry_structure(raw_name: str) -> tuple[str | None, str]:
    """Split a subunitEquip name into an optional grouping parent and leaf name."""
    name = raw_name.strip()
    if "：" in name:
        prefix, rest = name.split("：", 1)
        if rest.strip() and any(k in prefix for k in ["司令部", "指挥部", "军", "师", "旅", "团", "联队", "空军", "集团军", "部"]):
            return prefix.strip(), rest.strip()
    if " · " in name:
        parts = [p.strip() for p in name.split(" · ") if p.strip()]
        if len(parts) >= 2:
            tail = parts[1]
            looks_like_unit = any(k in tail for k in ["营", "连", "中队", "团", "旅", "联队", "分队", "司令部", "指挥所", "群", "队", "部"]) or bool(re.match(r"^第\d+", tail))
            if looks_like_unit and not any(k in tail for k in ["驻区", "分驻", "地区", "本土", "待核"]):
                return parts[0], " · ".join(parts[1:])
    return None, name


def is_estimate_note(note: str) -> bool:
    return any(k in (note or "") for k in ["估算", "推算", "样板", "估列", "测试", "暂按", "代表", "测试值", "游戏", "按同型", "估计"])


def normalize_lookup(name: str) -> str:
    value = clean_display_name(name)
    value = re.sub(r"[（(].*?[）)]", "", value)
    value = re.sub(r"[\s\-—_/]+", "", value)
    return value.lower()
