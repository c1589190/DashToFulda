from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class SovietExpanderMixin:
    def _expand_soviet(self, node: Node, echelon: str, branch: str) -> bool:
        if branch == "armor":
            if echelon in {"regiment", "brigade"}:
                self._expand_soviet_tank_regiment(node)
                return True
            if echelon == "battalion":
                self._expand_soviet_tank_battalion(node)
                return True
            if echelon == "company":
                self._expand_generic_tank_company(node)
                return True
        if branch == "mechanizedInfantry":
            if echelon in {"regiment", "brigade"}:
                self._expand_soviet_mr_regiment(node)
                return True
            if echelon == "battalion":
                self._expand_soviet_mr_battalion(node)
                return True
            if echelon == "company":
                self._expand_generic_mech_company(node)
                return True
        if branch in {"infantry", "airborne", "cavalry", "recon"}:
            if echelon in {"regiment", "brigade"}:
                self._expand_infantry_regiment(node)
                return True
            if echelon == "battalion":
                self._expand_infantry_battalion(node)
                return True
            if echelon == "company":
                self._expand_generic_mech_company(node)
                return True
        return False

    def _expand_soviet_tank_regiment(self, node: Node) -> None:
        specs = [
            {"name": "第1坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "第2坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "第3坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "摩步营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "团属防空排", "echelon": "platoon", "branch": "airDefense", "type": "airDefense"},
            {"name": "团属反坦克排", "echelon": "platoon", "branch": "antiTank", "type": "antiTank"},
            self.support_child_spec("团直属保障分队"),
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                if "坦克营" in name:
                    return 31.0
                if "摩步营" in name:
                    return 0.0
                return 0.0
            if kind in {"ifv", "apc"}:
                return 36.0 if name == "摩步营" else 0.0
            if kind in {"mortar", "infantryWeapons"}:
                return 6.0 if name == "摩步营" else 0.0
            if kind == "airDefense":
                return 1.0 if "防空" in name else 0.0
            if kind == "antiTank":
                return 1.0 if "反坦克" in name else 0.0
            if kind == "engineer" and spec["branch"] == "support":
                return 0.2
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="soviet-tank-regiment",
            basis="按1980年苏军/东德坦克团模板（团部1+3坦克营×31+1摩步营）",
            self_weight=lambda kind: 1.0 if kind == "tank" else 0.0,
            spec_weight=spec_weight,
            source_note="苏军/东德坦克团：3坦克营+1摩步营；团部保留1辆指挥坦克为估算",
        )

    def _expand_soviet_tank_battalion(self, node: Node) -> None:
        specs = [
            {"name": "第1坦克连", "echelon": "company", "branch": "armor", "type": "armor"},
            {"name": "第2坦克连", "echelon": "company", "branch": "armor", "type": "armor"},
            {"name": "第3坦克连", "echelon": "company", "branch": "armor", "type": "armor"},
            self.support_child_spec("营直属保障分队", "platoon"),
        ]
        self.split_node(
            node, specs,
            template_id="soviet-tank-battalion",
            basis="按1980年苏军/东德坦克营模板（营部1+3连×10）",
            self_weight=lambda kind: 1.0 if kind == "tank" else 0.0,
            spec_weight=lambda spec, kind: (10.0 if "坦克连" in spec["name"] and kind == "tank" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
            source_note="坦克营：营部1辆+3个10辆制坦克连（3排×3+连部1）",
        )

    def _expand_soviet_mr_regiment(self, node: Node) -> None:
        specs = [
            {"name": "第1摩步营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第2摩步营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第3摩步营", "echelon": "battalion", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "坦克营", "echelon": "battalion", "branch": "armor", "type": "armor"},
            {"name": "团属炮兵营", "echelon": "battalion", "branch": "artillery", "type": "artillery"},
            {"name": "团属反坦克分队", "echelon": "company", "branch": "antiTank", "type": "antiTank"},
            {"name": "团属防空排", "echelon": "platoon", "branch": "airDefense", "type": "airDefense"},
            self.support_child_spec("团直属保障分队"),
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind == "tank":
                return 31.0 if name == "坦克营" else 0.0
            if kind in {"ifv", "apc"}:
                return 32.0 if "摩步营" in name else 0.0
            if kind == "mortar":
                return 6.0 if "摩步营" in name else 0.0
            if kind in {"artillery", "rocket"}:
                return 18.0 if "炮兵营" in name else 0.0
            if kind == "antiTank":
                return 1.0 if "反坦克" in name else 0.0
            if kind == "airDefense":
                return 1.0 if "防空" in name else 0.0
            if kind == "infantryWeapons":
                return 6.0 if "摩步营" in name else 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="soviet-mr-regiment",
            basis="按1980年苏军/东德摩步团模板（3摩步营+1坦克营+团炮兵等）",
            self_weight=lambda kind: 0.0,
            spec_weight=spec_weight,
            source_note="摩步团：3个摩步营（各3连）、1个坦克营、团炮兵与支援",
        )

    def _expand_soviet_mr_battalion(self, node: Node) -> None:
        specs = [
            {"name": "第1摩步连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第2摩步连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "第3摩步连", "echelon": "company", "branch": "mechanizedInfantry", "type": "mechanizedInfantry"},
            {"name": "迫击炮排", "echelon": "platoon", "branch": "artillery", "type": "mortar"},
            {"name": "反坦克排", "echelon": "platoon", "branch": "antiTank", "type": "antiTank"},
            self.support_child_spec("营直属保障分队", "platoon"),
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            name = spec["name"]
            if kind in {"ifv", "apc"}:
                return 10.0 if "摩步连" in name else 0.0
            if kind == "mortar":
                return 1.0 if "迫击炮" in name else 0.0
            if kind in {"antiTank", "infantryWeapons"}:
                return 1.0 if ("反坦克" in name or "迫击炮" in name) else (1.0 if spec["branch"] == "support" else 0.0)
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="soviet-mr-battalion",
            basis="按1980年苏军/东德摩步营模板（营部+3摩步连各10车+迫击炮/反坦克排）",
            self_weight=lambda kind: 2.0 if kind in {"ifv", "apc"} else 0.0,
            spec_weight=spec_weight,
            source_note="摩步营：3个摩步连（每连3排+连部）、迫击炮排、反坦克排及保障",
        )

    def _expand_infantry_regiment(self, node: Node) -> None:
        specs = [
            {"name": "第1营", "echelon": "battalion", "branch": node.branch, "type": node.type},
            {"name": "第2营", "echelon": "battalion", "branch": node.branch, "type": node.type},
            {"name": "第3营", "echelon": "battalion", "branch": node.branch, "type": node.type},
            {"name": "团属火力分队", "echelon": "company", "branch": "artillery", "type": "artillery"},
            self.support_child_spec("团直属保障分队"),
        ]
        self.split_node(
            node, specs,
            template_id="infantry-regiment",
            basis="按三营制步兵团/空降团模板拆分营与团属火力",
            self_weight=lambda kind: 0.0,
            spec_weight=lambda spec, kind: (1.0 if spec["name"].endswith("营") else (1.0 if spec["branch"] in {"artillery", "antiTank", "airDefense"} and kind in {"artillery", "mortar", "rocket", "antiTank", "airDefense"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0))),
            source_note="步兵团：3个步兵/空降营，团属火力与保障",
        )

    def _expand_infantry_battalion(self, node: Node) -> None:
        specs = [
            {"name": "第1步兵连", "echelon": "company", "branch": node.branch, "type": node.type},
            {"name": "第2步兵连", "echelon": "company", "branch": node.branch, "type": node.type},
            {"name": "第3步兵连", "echelon": "company", "branch": node.branch, "type": node.type},
            {"name": "火力连", "echelon": "company", "branch": "support", "type": "support"},
            self.support_child_spec("营直属保障分队", "platoon"),
        ]

        def spec_weight(spec: dict[str, Any], kind: str) -> float:
            if "步兵连" in spec["name"]:
                if kind in {"ifv", "apc", "infantryWeapons", "antiTank"}:
                    return 1.0
                return 0.0
            if spec["name"] == "火力连":
                if kind in {"mortar", "artillery", "rocket", "antiTank", "airDefense", "infantryWeapons"}:
                    return 0.5
                return 0.0
            return self.support_weight(spec, kind)

        self.split_node(
            node, specs,
            template_id="infantry-battalion",
            basis="按三连制步兵/空降营模板拆分连排",
            self_weight=lambda kind: 0.2 if kind in {"ifv", "apc", "infantryWeapons"} else 0.0,
            spec_weight=spec_weight,
            source_note="步兵/空降营：3个步兵连、火力连与营直属分队",
        )

    # ------------------------------------------------------------------
    # US
