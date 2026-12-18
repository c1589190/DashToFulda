from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class GenericExpanderMixin:
    def _expand_generic(self, node: Node, echelon: str, branch: str) -> bool:
        if echelon in {"brigade", "regiment"}:
            if branch == "armor":
                if echelon == "brigade":
                    self._expand_generic_mech_brigade(node)
                else:
                    self._expand_generic_tank_battalion(node)
                return True
            if branch in {"mechanizedInfantry", "infantry", "airborne"}:
                if echelon == "brigade":
                    self._expand_generic_mech_brigade(node)
                else:
                    self._expand_infantry_regiment(node)
                return True
            if branch == "cavalry":
                self._expand_generic_mech_brigade(node)
                return True
        if echelon == "battalion":
            if branch == "armor":
                self._expand_generic_tank_battalion(node)
                return True
            if branch in {"mechanizedInfantry", "infantry", "airborne", "cavalry"}:
                if branch == "cavalry":
                    self._expand_us_acr_squadron(node)
                else:
                    self._expand_generic_mech_battalion(node)
                return True
        if echelon == "company":
            if branch == "armor":
                self._expand_generic_tank_company(node)
                return True
            if branch in {"mechanizedInfantry", "infantry", "airborne", "cavalry"}:
                self._expand_generic_mech_company(node)
                return True
        return False

    def _expand_generic_mech_brigade(self, node: Node) -> None:
        total_tanks = self._sum_kind(node, {"tank"})
        total_carriers = self._sum_kind(node, {"ifv", "apc"})
        tank_bns = max(1, int(round(total_tanks / 40.0))) if total_tanks > 0 else 0
        mech_bns = max(1, int(round(total_carriers / 44.0))) if total_carriers > 0 else 0
        tank_bns = min(tank_bns, 3)
        mech_bns = min(mech_bns, 3)
        specs: list[dict[str, Any]] = []
        for i in range(1, tank_bns + 1):
            specs.append({"name": f"第{i}坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"})
        for i in range(1, mech_bns + 1):
            specs.append({"name": f"第{i}装甲步兵营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"})
        specs.append({"name": "旅属炮兵营", "echelon": "battalion", "branch": "artillery", "type": "artillery"})
        specs.append({"name": "旅属反坦克连", "echelon": "company", "branch": "antiTank", "type": "antiTank"})
        specs.append({"name": "旅属工兵与保障分队", "echelon": "company", "branch": "engineer", "type": "engineer"})
        specs.append(self.support_child_spec("旅直属保障分队", "company"))

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                return 1.0 if "坦克营" in name else 0.0
            if kind in {"ifv", "apc", "infantryWeapons"}:
                return 1.0 if "装甲步兵营" in name else 0.0
            if kind in {"artillery", "rocket", "mortar"}:
                return 1.0 if "炮兵营" in name else 0.0
            if kind in {"antiTank"}:
                return 1.0 if "反坦克连" in name else (0.5 if "装甲步兵营" in name else 0.0)
            if kind in {"engineer"}:
                return 1.0 if "工兵" in name else 0.0
            if kind in {"airDefense"}:
                return 1.0 if spec["branch"] == "support" else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="generic-combined-arms-brigade",
            basis=f"按1980年同类旅模板（{tank_bns}坦克营+{mech_bns}装甲步兵营+旅炮兵/反坦克/工兵）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="荷/比/丹及一般NATO旅级模板；装备数按旧账整旅分项估算",
        )

    def _expand_generic_tank_battalion(self, node: Node) -> None:
        total = self._sum_kind(node, {"tank"})
        self_hq = 2 if total >= 40 else 1
        co_w = max(1.0, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}坦克连", "echelon": "company", "branch": "armor", "type": "armor"}
            for i in range(1, 4)
        ]
        specs.append(self.support_child_spec("营直属保障分队", "platoon"))
        self.split_node(
            node, specs,
            template_id="generic-tank-battalion",
            basis=f"按1980年代同类坦克营模板（3连+营部{self_hq}）",
            self_weight=lambda kind: float(self_hq) if kind == "tank" else 0.0,
            spec_weight=lambda spec, kind: (co_w if "坦克连" in spec["name"] and kind == "tank" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
            source_note="通用坦克营：3个坦克连（每连3排+连部）与营部保障",
        )

    def _expand_generic_mech_battalion(self, node: Node) -> None:
        total = self._sum_kind(node, {"ifv", "apc"})
        self_hq = max(1, int(round(total * 0.08))) if total > 0 else 1
        co_w = max(1.0, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}步兵连", "echelon": "company", "branch": node.branch if node.branch in {"mechanizedInfantry", "infantry", "airborne"} else "mechanizedInfantry", "type": node.type if node.branch in {"mechanizedInfantry", "infantry", "airborne"} else "mechanizedInfantry"}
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
                return co_w if "步兵连" in name else 0.0
            if kind in {"mortar", "artillery"}:
                return 1.0 if "迫击炮" in name else 0.0
            if kind in {"antiTank"}:
                return 1.0 if "反坦克" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="generic-infantry-battalion",
            basis=f"按1980年代同类步兵/机步营模板（3步兵连各约{co_w:g}车+营部+迫击炮/反坦克排）",
            self_weight=lambda kind: float(self_hq) if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="通用步兵/机步营：3个步兵连、迫击炮排、反坦克排与营部保障",
        )

    def _expand_generic_tank_company(self, node: Node, *, us: bool = False) -> None:
        total = self._sum_kind(node, {"tank"})
        if total >= 16:
            self_hq = 2 if us else 1
        elif total >= 13:
            self_hq = 2 if us else 1
        else:
            self_hq = 1 if total >= 4 else 0
        pl_w = max(0.5, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}坦克排", "echelon": "platoon", "branch": "armor", "type": "armor"}
            for i in range(1, 4)
        ]
        specs.append(self.support_child_spec("连直属保障班", "section"))
        self.split_node(
            node, specs,
            template_id="generic-tank-company",
            basis=f"按1980年代坦克连模板（3坦克排各约{pl_w:g}辆+连部{self_hq}）",
            self_weight=lambda kind: float(self_hq) if kind == "tank" else 0.0,
            spec_weight=lambda spec, kind: (pl_w if "坦克排" in spec["name"] and kind == "tank" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
            source_note="坦克连：3个坦克排+连部；数量按旧账/上级分配的车辆数拆分",
        )

    def _expand_generic_mech_company(self, node: Node, *, us: bool = False) -> None:
        total = self._sum_kind(node, {"ifv", "apc"})
        self_hq = 1 if total >= 4 else 0
        pl_w = max(0.5, (max(total, 1) - self_hq) / 3.0)
        specs = [
            {"name": f"第{i}排", "echelon": "platoon", "branch": node.branch if node.branch in {"mechanizedInfantry", "infantry", "airborne", "cavalry"} else "mechanizedInfantry", "type": node.type}
            for i in range(1, 4)
        ]
        specs.append(self.support_child_spec("连直属保障班", "section"))

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            if "排" in spec["name"] and "保障" not in spec["name"]:
                if kind in {"ifv", "apc", "infantryWeapons", "antiTank"}:
                    return pl_w
                return 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="generic-mechanized-company",
            basis=f"按1980年代机步/步兵连模板（3排各约{pl_w:g}车+连部{self_hq}）",
            self_weight=lambda kind: float(self_hq) if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="机步/步兵连：3个排+连部；车载武器与输送车按排拆分",
        )

    # ------------------------------------------------------------------
    # Artillery / air defence / missile / air
