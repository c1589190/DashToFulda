"""Recursive combat/formation expansion orchestration."""

from __future__ import annotations

from typing import Any, Callable

from .tree import Node, q_est, q_unknown, q_value, split_quantity
from .structure import equipment_kind, source_key, template_source
from .expansion_soviet import SovietExpanderMixin
from .expansion_us import UsExpanderMixin
from .expansion_german import GermanExpanderMixin
from .expansion_british import BritishExpanderMixin
from .expansion_generic import GenericExpanderMixin
from .expansion_support import SupportExpanderMixin
from .personnel import assign_personnel


def _sum_kind(node: Node, item_meta: dict[str, dict[str, Any]], kinds: set[str]) -> int:
    total = 0
    for eq_id, q in node.direct_equipment.items():
        if equipment_kind(eq_id, item_meta.get(eq_id)) in kinds:
            total += q_value(q)
    return total


class Expander(
    SovietExpanderMixin,
    UsExpanderMixin,
    GermanExpanderMixin,
    BritishExpanderMixin,
    GenericExpanderMixin,
    SupportExpanderMixin,
):
    def __init__(self, facts: dict[str, Any], item_meta: dict[str, dict[str, Any]]):
        self.facts = facts
        self.item_meta = item_meta
        self.src = template_source(facts)
        self.system = facts.get("system", "")
        self.country = facts.get("country", "")

    def _sum_kind(self, node: Node, kinds: set[str]) -> int:
        return _sum_kind(node, self.item_meta, kinds)

    # ------------------------------------------------------------------
    # Generic split helper

    def split_node(
        self,
        node: Node,
        specs: list[dict[str, Any]],
        *,
        template_id: str,
        basis: str,
        self_weight: Callable[[str], float] | None = None,
        spec_weight: Callable[[dict[str, Any], str], float] | None = None,
        source_note: str | None = None,
    ) -> None:
        """Create child specs and split this node's direct equipment to self+children."""
        if not specs:
            return
        children: list[Node] = []
        for spec in specs:
            child_meta: dict[str, Any] = {}
            if spec.get("note"):
                child_meta["legacyNote"] = spec["note"]
            if spec.get("pending"):
                child_meta["pendingBreakdown"] = True
            child = node.add_child(
                name=spec["name"],
                echelon=spec.get("echelon", "platoon"),
                branch=spec.get("branch", node.branch),
                type=spec.get("type", spec.get("branch", node.type)),
                direct_equipment={},
                direct_personnel=q_unknown("旧账未列该节点人员"),
                source={"kind": "standard", "note": f"template:{template_id}"},
                metadata=child_meta or None,
            )
            spec["_node"] = child
            children.append(child)

        new_self: dict[str, dict[str, Any]] = {}
        child_eq: dict[str, dict[str, dict[str, Any]]] = {c.id: {} for c in children}
        for eq_id, q in node.direct_equipment.items():
            kind = equipment_kind(eq_id, self.item_meta.get(eq_id))
            sw = self_weight(kind) if self_weight else 0.0
            cws = [spec_weight(spec, kind) if spec_weight else 1.0 for spec in specs]
            weights = [max(0.0, float(sw))] + [max(0.0, float(w)) for w in cws]
            if sum(weights) <= 0:
                weights = [1.0] + [0.0] * len(specs)
            shares = split_quantity(
                q,
                weights,
                basis="模板拆分估算",
                source=None,
                confidence=None,
            )
            if shares[0] is not None:
                new_self[eq_id] = shares[0]
            for idx, child in enumerate(children, start=1):
                if shares[idx] is not None:
                    child_eq[child.id][eq_id] = shares[idx]
        node.direct_equipment = new_self
        for child in children:
            child.direct_equipment = child_eq[child.id]
        node.metadata["expandedByTemplate"] = template_id

    def support_child_spec(self, name: str = "直属保障分队", echelon: str = "company") -> dict[str, Any]:
        return {"name": name, "echelon": echelon, "branch": "support", "type": "support", "pending": True}

    @staticmethod
    def support_weight(spec: dict[str, Any], kind: str) -> float:
        if spec.get("branch") == "support":
            if kind in {"logistics", "maintenance", "medical", "signal", "engineer", "command", "support", "chemical", "sensor"}:
                return 1.0
            return 0.0
        return 0.0

    # ------------------------------------------------------------------
    # Entry point

    def expand_all(self) -> None:
        root = self._root
        for child in list(root.children):
            self._visit(child, 1)
        # If root has no children, leave it as a single node (off-map support groups etc.).

    def _visit(self, node: Node, depth: int) -> None:
        if node.children:
            for child in list(node.children):
                self._visit(child, depth + 1)
            return
        if depth > 7:
            return
        if self._expand_one(node, depth):
            for child in list(node.children):
                self._visit(child, depth + 1)

    def _expand_one(self, node: Node, depth: int) -> bool:
        if node.metadata.get("noExpand"):
            return False
        echelon = node.echelon
        branch = node.branch
        if branch in {"air", "aviation"} and echelon in {"regiment", "brigade", "battalion", "company"}:
            if self._sum_kind(node, {"aircraft", "aviation"}) > 0:
                self._expand_air(node)
                return True
        if branch in {"artillery", "missile", "airDefense", "antiTank"} and echelon in {"regiment", "brigade", "battalion", "company"}:
            if branch in {"artillery", "missile"}:
                self._expand_artillery(node)
                return True
            if branch == "airDefense":
                self._expand_air_defense(node)
                return True
            if branch == "antiTank" and echelon in {"regiment", "brigade", "battalion", "company"}:
                self._expand_antitank(node)
                return True
        if branch not in {"armor", "mechanizedInfantry", "infantry", "airborne", "cavalry", "recon"}:
            return False
        if echelon not in {"regiment", "brigade", "battalion", "company"}:
            return False
        key = source_key(self.facts)
        handled = False
        if key in {"soviet", "nva"}:
            handled = self._expand_soviet(node, echelon, branch)
        elif key == "us":
            handled = self._expand_us(node, echelon, branch)
        elif key == "frg":
            handled = self._expand_german(node, echelon, branch)
        elif key == "british":
            handled = self._expand_british(node, echelon, branch)
        if handled:
            return True
        return self._expand_generic(node, echelon, branch)

    # ------------------------------------------------------------------
    # Soviet / NVA



def expand_tree(root: Node, facts: dict[str, Any], item_meta: dict[str, dict[str, Any]]) -> None:
    exp = Expander(facts, item_meta)
    exp._root = root
    exp.expand_all()
    assign_personnel(root, facts, item_meta)
