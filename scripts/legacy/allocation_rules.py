"""Candidate node weights and helper rules for residual equipment allocation."""

from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_unknown, q_value

BRANCH_FOR_KIND = {
    "tank": {"armor", "cavalry"},
    "reconTank": {"recon", "cavalry", "airborne"},
    "ifv": {"mechanizedInfantry", "infantry", "cavalry", "airborne"},
    "apc": {"mechanizedInfantry", "infantry", "cavalry", "airborne", "support"},
    "artillery": {"artillery"},
    "mortar": {"mechanizedInfantry", "infantry", "airborne", "cavalry", "recon", "support"},
    "rocket": {"artillery", "missile"},
    "airDefense": {"airDefense"},
    "missile": {"missile", "artillery"},
    "antiTank": {"antiTank", "mechanizedInfantry", "infantry"},
    "aviation": {"air", "aviation", "armor", "cavalry"},
    "aircraft": {"air"},
    "engineer": {"engineer"},
    "signal": {"signal"},
    "sensor": {"airDefense", "signal", "recon"},
    "command": {"headquarters", "signal", "support"},
    "maintenance": {"maintenance", "logistics", "support"},
    "medical": {"medical", "logistics", "support"},
    "chemical": {"chemical", "support"},
    "logistics": {"logistics", "support", "maintenance"},
    "infantryWeapons": {"mechanizedInfantry", "infantry", "airborne", "cavalry", "support"},
    "naval": {"naval"},
    "support": {"support", "logistics", "headquarters"},
}

KIND_NODE_NAME = {
    "tank": ("装甲分队", "armor", "armor", "battalion"),
    "reconTank": ("侦察坦克分队", "recon", "recon", "battalion"),
    "ifv": ("机械化步兵分队", "mechanizedInfantry", "mechanizedInfantry", "battalion"),
    "apc": ("机械化步兵分队", "mechanizedInfantry", "mechanizedInfantry", "battalion"),
    "artillery": ("师属炮兵分队", "artillery", "artillery", "battalion"),
    "mortar": ("迫击炮分队", "artillery", "artillery", "company"),
    "rocket": ("火箭炮分队", "artillery", "artillery", "battalion"),
    "airDefense": ("防空分队", "airDefense", "airDefense", "battalion"),
    "missile": ("导弹分队", "missile", "missile", "battalion"),
    "antiTank": ("反坦克分队", "antiTank", "antiTank", "battalion"),
    "aviation": ("陆航分队", "air", "air", "company"),
    "aircraft": ("航空分队", "air", "air", "battalion"),
    "engineer": ("工兵分队", "engineer", "engineer", "battalion"),
    "signal": ("通信分队", "signal", "signal", "battalion"),
    "sensor": ("雷达侦测分队", "signal", "sensor", "battalion"),
    "command": ("指挥通信分队", "headquarters", "headquarters", "company"),
    "maintenance": ("维修分队", "maintenance", "maintenance", "battalion"),
    "medical": ("医疗分队", "medical", "medical", "battalion"),
    "chemical": ("防化分队", "chemical", "chemical", "company"),
    "logistics": ("物资保障分队", "logistics", "logistics", "battalion"),
    "infantryWeapons": ("火力支援分队", "support", "support", "company"),
    "naval": ("舟艇分队", "naval", "naval", "company"),
    "support": ("直属保障分队", "support", "support", "company"),
}


def _candidate_nodes(root: Node) -> list[Node]:
    return [n for n in root.iter_nodes() if n.parent_id is not None]


def _node_weight_for_kind(root: Node, node: Node, facts: dict[str, Any], eq_id: str, kind: str) -> float:
    """Weight used when spreading an unallocated legacy model across candidate subunits."""
    name = node.name
    root_name = facts["name"]
    system = facts.get("system", "")
    uid = facts["motherId"]
    # Do not feed a group parent that already has children.
    if node.children:
        return 0.0
    weight = 1.0
    if kind == "tank":
        if any(k in name for k in ["坦克团", "装甲团", "装甲教导旅", "装甲旅", "Panzerbrigade", "PzBrig"]):
            weight = 3.0
        elif any(k in name for k in ["装甲掷弹兵旅", "装甲步兵旅", "PzGrenBrig"]):
            weight = 1.2
        elif any(k in name for k in ["摩步团", "机步团", "机械化步兵团", "摩步师"]):
            weight = 1.0
        elif any(k in name for k in ["坦克营", "装甲营", "独立坦克营"]):
            weight = 1.0
        elif "装甲骑兵中队" in name or ("骑兵中队" in name and "航空" not in name):
            weight = 41.0 if system == "us-army" else 1.0
        elif "装甲骑兵团" in root_name and "中队" in name:
            weight = 1.0
        elif any(k in name for k in ["旅"]):
            weight = 2.0
        elif any(k in name for k in ["营"]):
            weight = 0.7
        elif any(k in name for k in ["连"]):
            weight = 0.2
        elif any(k in name for k in ["团"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind in {"ifv", "apc"}:
        if any(k in name for k in ["摩步团", "机步团", "装甲掷弹兵营", "装甲步兵营", "机步营", "机械化步兵营", "装甲掷弹兵旅", "PzGrenBrig", "Panzerbrigade", "装甲旅", "PzBrig"]):
            weight = 2.0 if "旅" in name or "Brig" in name else 1.0
        elif any(k in name for k in ["坦克团", "装甲团"]):
            weight = 0.5 if "摩步营" not in name else 1.0
        elif any(k in name for k in ["机械化步兵分队", "装甲步兵旅"]):
            weight = 1.0
        elif any(k in name for k in ["团", "旅"]):
            weight = 0.5 if "团" in name and "坦克" in name else 1.0
        elif any(k in name for k in ["营", "中队"]):
            weight = 0.5
        else:
            weight = 0.0
    elif kind in {"artillery", "rocket"}:
        if any(k in name for k in ["炮兵", "炮兵团", "火箭炮", "火炮", "榴弹炮", "加农炮", "骑炮"]):
            weight = 2.0 if "团" in name or "旅" in name else 1.0
        elif "旅" in name or "团" in name:
            weight = 0.2
        else:
            weight = 0.0
    elif kind == "mortar":
        if node.branch in {"mechanizedInfantry", "infantry", "airborne", "cavalry", "recon"}:
            weight = 2.0 if "营" in name or "团" in name else 1.0
        elif node.branch == "support":
            weight = 0.5
        else:
            weight = 0.0
    elif kind == "airDefense":
        if any(k in name for k in ["防空", "高炮", "防空导弹", "防空火箭", "SAM"]):
            weight = 2.0 if "团" in name or "旅" in name or "师" in name else 1.0
        else:
            weight = 0.0
    elif kind in {"missile"}:
        if any(k in name for k in ["导弹", "火箭"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "antiTank":
        if any(k in name for k in ["反坦克", "坦克歼击", "歼击"]):
            weight = 1.0
        elif any(k in name for k in ["机步", "摩步", "步兵"]):
            weight = 0.1
        else:
            weight = 0.0
    elif kind in {"aviation", "aircraft"}:
        if any(k in name for k in ["航空", "直升机", "飞行", "联队", "中队", "航空队"]):
            weight = 1.0
        elif any(k in name for k in ["坦克", "装甲", "摩步", "机步"]):
            weight = 0.01
        else:
            weight = 0.0
    elif kind == "engineer":
        if any(k in name for k in ["工兵", "工程", "架桥", "舟桥", "Pionier", "桥"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "signal":
        if any(k in name for k in ["通信", "信号", "指挥", "Signal", "Nachricht"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "sensor":
        if any(k in name for k in ["雷达", "侦察", "侦测", "防空", "航空"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "command":
        if any(k in name for k in ["指挥", "司令部", "通信", "旅部", "团部", "师部", "营部"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "maintenance":
        if any(k in name for k in ["维修", "修理", "抢修", "保障", "支援", "勤务"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "medical":
        if any(k in name for k in ["医疗", "卫生", "救护"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "chemical":
        if any(k in name for k in ["防化", "化学", "化"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "logistics":
        if any(k in name for k in ["保障", "后勤", "运输", "补给", "支援", "勤务", "维修", "工兵", "通信", "物资"]):
            weight = 1.0
        elif any(k in name for k in ["营", "连", "分队"]):
            weight = 0.1
        else:
            weight = 0.0
    elif kind in {"infantryWeapons"}:
        if any(k in name for k in ["步兵", "摩步", "机步", "伞兵", "空突", "反坦克", "火力"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "reconTank":
        if any(k in name for k in ["侦察", "骑兵", "装甲骑兵"]):
            weight = 1.0
        else:
            weight = 0.0
    elif kind == "support":
        if any(k in name for k in ["保障", "支援", "勤务", "后方", "基地"]):
            weight = 1.0
        else:
            weight = 0.0
    # East German MSD special: BMP goes to first MR regiment, BTR-60 to the other two.
    if system == "east-german-army" and kind in {"ifv", "apc"}:
        mr_nodes = [n for n in _candidate_nodes(root) if n.branch == "mechanizedInfantry" and n.echelon in {"regiment", "battalion"} and not n.children]
        if len(mr_nodes) >= 3 and node in mr_nodes:
            idx = mr_nodes.index(node)
            if kind == "ifv":
                weight = 1.0 if idx == 0 else 0.0
            elif kind == "apc":
                weight = 1.0 if idx in {1, 2} else 0.0
    if uid in {"WP-19MSD", "WP-20MSD", "WP-10MSD", "WP-17MSD"} and kind == "apc":
        # Reserve divisions: BTR carriers spread across the three projected MR regiments.
        if node.branch == "mechanizedInfantry":
            weight = 1.0
    if uid in {"WP-19MSD", "WP-20MSD", "WP-10MSD", "WP-17MSD"} and kind == "ifv":
        if node.branch == "mechanizedInfantry":
            weight = 1.0 if "第1摩步团" in name else 0.0
    return max(0.0, weight)


def _create_missing_node(root: Node, facts: dict[str, Any], kind: str, source: dict[str, Any]) -> Node:
    name, branch, typ, echelon = KIND_NODE_NAME.get(kind, KIND_NODE_NAME["support"])
    # Avoid duplicate generic support nodes of the same kind.
    for node in root.iter_nodes():
        if node.metadata.get("templateAutoNode") == kind:
            return node
    child = root.add_child(
        name=name if name != "师属炮兵分队" or root.echelon != "division" else "师属炮兵分队",
        echelon=echelon,
        branch=branch,
        type=typ,
        direct_equipment={},
        direct_personnel=q_unknown("旧账未单列该直属分队；人员见后处理估算"),
        source=source,
        metadata={"templateAutoNode": kind, "pendingBreakdown": True, "note": "旧账只给整牌/母账总数，按类别汇列估算；具体分队编号待核"},
    )
    return child


def _add_direct_equipment(node: Node, eq_id: str, share: int, quantity: dict[str, Any]) -> None:
    existing = node.direct_equipment.get(eq_id)
    if existing is None:
        node.direct_equipment[eq_id] = quantity
        return
    old_value = q_value(existing)
    combined = int(old_value) + int(share)
    node.direct_equipment[eq_id] = q_est(combined, basis="旧账分项+分摊估算")
