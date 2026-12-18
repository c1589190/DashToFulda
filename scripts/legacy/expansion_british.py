from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class BritishExpanderMixin:
    def _expand_british(self, node: Node, echelon: str, branch: str) -> bool:
        if branch == "armor" and echelon in {"regiment", "battalion"}:
            self._expand_british_armor_regiment(node)
            return True
        if branch == "armor" and echelon == "company":
            self._expand_generic_tank_company(node)
            return True
        if branch in {"mechanizedInfantry", "infantry", "airborne"} and echelon == "battalion":
            self._expand_british_mech_battalion(node)
            return True
        if branch in {"mechanizedInfantry", "infantry"} and echelon == "company":
            self._expand_generic_mech_company(node)
            return True
        if branch in {"armor", "mechanizedInfantry"} and echelon == "brigade":
            if "装甲旅" in node.name or "装甲师" in node.name or "特遣队" in node.name:
                self._expand_generic_mech_brigade(node)
                return True
        return False

    def _expand_british_armor_regiment(self, node: Node) -> None:
        total = self._sum_kind(node, {"tank"})
        self_hq = 2
        sqn_w = max(1.0, (max(total, 1) - self_hq) / 4.0)
        specs = [
            {"name": f"第{i}装甲中队", "echelon": "company", "branch": "armor", "type": "armor"}
            for i in range(1, 5)
        ]
        specs.append(self.support_child_spec("团直属保障分队", "company"))
        self.split_node(
            node, specs,
            template_id="british-armoured-regiment",
            basis=f"按1980年英军装甲团模板（4个装甲中队各约{sqn_w:g}辆+团部/保障）",
            self_weight=lambda kind: float(self_hq) if kind == "tank" else 0.0,
            spec_weight=lambda spec, kind: (sqn_w if "装甲中队" in spec["name"] and kind == "tank" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
            source_note="BAOR 1980年装甲团：4个装甲中队（队部+3坦克排），每中队约18辆（74辆制）或16辆（66辆制估算）",
        )

    def _expand_british_mech_battalion(self, node: Node) -> None:
        total = self._sum_kind(node, {"ifv", "apc"})
        self_hq = max(1, total - 39) if total > 39 else 1
        co_w = max(1.0, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}机械化步兵连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"}
            for i in range(1, 4)
        ]
        specs.extend([
            {"name": "迫击炮排", "echelon": "platoon", "branch": "artillery", "type": "mortar"},
            {"name": "反坦克排", "echelon": "platoon", "branch": "antiTank", "type": "antiTank"},
            self.support_child_spec("营直属保障分队", "platoon"),
        ])

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind in {"ifv", "apc", "infantryWeapons"}:
                return co_w if "机械化步兵连" in name else 0.0
            if kind in {"mortar", "artillery"}:
                return 1.0 if "迫击炮" in name else 0.0
            if kind in {"antiTank"}:
                return 1.0 if "反坦克" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="british-mechanised-battalion",
            basis=f"按1980年英军机步营模板（3机步连各约{co_w:g}辆FV432+营部+迫击炮/反坦克排）",
            self_weight=lambda kind: float(self_hq) if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="BAOR机步营：3个机步连（FV432）、81毫米迫击炮排6门、米兰反坦克排",
        )

    # ------------------------------------------------------------------
    # Generic / minor NATO
