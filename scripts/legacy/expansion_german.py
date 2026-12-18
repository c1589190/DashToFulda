from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class GermanExpanderMixin:
    def _expand_german(self, node: Node, echelon: str, branch: str) -> bool:
        if echelon == "brigade":
            if branch in {"armor", "mechanizedInfantry"}:
                if "装甲教导旅" in node.name and self.facts["motherId"] == "NATO-WG3PD":
                    self._expand_german_lehr_brigade(node)
                else:
                    self._expand_german_brigade(node, branch)
                return True
        if branch == "armor":
            if echelon in {"battalion", "regiment"}:
                self._expand_german_tank_battalion(node)
                return True
            if echelon == "company":
                self._expand_generic_tank_company(node)
                return True
        if branch == "mechanizedInfantry":
            if echelon in {"battalion", "regiment"}:
                self._expand_german_pzgren_battalion(node)
                return True
            if echelon == "company":
                self._expand_generic_mech_company(node)
                return True
        if branch in {"infantry", "airborne"} and echelon == "battalion":
            self._expand_infantry_battalion(node)
            return True
        return False

    def _expand_german_brigade(self, node: Node, branch: str) -> None:
        is_pzgren = any(k in node.name for k in ["装甲掷弹兵旅", "PzGrenBrig"])
        if is_pzgren:
            tank_bns, mech_bns = 1, 2
        else:
            tank_bns, mech_bns = 2, 1
        specs: list[dict[str, Any]] = []
        for i in range(1, tank_bns + 1):
            specs.append({"name": f"第{i}坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"})
        for i in range(1, mech_bns + 1):
            specs.append({"name": f"第{i}装甲掷弹兵营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"})
        specs.append({"name": "旅属装甲炮兵营", "echelon": "battalion", "branch": "artillery", "type": "artillery"})
        specs.append(self.support_child_spec("旅直属保障分队", "company"))

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                return 1.0 if "坦克营" in name else 0.0
            if kind in {"ifv", "apc", "antiTank", "mortar", "infantryWeapons"}:
                return 1.0 if "装甲掷弹兵营" in name else 0.0
            if kind in {"artillery", "rocket"}:
                return 1.0 if "炮兵营" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="bundeswehr-brigade-hs4",
            basis=f"按西德陆军结构4旅模板（{'装甲掷弹兵旅：1坦克营+2装掷营' if is_pzgren else '装甲旅：2坦克营+1装掷营'}+旅炮兵）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="西德HS4：装甲掷弹兵旅=1坦克营+2装甲掷弹兵营；装甲旅=2坦克营+1装甲掷弹兵营；每旅装甲炮兵营",
        )

    def _expand_german_lehr_brigade(self, node: Node) -> None:
        specs = [
            {"name": "第93装甲教导营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "第94装甲教导营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "第91混成装甲教导营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第92装甲掷弹兵教导营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第95装甲炮兵教导营", "echelon": "battalion", "branch": "artillery", "type": "artillery"},
            self.support_child_spec("旅直属保障分队", "company"),
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                if "第93" in name:
                    return 41.0
                if "第94" in name:
                    return 41.0
                if "第91" in name:
                    return 28.0
                return 0.0
            if kind in {"ifv", "apc"}:
                if "第91" in name:
                    return 11.0
                if "第92" in name:
                    return 36.0
                return 0.0
            if kind in {"antiTank", "mortar"}:
                return 1.0 if "第92" in name or "第91" in name else 0.0
            if kind in {"artillery", "rocket"}:
                return 1.0 if "炮兵" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="bundeswehr-panzerlehrbrigade-1980",
            basis="按旧账第9装甲教导旅分项说明（第93营豹2 41、第94营豹1 41、第91混成营豹1 28+黄鼠狼11、第92营黄鼠狼36）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="西德第3装甲师第9装甲教导旅1980年过渡编成；数值取自旧版史料核对中的估算，不是8月点验",
        )

    def _expand_german_tank_battalion(self, node: Node) -> None:
        total = self._sum_kind(node, {"tank"})
        self_hq = 3 if total >= 50 else (2 if total >= 38 else 1)
        co_w = max(1.0, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}坦克连", "echelon": "company", "branch": "armor", "type": "armor"}
            for i in range(1, 4)
        ]
        specs.append(self.support_child_spec("营直属保障连", "company"))
        self.split_node(
            node, specs,
            template_id="bundeswehr-panzerbataillon",
            basis=f"按西德HS4坦克营模板（3坦克连×{co_w:g}+营部{self_hq}）",
            self_weight=lambda kind: float(self_hq) if kind == "tank" else 0.0,
            spec_weight=lambda spec, kind: (co_w if "坦克连" in spec["name"] and kind == "tank" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
            source_note="西德HS4坦克营：3个坦克连（每连3排）及营部/保障；旧账54辆=3连×17+营部3",
        )

    def _expand_german_pzgren_battalion(self, node: Node) -> None:
        total = self._sum_kind(node, {"ifv", "apc"})
        self_hq = 3 if total >= 30 else 1
        co_w = max(1.0, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}装甲掷弹兵连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"}
            for i in range(1, 4)
        ]
        specs.extend([
            {"name": "迫击炮连", "echelon": "company", "branch": "artillery", "type": "mortar"},
            self.support_child_spec("营直属保障连", "company"),
        ])

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind in {"ifv", "apc", "antiTank", "infantryWeapons"}:
                return co_w if "装甲掷弹兵连" in name else 0.0
            if kind in {"mortar", "artillery"}:
                return 1.0 if "迫击炮" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="bundeswehr-panzergrenadierbataillon",
            basis=f"按西德HS4装甲掷弹兵营模板（3装掷连×{co_w:g}车+营部{self_hq}+迫击炮连）",
            self_weight=lambda kind: float(self_hq) if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="西德HS4装甲掷弹兵营：3个装掷连（黄鼠狼/输送车）、120毫米迫击炮连6门、营部与保障",
        )

    # ------------------------------------------------------------------
    # British
