from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_value, split_int
from .structure import equipment_kind, template_source

def _branch_leaf_weight(branch: str, echelon: str) -> float:
    if echelon in {"platoon", "section", "squad", "team"}:
        return {
            "armor": 12.0,
            "cavalry": 14.0,
            "recon": 12.0,
            "mechanizedInfantry": 30.0,
            "infantry": 30.0,
            "airborne": 30.0,
            "artillery": 12.0,
            "airDefense": 10.0,
            "missile": 12.0,
            "antiTank": 12.0,
            "engineer": 12.0,
            "signal": 10.0,
            "logistics": 12.0,
            "maintenance": 12.0,
            "medical": 10.0,
            "chemical": 10.0,
            "support": 10.0,
            "headquarters": 8.0,
            "air": 25.0,
            "aviation": 25.0,
            "borderGuard": 25.0,
            "naval": 12.0,
        }.get(branch, 15.0)
    if echelon == "company":
        return {
            "armor": 55.0,
            "cavalry": 110.0,
            "recon": 80.0,
            "mechanizedInfantry": 120.0,
            "infantry": 110.0,
            "airborne": 110.0,
            "artillery": 60.0,
            "airDefense": 55.0,
            "missile": 60.0,
            "antiTank": 60.0,
            "engineer": 70.0,
            "signal": 55.0,
            "logistics": 65.0,
            "maintenance": 60.0,
            "medical": 50.0,
            "chemical": 50.0,
            "support": 60.0,
            "headquarters": 45.0,
            "air": 150.0,
            "aviation": 130.0,
            "borderGuard": 120.0,
            "naval": 60.0,
        }.get(branch, 70.0)
    if echelon == "battalion":
        return {
            "armor": 350.0,
            "cavalry": 500.0,
            "recon": 300.0,
            "mechanizedInfantry": 600.0,
            "infantry": 550.0,
            "airborne": 500.0,
            "artillery": 320.0,
            "airDefense": 300.0,
            "missile": 300.0,
            "antiTank": 300.0,
            "engineer": 350.0,
            "signal": 280.0,
            "logistics": 320.0,
            "maintenance": 300.0,
            "medical": 220.0,
            "chemical": 180.0,
            "support": 280.0,
            "headquarters": 180.0,
            "air": 450.0,
            "aviation": 400.0,
            "borderGuard": 400.0,
            "naval": 250.0,
        }.get(branch, 350.0)
    if echelon == "regiment":
        return 900.0 if branch in {"armor", "artillery", "airDefense"} else (1300.0 if branch in {"mechanizedInfantry", "infantry", "airborne"} else 900.0)
    if echelon == "brigade":
        return 3500.0
    if echelon == "division":
        return 12000.0
    return 50.0


def _hq_weight(node: Node) -> float:
    return {
        "division": 60.0,
        "brigade": 45.0,
        "regiment": 32.0,
        "battalion": 20.0,
        "company": 9.0,
        "platoon": 0.0,
    }.get(node.echelon, 10.0)


def estimate_node_weight(node: Node) -> float:
    if not node.children:
        return _branch_leaf_weight(node.branch, node.echelon)
    return sum(estimate_node_weight(c) for c in node.children) + _hq_weight(node)


def standard_personnel_target(root: Node, facts: dict[str, Any]) -> int | None:
    name = facts.get("name", "")
    type_text = facts.get("type", "")
    system = facts.get("system", "")
    if root.echelon == "division":
        if "坦克师" in name or "坦克师" in type_text:
            return 13000 if system.startswith("east-german") else 11500
        if "摩步师" in name or "摩步师" in type_text or "摩托化步兵师" in type_text:
            return 14506 if system.startswith("east-german") else 13500
        if "机械化步兵师" in name or "机械化步兵师" in type_text:
            if system.startswith("us-"):
                return 18000
            if system.startswith("danish"):
                return 12000
            return 15000
        if "装甲掷弹兵师" in name or "装甲掷弹兵师" in type_text:
            return 16500
        if "装甲师" in name or "装甲师" in type_text:
            if system.startswith("us-"):
                return 16000
            if system.startswith("west-german"):
                return 17000
            if system.startswith("british"):
                return 14000
            if system.startswith("belgian"):
                return 14000
            if system.startswith("east-german"):
                return 13000
            return 14000
        if "防空师" in name or "防空师" in type_text:
            return 16000
        if "炮兵师" in name:
            return 8000
        if "空降" in name or "伞兵" in name:
            return 7000
        return 12000
    if root.echelon == "brigade":
        if system.startswith("us-") and root.branch == "cavalry":
            return 4500
        if root.branch == "airborne":
            return 3000
        if root.branch in {"mechanizedInfantry", "infantry", "armor", "cavalry"}:
            return 3500 if system.startswith("british") else 3000
    if root.echelon == "regiment" and system.startswith("us-") and root.branch == "cavalry":
        return 4500
    if root.echelon == "battalion" and root.branch == "airborne" and system.startswith("east-german"):
        return 500
    return None


def assign_personnel(root: Node, facts: dict[str, Any], item_meta: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Assign estimated direct personnel so every node has a quantity.

    If the legacy ledger has a known personnel total, it is preserved as the
    root target and distributed by formation weights (all sub-quantities are
    explicitly estimated). Otherwise a standard-type target or local template
    weights are used and clearly marked as estimates.
    """
    src = template_source(facts)
    known_total: int | None = None
    known_source: dict[str, Any] | None = None
    if facts.get("personnel", {}).get("status") == "known":
        known_total = int(facts["personnel"]["value"])
        known_source = facts["personnel"].get("source")
    if known_total is not None:
        target = known_total
        target_basis = f"旧账人员总数 {known_total}（旧版兵牌/汇编值，非历史点验）按编制规模分配；子项均为估算"
        target_source = known_source
        target_status = "known"
    else:
        # Air formations: estimate from aircraft/helicopter count (or old plan count) rather than division table.
        aircraft_total = 0
        for node in root.iter_nodes():
            for eq_id, q in node.direct_equipment.items():
                if equipment_kind(eq_id, item_meta.get(eq_id)) in {"aircraft", "aviation"}:
                    aircraft_total += q_value(q)
        air_like = facts.get("branch") in {"air", "aviation"} or any(k in facts.get("name", "") for k in ["航空", "空军", "轰炸", "空域"])
        if aircraft_total == 0 and air_like and facts.get("plannedTotals"):
            aircraft_total = sum(int(e["quantity"].get("value", 0)) for e in facts["plannedTotals"].get("equipment", []))
        if air_like and aircraft_total > 0:
            target = max(100, aircraft_total * 12)
            target_basis = f"旧账未列人员；按旧版机队 {aircraft_total} 架×12 人/架的剧本估算（非历史实有）"
            target_source = src
            target_status = "estimated"
            std = None
        else:
            std = standard_personnel_target(root, facts)
        if not (air_like and aircraft_total > 0):
            if std is not None:
                target = std
                target_basis = f"旧账未列人员；按1980年同类编制标准员额 {std} 估算分配"
                target_source = src
                target_status = "estimated"
            else:
                target = None
                target_basis = ""
                target_source = src
                target_status = "estimated"

    if target is not None:
        personnel_basis = "按旧账员额分摊" if target_status == "known" else "按编制员额估算"
        total_weight = estimate_node_weight(root)

        def assign(node: Node, budget: int, depth: int) -> None:
            if node.metadata.get("noPersonnelAllocation"):
                node.direct_personnel = q_known(0)
                for child in node.children:
                    assign(child, 0, depth + 1)
                return
            if budget <= 0:
                node.direct_personnel = q_est(0, basis=personnel_basis)
                for child in node.children:
                    assign(child, 0, depth + 1)
                return
            if not node.children:
                node.direct_personnel = q_est(budget, basis=personnel_basis)
                return
            frac = {
                "division": 0.02,
                "brigade": 0.03,
                "regiment": 0.04,
                "battalion": 0.06,
                "company": 0.08,
            }.get(node.echelon, 0.05)
            hq = max(1, int(round(budget * frac)))
            if hq >= budget:
                hq = max(0, budget - len(node.children))
            node.direct_personnel = q_est(hq, basis=personnel_basis)
            remaining = budget - hq
            child_weights = [max(0.01, estimate_node_weight(c)) for c in node.children]
            shares = split_int(remaining, child_weights)
            for child, share in zip(node.children, shares):
                assign(child, share, depth + 1)

        assign(root, target, 0)
        root.metadata["personnelTarget"] = {
            "status": target_status,
            "value": target,
            "basis": target_basis,
            "source": target_source,
        }
        return root.metadata["personnelTarget"]

    # Local estimate path for non-divisional units without legacy personnel total.
    basis = "旧账未列人员；按同类分队标准员额估算"
    for node in root.iter_nodes():
        if node.metadata.get("noPersonnelAllocation"):
            node.direct_personnel = q_known(0)
            continue
        if node.children:
            value = int(round(_hq_weight(node) * 1.5)) if node is not root else max(30, int(round(_hq_weight(node) * 2)))
            node.direct_personnel = q_est(value, basis="按同类员额估算")
        else:
            value = int(round(_branch_leaf_weight(node.branch, node.echelon)))
            node.direct_personnel = q_est(value, basis="按同类员额估算")
    root.metadata["personnelTarget"] = {
        "status": "estimated",
        "basis": basis,
        "source": src,
    }
    return root.metadata["personnelTarget"]
