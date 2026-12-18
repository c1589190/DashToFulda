from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class UsExpanderMixin:
    def _expand_us(self, node: Node, echelon: str, branch: str) -> bool:
        if branch == "cavalry":
            if echelon == "battalion":
                if "装甲骑兵中队" in node.name or ("中队" in node.name and "航空" not in node.name and "支援" not in node.name):
                    self._expand_us_acr_squadron(node)
                    return True
                if "航空" in node.name or "空中" in node.name:
                    self._expand_air(node)
                    return True
            if echelon == "company":
                self._expand_generic_mech_company(node)
                return True
            if echelon == "regiment":
                self._expand_generic_mech_brigade(node)
                return True
        if branch == "armor":
            if echelon == "brigade":
                self._expand_us_brigade(node, armor=True)
                return True
            if echelon in {"regiment"}:
                self._expand_us_tank_battalion(node)
                return True
            if echelon == "battalion":
                self._expand_us_tank_battalion(node)
                return True
            if echelon == "company":
                self._expand_us_tank_company(node)
                return True
        if branch in {"mechanizedInfantry", "infantry"}:
            if echelon == "brigade":
                self._expand_us_brigade(node, armor=False)
                return True
            if echelon == "battalion":
                self._expand_us_mech_battalion(node)
                return True
            if echelon == "company":
                self._expand_us_mech_company(node)
                return True
        if branch in {"airborne", "recon", "cavalry"}:
            if echelon == "battalion":
                self._expand_infantry_battalion(node)
                return True
        return False

    def _expand_us_acr_squadron(self, node: Node) -> None:
        # Armored cavalry squadron: 3 cavalry troops + tank company + howitzer battery + HQ/support.
        specs = [
            {"name": "第1装甲骑兵连", "echelon": "company", "branch": "cavalry", "type": "cavalry"},
            {"name": "第2装甲骑兵连", "echelon": "company", "branch": "cavalry", "type": "cavalry"},
            {"name": "第3装甲骑兵连", "echelon": "company", "branch": "cavalry", "type": "cavalry"},
            {"name": "坦克连", "echelon": "company", "branch": "armor", "type": "armor"},
            {"name": "榴弹炮连", "echelon": "company", "branch": "artillery", "type": "artillery"},
            {"name": "中队部与支援分队", "echelon": "platoon", "branch": "headquarters", "type": "headquarters"},
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                if "装甲骑兵连" in name:
                    return 8.0
                if name == "坦克连":
                    return 17.0
                return 0.0
            if kind in {"ifv", "apc"}:
                if "装甲骑兵连" in name:
                    return 16.0
                if "中队部" in name:
                    return 16.0
                if name == "榴弹炮连":
                    return 2.0
                return 0.0
            if kind == "artillery":
                return 6.0 if name == "榴弹炮连" else 0.0
            if kind in {"mortar", "antiTank", "infantryWeapons"}:
                if "装甲骑兵连" in name:
                    return 11.0 if kind == "antiTank" else 1.0
                if "中队部" in name:
                    return 2.0
                return 0.0
            if kind in {"airDefense", "command", "logistics", "maintenance", "medical", "signal", "engineer", "support"}:
                return 1.0 if "中队部" in name else 0.0
            return 1.0 if "中队部" in name else 0.0

        self.split_node(
            node, specs,
            template_id="us-armored-cavalry-squadron",
            basis="按1980年美军装甲骑兵中队模板（3骑兵连+1坦克连17车+榴弹炮连）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="美军装甲骑兵中队：HHT、3个装甲骑兵连、坦克连（3排×5+连部2=17）及155毫米榴弹炮连",
        )

    def _expand_us_tank_battalion(self, node: Node) -> None:
        total_tanks = self._sum_kind(node, {"tank"})
        if total_tanks >= 56:
            n_co, self_hq = 4, 2
        elif total_tanks >= 40:
            n_co, self_hq = 3, 3
        else:
            n_co, self_hq = 3, 1
        specs = [
            {"name": f"第{i}坦克连", "echelon": "company", "branch": "armor", "type": "armor"}
            for i in range(1, n_co + 1)
        ]
        specs.append(self.support_child_spec("营直属保障分队", "platoon"))
        co_weight = max(1.0, (max(total_tanks, 1) - self_hq) / n_co)

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            if kind == "tank":
                return co_weight if "坦克连" in spec["name"] else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="us-tank-battalion",
            basis=f"按1980年代美军坦克营模板（{n_co}坦克连×{co_weight:g}+营部{self_hq}）",
            self_weight=lambda kind: float(self_hq) if kind == "tank" else 0.0,
            spec_weight=spec_weight,
            source_note="美军1980年代坦克营：54辆（3连×17+营部3）或58辆（4连×14+营部2）两种口径；按实际H+0总数取比例",
        )

    def _expand_us_tank_company(self, node: Node) -> None:
        self._expand_generic_tank_company(node, us=True)

    def _expand_us_brigade(self, node: Node, *, armor: bool) -> None:
        total_tanks = self._sum_kind(node, {"tank"})
        total_carriers = self._sum_kind(node, {"ifv", "apc"})
        tank_bns = 0
        if total_tanks > 0:
            tank_bns = max(1, int(round(total_tanks / 58.0)))
            if tank_bns == 1 and total_tanks >= 80:
                tank_bns = 2
        mech_bns = 0
        if total_carriers > 0:
            mech_bns = max(1, int(round(total_carriers / 54.0)))
        specs: list[dict[str, Any]] = []
        for i in range(1, tank_bns + 1):
            specs.append({"name": f"第{i}坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"})
        for i in range(1, mech_bns + 1):
            specs.append({"name": f"第{i}机械化步兵营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"})
        specs.append({"name": "旅属炮兵营", "echelon": "battalion", "branch": "artillery", "type": "artillery"})
        specs.append(self.support_child_spec("旅直属保障分队", "company"))

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                return 1.0 if "坦克营" in name else 0.0
            if kind in {"ifv", "apc"}:
                return 1.0 if "机械化步兵营" in name else 0.0
            if kind in {"artillery", "rocket", "mortar"}:
                return 1.0 if "炮兵营" in name and kind in {"artillery", "rocket"} else 0.0
            if kind in {"antiTank", "infantryWeapons"}:
                return 1.0 if "机械化步兵营" in name else 0.0
            if kind == "airDefense":
                return 1.0 if spec["branch"] == "support" else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="us-combined-arms-brigade",
            basis=f"按1980年代美军装甲/机械化旅模板（{tank_bns}坦克营+{mech_bns}机步营+炮兵营+保障）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="美军重型旅：2坦克营+1机步营/1坦克营+2机步营的ROAD模板，按旧账装备数反推营数",
        )

    def _expand_us_mech_battalion(self, node: Node) -> None:
        total_carriers = self._sum_kind(node, {"ifv", "apc"})
        if total_carriers >= 64:
            self_hq, support_w = 1.0, max(1.0, float(total_carriers - 49))
        else:
            self_hq, support_w = max(1.0, float(total_carriers - 48)) if total_carriers > 48 else 1.0, 0.0
        if total_carriers >= 64:
            co_w = 16.0
            self_hq = 1.0
            support_w = max(1.0, float(total_carriers) - 1 - 48)
        else:
            co_w = max(1.0, (max(total_carriers, 1) - 1 - (1 if total_carriers > 54 else 0)) / 3.0)
            self_hq = 1.0
            support_w = 1.0
        specs = [
            {"name": "第1机械化步兵连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第2机械化步兵连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第3机械化步兵连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "反坦克排", "echelon": "platoon", "branch": "antiTank", "type": "antiTank"},
            {"name": "迫击炮排", "echelon": "platoon", "branch": "artillery", "type": "mortar"},
            {"name": "营直属保障分队", "echelon": "platoon", "branch": "support", "type": "support"},
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind in {"ifv", "apc"}:
                if "机械化步兵连" in name:
                    return co_w
                if "保障" in name:
                    return support_w
                return 0.0
            if kind in {"antiTank"}:
                return 1.0 if "反坦克" in name else (0.2 if "机械化步兵连" in name else 0.0)
            if kind in {"mortar", "artillery"}:
                return 1.0 if "迫击炮" in name else 0.0
            if kind in {"infantryWeapons"}:
                return 1.0 if "机械化步兵连" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="us-mechanized-infantry-battalion",
            basis="按1980年代美军机步营模板（3机步连+反坦克排+迫击炮排+营部）",
            self_weight=lambda kind: self_hq if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="美军机步营：3个机步连（每连3排+连部，M113/IFV 16车量级）、反坦克与迫击炮排",
        )

    def _expand_us_mech_company(self, node: Node) -> None:
        self._expand_generic_mech_company(node, us=True)

    # ------------------------------------------------------------------
    # West German
