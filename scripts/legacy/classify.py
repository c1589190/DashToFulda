"""Name parsing and classification for the legacy H+0 roster migration."""

from __future__ import annotations

import re

# Country/system identities used by generated formation documents.
COUNTRY_SYSTEM = {
    "WP-8GA": ("USSR", "soviet-army"),
}


def identity_for_unit(uid: str, cname: str, arm: str, type_text: str) -> tuple[str, str]:
    """Return (country, system) using the legacy roster's unit identity."""
    text = f"{uid} {cname} {type_text}"
    if "苏军" in text or uid.startswith("WP-AIR") or uid.startswith("WP-") and "东德" not in cname and "GKN" not in uid and "LVD" not in uid and "EG" not in uid and "PD" not in uid and "MSD" not in uid and "3A" != uid and "5ASUP" not in uid and "40FJB" not in uid:
        # WP-* is mostly Soviet; East German entries are explicitly named below.
        if any(k in cname for k in ["东德", "北方边防"]) or uid in {
            "WP-3A", "WP-4MSD", "WP-11MSD", "WP-7PD", "WP-5ASUP", "WP-8MSD",
            "WP-9PD", "WP-1MSD", "WP-19MSD", "WP-20MSD", "WP-10MSD", "WP-17MSD",
            "WP-40FJB", "WP-GKN", "WP-3LVD", "WP-EGTRANS", "WP-EGAF",
        }:
            pass
        else:
            if "空军" in cname or "航空" in cname or arm == "air":
                return ("USSR", "soviet-air-force")
            return ("USSR", "soviet-army")
    if "东德" in cname or "东德" in type_text or uid in {
        "WP-3A", "WP-4MSD", "WP-11MSD", "WP-7PD", "WP-5ASUP", "WP-8MSD",
        "WP-9PD", "WP-1MSD", "WP-19MSD", "WP-20MSD", "WP-10MSD", "WP-17MSD",
        "WP-40FJB", "WP-GKN", "WP-3LVD", "WP-EGTRANS", "WP-EGAF",
    }:
        if "边防" in cname:
            return ("GDR", "east-german-border-guards")
        if "空军" in cname or "防空师" in cname:
            return ("GDR", "east-german-air-force")
        if "联合运输航空兵" in cname or "航空兵" in cname:
            return ("GDR", "east-german-air-force")
        return ("GDR", "east-german-army")
    if "美军" in cname or uid.startswith("NATO-AIR") or uid.startswith("NATO-US") or uid in {"NATO-CCF", "NATO-CCA", "NATO-RRF", "NATO-RRS"}:
        if "航空" in cname or "联队" in cname or "中队" in cname or "航空队" in type_text or arm == "air" or "空运" in cname or "轰炸" in cname:
            return ("USA", "us-air-force")
        return ("USA", "us-army")
    if "西德" in cname:
        if "航空" in cname or "海军" in cname or "空中" in cname:
            if "海军" in cname:
                return ("FRG", "west-german-navy")
            return ("FRG", "west-german-air-force")
        return ("FRG", "west-german-army")
    if "英国" in cname or "英军" in cname:
        if "皇家空军" in cname:
            return ("GBR", "royal-air-force")
        return ("GBR", "british-army")
    if "加拿大" in cname:
        return ("CAN", "canadian-armed-forces")
    if "荷兰" in cname:
        if "空军" in cname:
            return ("NLD", "royal-netherlands-air-force")
        return ("NLD", "royal-netherlands-army")
    if "比利时" in cname:
        if "空军" in cname:
            return ("BEL", "belgian-air-force")
        return ("BEL", "belgian-army")
    if "丹麦" in cname:
        if "皇家空军" in cname or "空军" in cname:
            return ("DNK", "royal-danish-air-force")
        return ("DNK", "danish-army")
    if "欧罗巴联合空域" in cname or "欧洲前进指挥部" in cname or "北约" in cname:
        return ("MULTI", "multinational")
    return ("UNKNOWN", "unknown")


def map_echelon(legacy: str | None, name: str, type_text: str) -> str:
    """Map the legacy echelon code/labels to the FormationTree EchelonId set."""
    text = f"{name} {type_text}"
    legacy = (legacy or "").strip()
    if any(k in text for k in ["集团军指挥部", "集团军直属群", "军直属部队群", "军级支援群"]):
        if "集团军" in text:
            return "army"
        if "军" in text:
            return "corps"
    if any(k in text for k in ["战区", "方面军"]):
        return "armyGroup"
    if "师" in text and not any(k in text for k in ["师部", "师属", "分师", "师炮兵"]) or "div" in text.lower():
        if "旅" not in text and "团" not in text:
            return "division"
    if "旅" in text or "brigade" in text.lower():
        return "brigade"
    if any(k in text for k in ["联队", "航空群", "飞行队", "团"]) or "regiment" in text.lower() or "wing" in text.lower():
        if "中队" not in text and "分队" not in text:
            return "regiment"
    if any(k in text for k in ["营", "中队", "大队", "battalion", "squadron"]):
        return "battalion"
    if any(k in text for k in ["连", "炮兵连", "飞行", "company", "battery", "troop"]):
        return "company"
    if any(k in text for k in ["排", "小队", "platoon", "flight"]):
        return "platoon"
    mapping = {
        "XXXXXX": "armyGroup",
        "XXXXX": "armyGroup",
        "XXXX": "army",
        "XXX": "corps",
        "XX": "division",
        "X": "brigade",
        "III": "regiment",
        "II": "battalion",
        "I": "company",
    }
    if legacy in mapping:
        result = mapping[legacy]
        if result == "brigade" and any(k in text for k in ["团"]):
            return "regiment"
        return result
    if "直属" in text or "群" in text:
        return "regiment"
    return "battalion"


BRANCH_RULES: list[tuple[tuple[str, ...], str, str]] = [
    (("反坦克", "anti-tank", "antitank", "jagdpanzer", "jpz", "jpk", "striker"), "antiTank", "antiTank"),
    (("防空", "高炮", "sam", "flak", "gepard", "rapier", "nike", "hawk", "blowpipe", "sa-", "s-60", "pvo", "prtl", "bofors", "l/70", "vulcan", "chaparral", "redeye", "stinger", "zu-23", "zsu"), "airDefense", "airDefense"),
    (("装甲骑兵", "骑兵", "cavalry", "armored cavalry"), "cavalry", "cavalry"),
    (("侦察", "recon", "recce", "luchs", "brdm", "scout", "cvr(t)", "ovp"), "recon", "recon"),
    (("工程", "工兵", "架桥", "舟桥", "pionier", "engineer", "pontoon", "biber", "avlb", "mtu", "pmp", "桥梁"), "engineer", "engineer"),
    (("通信", "signal", "nachrichten", "radio", "r-405", "r-142", "r-145", "通信车"), "signal", "signal"),
    (("反坦克炮", "反坦克导弹", "atgm", "brdm at", "mt-12", "9p148", "mtlb"), "antiTank", "antiTank"),
    (("炮兵", "火炮", "炮", "榴弹炮", "加农炮", "火箭炮", "迫击炮", "artillery", "howitzer", "mortar", "rocket", "mlrs", "lars", "2s1", "2s3", "2s5", "m109", "m110", "abbot", "d-30", "d-20", "m-46", "bm-21", "bm-27", "rm-70", "120mm", "81mm", "m30", "m107", "m114", "m40", "fh70", "fh 105", "kraka"), "artillery", "artillery"),
    (("导弹", "scud", "ss-21", "lance", "9k52", "9k72", "ssm", "missile"), "missile", "missile"),
    (("装甲掷弹兵", "机械化步兵", "机步", "摩托化步兵", "摩步", "panzergrenadier", "mechanized", "mech", "mot.-schützen", "mot.schützen", "motor rifle", "motorized rifle", "motorschützen", "msr"), "mechanizedInfantry", "mechanizedInfantry"),
    (("装甲侦察",), "recon", "recon"),
    (("伞兵", "空降", "空突", "airborne", "paratro", "fallschirm", "air assault", "dshb"), "airborne", "airborne"),
    (("坦克", "装甲", "panzer", "armor", "tank", "pz"), "armor", "armor"),
    (("步兵", "infantry", "步兵团", "线列", "卡宾", "猎兵", "chasseur", "grenadier", "kosp", "guard"), "infantry", "infantry"),
    (("直升机", "陆航", "航空兵", "航空", "空军", "联队", "飞行", "战斗机", "轰炸机", "侦察机", "运输机", "教练机", "电子战", "helicopter", "aviation", "jagd", "jabo", "lekg", "mfg", "ltg", "jg", "akg", "jbg", "tfs", "taw", "f-", "mig", "su-", "jaguar", "harrier", "phantom", "tornado"), "air", "air"),
    (("边防", "grenz", "border"), "borderGuard", "borderGuard"),
    (("医疗", "卫生", "medical", "ambulance", "lazarett", "sanität"), "medical", "medical"),
    (("抢修", "维修", "修理", "recovery", "maintenance", "instandsetzung", "repair"), "maintenance", "maintenance"),
    (("运输", "补给", "物资", "后勤", "logistic", "supply", "transport", "fuel", "ammo", "truck", "versorgung", "nachschub"), "logistics", "logistics"),
    (("防化", "chemical", "nbc", "chemische"), "chemical", "chemical"),
    (("指挥部", "司令部", "指挥所", "旅部", "团部", "师部", "军部", "营部", "hq", "headquarters", "stab", "ges", "führungs"), "headquarters", "headquarters"),
    (("海军", "naval", "marine"), "naval", "naval"),
    (("支援", "保障", "勤务", "support", "service", "discom"), "support", "support"),
]


def classify_name(name: str, arm: str | None = None, type_text: str | None = None) -> tuple[str, str]:
    """Return (branch, type) for a unit or subunit name."""
    text = f"{name} {type_text or ''}".lower()
    # More specific rules first; avoid the generic "pz" armor match catching Panzergrenadier.
    for keywords, branch, typ in BRANCH_RULES:
        for kw in keywords:
            if kw in text:
                if branch == "armor" and any(x in text for x in ["装甲掷弹兵", "panzergrenadier", "装甲步兵", "panzerjäger", "panzerjager", "装甲侦察", "装甲工兵", "装甲炮兵", "装甲防空", "装甲教导"]):
                    continue
                if branch == "infantry" and any(x in text for x in ["装甲掷弹兵", "panzergrenadier", "机械化步兵", "mot.-schützen", "摩托化步兵"]):
                    continue
                return branch, typ
    arm_map = {
        "armor": ("armor", "armor"),
        "mech": ("mechanizedInfantry", "mechanizedInfantry"),
        "mechanized": ("mechanizedInfantry", "mechanizedInfantry"),
        "infantry": ("infantry", "infantry"),
        "cavalry": ("cavalry", "cavalry"),
        "artillery": ("artillery", "artillery"),
        "sam": ("airDefense", "airDefense"),
        "air": ("air", "air"),
        "hq": ("headquarters", "headquarters"),
        "support": ("support", "support"),
        "recon": ("recon", "recon"),
        "engineer": ("engineer", "engineer"),
        "signal": ("signal", "signal"),
        "logistics": ("logistics", "logistics"),
        "maintenance": ("maintenance", "maintenance"),
        "medical": ("medical", "medical"),
        "chemical": ("chemical", "chemical"),
        "missile": ("missile", "missile"),
        "airDefense": ("airDefense", "airDefense"),
        "antiTank": ("antiTank", "antiTank"),
    }
    if arm and arm in arm_map:
        return arm_map[arm]
    return "support", "support"


def clean_display_name(name: str) -> str:
    """Strip trailing legacy location notes separated by ' · ' / ' - '."""
    value = name.strip()
    value = re.sub(r"\s+·\s+.*$", "", value)
    return value.strip()


def parse_location_suffix(text: str) -> tuple[str, str | None]:
    """Split 'unit · location' while keeping names without a location intact."""
    if " · " in text:
        head, tail = text.split(" · ", 1)
        return head.strip(), tail.strip()
    if "；" in text and "第" in text:
        # e.g. '第36导弹旅 · 阿尔滕格拉博；部分分驻希勒斯莱本' handled above first.
        pass
    return text.strip(), None


def _split_slash_item(item: str) -> list[str]:
    """Expand one slash enumeration item such as JBG 32/33/34 or 第41/第42旅."""
    text = item.strip()
    m = re.match(r"^第(\d+)/第?(\d+)(.*)$", text)
    if m:
        return [f"第{n}{m.group(3)}" for n in (m.group(1), m.group(2))]
    m = re.match(r"^(.+?)(\d+(?:/\d+)+)(.*)$", text)
    if m:
        prefix, nums, suffix = m.group(1), m.group(2), m.group(3)
        if any(k in text for k in ["旅", "团", "营", "联队", "中队", "JBG", "PzBrig", "JG", "AKG", "LTG", "MFG", "TAW"]):
            if prefix.endswith("第"):
                base = prefix[:-1]
                return [f"{base}第{n}{suffix}" for n in nums.split("/")]
            return [f"{prefix}{n}{suffix}" for n in nums.split("/")]
    return [text]


def _parse_enum_segment(segment: str) -> list[str]:
    items: list[str] = []
    for raw in segment.split("、"):
        items.extend(_split_slash_item(raw.strip()))
    if len(items) <= 1:
        return items
    out: list[str] = []
    pending: list[str] = []
    for item in items:
        if re.fullmatch(r"第?\d+[A-Za-z]?", item):
            pending.append(item)
            continue
        m = re.match(r"^(第?)(\d+[A-Za-z]?)\s*(.+)$", item)
        if m and pending:
            suffix = m.group(3).strip()
            for p in pending:
                num = re.sub(r"^第", "", p)
                out.append(f"第{num}{suffix}")
            pending.clear()
            out.append(f"第{m.group(2)}{suffix}")
        else:
            if pending:
                # Do not guess a suffix; keep bare numbers as separate labels.
                out.extend(pending)
                pending.clear()
            out.append(item)
    out.extend(pending)
    return out


def split_combined_names(name: str) -> list[str]:
    """Expand Chinese enumeration names such as 第4、第5、第6摩步团."""
    text = name.strip()
    if not text:
        return []
    # Split additive expressions first.
    if "+" in text:
        parts: list[str] = []
        for chunk in text.split("+"):
            parts.extend(split_combined_names(chunk.strip()))
        return [p for p in parts if p]
    # Split '和第' / '及第' enumerations.
    if re.search(r"和第\d|及第\d|以及第\d", text):
        parts = re.split(r"和(?=第\d)|及(?=第\d)|以及(?=第\d)", text)
        out: list[str] = []
        for chunk in parts:
            out.extend(split_combined_names(chunk.strip()))
        return [p for p in out if p]
    if "、" not in text:
        return _split_slash_item(text)
    return _parse_enum_segment(text)


def parse_subunit_string(raw: str) -> list[tuple[str, str | None, str | None]]:
    """Return list of (name, location, note) for a legacy subunits string."""
    text = raw.strip()
    if not text:
        return []
    # Some descriptive entries are notes, not formations.
    name_part, loc = parse_location_suffix(text)
    # Colon prefixes like '第1炮兵司令部：第150火箭炮营' are kept together for grouping later.
    if "师属" in name_part and any(k in name_part for k in ["：", "导弹、火箭炮", "侦察、工兵", "运输、维修", "侦察、工兵、通信", "运输、维修与医疗"]):
        return parse_support_description(name_part, loc)
    names = split_combined_names(name_part)
    return [(n.strip(), loc, None) for n in names if n.strip()]


def parse_support_description(text: str, loc: str | None) -> list[tuple[str, str | None, str | None]]:
    """Expand the descriptive '师属...' legacy entries into named support branches."""
    body = text
    if body.startswith("师属："):
        body = body[len("师属："):]
    elif "师属" in body:
        # keep prefix for context
        body = body[body.find("师属") + 2:]
    body = re.sub(r"^[：:，,、\s]+", "", body)
    # split on 、 / 及 / 和 / ， / ,
    parts = [p.strip() for p in re.split(r"[、，,及和]", body) if p.strip()]
    out: list[tuple[str, str | None, str | None]] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if part.startswith("第"):
            names = split_combined_names(part)
            for n in names:
                out.append((n, loc, None))
        else:
            # normalize generic branch names without duplicating the 师属 prefix
            clean = part.replace("单位", "").replace("部队", "").strip()
            if clean.startswith("师属"):
                clean = clean[2:].strip()
            if clean:
                out.append((f"师属{clean}", loc, "旧账描述性分项"))
    # de-duplicate while preserving order
    seen = set()
    result = []
    for item in out:
        if item[0] in seen:
            continue
        seen.add(item[0])
        result.append(item)
    return result


def is_note_subunit(name: str) -> bool:
    keywords = [
        "军籍与战时编组", "动员梯队", "本土动员梯队", "不计入开局", "未核库存",
        "拟编", "随师形成", "随师动员", "本土动员", "动员骨干", "学校动员骨干",
    ]
    return any(k in name for k in keywords)
