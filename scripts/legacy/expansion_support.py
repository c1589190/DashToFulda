from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_known, q_unknown, q_value, split_int, split_quantity
from .structure import equipment_kind, source_key, template_source

class SupportExpanderMixin:
    def _expand_artillery(self, node: Node) -> None:
        guns = self._sum_kind(node, {"artillery", "rocket", "mortar", "missile"})
        echelon = node.echelon
        if echelon in {"regiment", "brigade"}:
            n_bn = max(1, min(4, int(round(guns / 18.0)))) if guns > 0 else 2
            specs = [
                {"name": f"第{i}炮兵营", "echelon": "battalion", "branch": "artillery", "type": "artillery"}
                for i in range(1, n_bn + 1)
            ]
            specs.append(self.support_child_spec("团/旅直属保障分队", "company"))
            self.split_node(
                node, specs,
                template_id="artillery-regiment",
                basis=f"按1980年炮兵团/旅模板（{n_bn}炮兵营）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "炮兵营" in spec["name"] and kind in {"artillery", "rocket", "mortar", "missile"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="炮兵团/旅：按旧账火炮总数分为若干炮兵营与直属保障",
            )
            return
        if echelon == "battalion":
            specs = [
                {"name": f"第{i}炮兵连", "echelon": "company", "branch": "artillery", "type": "artillery"}
                for i in range(1, 4)
            ]
            specs.append(self.support_child_spec("营直属保障排", "platoon"))
            self.split_node(
                node, specs,
                template_id="artillery-battalion",
                basis="按1980年代炮兵营模板（3炮兵连+营部保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "炮兵连" in spec["name"] and kind in {"artillery", "rocket", "mortar", "missile"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="炮兵营：3个炮兵连（每连若干火力排）",
            )
            return
        if echelon == "company":
            guns_here = guns
            n_pl = 3 if guns_here >= 6 else (2 if guns_here >= 2 else 1)
            specs = [
                {"name": f"第{i}火力排", "echelon": "platoon", "branch": "artillery", "type": "artillery"}
                for i in range(1, n_pl + 1)
            ]
            specs.append(self.support_child_spec("连直属保障班", "section"))
            self.split_node(
                node, specs,
                template_id="artillery-battery",
                basis=f"按1980年代炮兵连模板（{n_pl}个火力排）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "火力排" in spec["name"] and kind in {"artillery", "rocket", "mortar", "missile"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="炮兵连：按火炮数量拆分为2-3个火力排及直属保障",
            )

    def _expand_air_defense(self, node: Node) -> None:
        launchers = self._sum_kind(node, {"airDefense"})
        echelon = node.echelon
        if echelon in {"regiment", "brigade"}:
            n_bn = max(1, min(4, int(round(launchers / 10.0)))) if launchers > 0 else 2
            specs = [
                {"name": f"第{i}防空营", "echelon": "battalion", "branch": "airDefense", "type": "airDefense"}
                for i in range(1, n_bn + 1)
            ]
            specs.append(self.support_child_spec("团/旅直属保障分队", "company"))
            self.split_node(
                node, specs,
                template_id="air-defence-regiment",
                basis=f"按1980年代防空团/旅模板（{n_bn}防空营）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "防空营" in spec["name"] and kind == "airDefense" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="防空团/旅按旧账发射架/高炮总数拆分为防空营与保障分队",
            )
            return
        if echelon == "battalion":
            specs = [
                {"name": f"第{i}防空连", "echelon": "company", "branch": "airDefense", "type": "airDefense"}
                for i in range(1, 4)
            ]
            specs.append(self.support_child_spec("营直属保障排", "platoon"))
            self.split_node(
                node, specs,
                template_id="air-defence-battalion",
                basis="按1980年代防空营模板（3个防空连+保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "防空连" in spec["name"] and kind == "airDefense" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="防空营：3个发射连（每连再分2个排）",
            )
            return
        if echelon == "company":
            n_pl = 2 if launchers >= 2 else 1
            specs = [
                {"name": f"第{i}发射排", "echelon": "platoon", "branch": "airDefense", "type": "airDefense"}
                for i in range(1, n_pl + 1)
            ]
            specs.append(self.support_child_spec("连直属保障班", "section"))
            self.split_node(
                node, specs,
                template_id="air-defence-battery",
                basis=f"按1980年代防空连模板（{n_pl}个发射排+保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "发射排" in spec["name"] and kind == "airDefense" else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="防空连/炮兵连：按发射架/高炮数量拆分为发射排",
            )

    def _expand_antitank(self, node: Node) -> None:
        echelon = node.echelon
        if echelon in {"regiment", "brigade", "battalion"}:
            specs = [
                {"name": f"第{i}反坦克连", "echelon": "company", "branch": "antiTank", "type": "antiTank"}
                for i in range(1, 4)
            ]
            specs.append(self.support_child_spec("直属保障排", "platoon"))
            self.split_node(
                node, specs,
                template_id="anti-tank-battalion",
                basis="按1980年代反坦克营/分队模板（3反坦克连+保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "反坦克连" in spec["name"] and kind in {"antiTank", "infantryWeapons"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="反坦克营/分队：按旧账反坦克导弹/反坦克炮数量拆分为反坦克连与排",
            )
            return
        if echelon == "company":
            specs = [
                {"name": f"第{i}反坦克排", "echelon": "platoon", "branch": "antiTank", "type": "antiTank"}
                for i in range(1, 4)
            ]
            specs.append(self.support_child_spec("连直属保障班", "section"))
            self.split_node(
                node, specs,
                template_id="anti-tank-company",
                basis="按反坦克连模板（3反坦克排+保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "反坦克排" in spec["name"] and kind in {"antiTank", "infantryWeapons"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="反坦克连：按发射器/火炮数量拆分为3个反坦克排及保障",
            )

    def _expand_air(self, node: Node) -> None:
        aircraft = self._sum_kind(node, {"aircraft", "aviation"})
        if aircraft <= 0:
            return
        echelon = node.echelon
        if echelon in {"regiment", "brigade"}:
            n_sqn = 3 if aircraft >= 24 else 2
            specs = [
                {"name": f"第{i}飞行中队", "echelon": "company", "branch": node.branch, "type": node.type}
                for i in range(1, n_sqn + 1)
            ]
            specs.append(self.support_child_spec("地勤与保障分队", "company"))
            self.split_node(
                node, specs,
                template_id="air-wing-squadrons",
                basis=f"按1980年代航空兵联队/团模板（{n_sqn}个飞行中队+地勤保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "飞行中队" in spec["name"] and kind in {"aircraft", "aviation"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="航空兵联队：按旧账飞机/直升机总数均分到2-3个飞行中队；地勤装备归保障分队",
            )
            return
        if echelon in {"battalion", "company"}:
            n_pl = 3 if aircraft >= 12 else 2
            specs = [
                {"name": f"第{i}飞行小队", "echelon": "platoon", "branch": node.branch, "type": node.type}
                for i in range(1, n_pl + 1)
            ]
            specs.append(self.support_child_spec("地勤保障班", "section"))
            self.split_node(
                node, specs,
                template_id="air-squadron-flights",
                basis=f"按1980年代飞行中队模板（{n_pl}个飞行小队+地勤保障）",
                self_weight=lambda kind: 0.0,
                spec_weight=lambda spec, kind: (1.0 if "飞行小队" in spec["name"] and kind in {"aircraft", "aviation"} else (self.support_weight(spec, kind) if spec["branch"] == "support" else 0.0)),
                source_note="飞行中队：按飞机数均分到2-3个飞行小队；旧账只给联队/中队总数时为估算",
            )


# ---------------------------------------------------------------------------
# Personnel assignment
