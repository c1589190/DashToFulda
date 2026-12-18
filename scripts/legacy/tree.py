"""Minimal FormationTree builder and quantity reconciliation helpers."""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Any, Iterable


def q_known(value: int, *, source: Any | None = None, note: str | None = None) -> dict[str, Any]:
    q: dict[str, Any] = {"status": "known", "value": int(value)}
    if source is not None:
        q["source"] = source
    if note:
        q["note"] = note
    return q


def q_est(
    value: int,
    *,
    basis: str,
    source: Any | None = None,
    confidence: float | None = None,
    note: str | None = None,
) -> dict[str, Any]:
    q: dict[str, Any] = {
        "status": "estimated",
        "value": int(value),
        "basis": basis,
    }
    if source is not None:
        q["source"] = source
    if confidence is not None:
        q["confidence"] = confidence
    if note:
        q["note"] = note
    return q


def q_unknown(note: str, *, source: Any | None = None) -> dict[str, Any]:
    q: dict[str, Any] = {"status": "unknown", "note": note}
    if source is not None:
        q["source"] = source
    return q


def q_ambiguous(note: str, *, source: Any | None = None) -> dict[str, Any]:
    q: dict[str, Any] = {"status": "ambiguous", "note": note}
    if source is not None:
        q["source"] = source
    return q


def q_value(q: dict[str, Any]) -> int:
    if q.get("status") in {"known", "estimated"}:
        return int(q.get("value", 0))
    return 0


def q_is_known(q: dict[str, Any]) -> bool:
    return q.get("status") == "known"


def split_int(total: int, weights: Iterable[float]) -> list[int]:
    """Split a non-negative integer into integer shares by largest remainder."""
    ws = [max(0.0, float(w)) for w in weights]
    total = max(0, int(total))
    if not ws:
        return []
    s = sum(ws)
    if total == 0:
        return [0] * len(ws)
    if s <= 0:
        # Keep the total in the first slot rather than losing it.
        out = [0] * len(ws)
        out[0] = total
        return out
    exact = [total * w / s for w in ws]
    floors = [int(math.floor(v)) for v in exact]
    remainder = total - sum(floors)
    order = sorted(range(len(ws)), key=lambda i: (-(exact[i] - floors[i]), i))
    for i in order[:remainder]:
        floors[i] += 1
    return floors


def split_quantity(
    quantity: dict[str, Any],
    weights: list[float],
    *,
    basis: str,
    source: Any | None = None,
    confidence: float | None = None,
) -> list[dict[str, Any] | None]:
    """Split a known/estimated quantity across targets. None means no entry."""
    if quantity.get("status") not in {"known", "estimated"}:
        # Unknown/ambiguous quantities cannot be meaningfully split; keep on first target.
        out: list[dict[str, Any] | None] = [None] * len(weights)
        if weights:
            out[0] = dict(quantity)
        return out
    total = int(quantity.get("value", 0))
    shares = split_int(total, weights)
    out = []
    for value in shares:
        if value == 0:
            out.append(None)
            continue
        item = {
            "status": "estimated",
            "value": value,
            "basis": basis,
        }
        if source is not None:
            item["source"] = source
        if confidence is not None:
            item["confidence"] = confidence
        out.append(item)
    return out


@dataclass
class Node:
    id: str
    parent_id: str | None
    name: str
    side: str
    country: str
    system: str
    echelon: str
    branch: str
    type: str
    direct_personnel: dict[str, Any]
    direct_equipment: dict[str, dict[str, Any]] = field(default_factory=dict)
    source: dict[str, Any] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)
    children: list["Node"] = field(default_factory=list)

    def add_child(
        self,
        *,
        name: str,
        echelon: str,
        branch: str,
        type: str,
        direct_personnel: dict[str, Any] | None = None,
        direct_equipment: dict[str, dict[str, Any]] | None = None,
        source: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> "Node":
        child_id = f"{self.id}:{len(self.children) + 1}"
        child = Node(
            id=child_id,
            parent_id=self.id,
            name=name,
            side=self.side,
            country=self.country,
            system=self.system,
            echelon=echelon,
            branch=branch,
            type=type,
            direct_personnel=direct_personnel or q_unknown("旧账未列该节点人员数"),
            direct_equipment=direct_equipment or {},
            source=source or {"kind": "legacy", "note": "旧账下级条目"},
            metadata=metadata or {},
        )
        self.children.append(child)
        return child

    def iter_nodes(self) -> list["Node"]:
        out = [self]
        for child in self.children:
            out.extend(child.iter_nodes())
        return out

    def depth(self) -> int:
        if not self.children:
            return 0
        return 1 + max(c.depth() for c in self.children)

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "parent_id": self.parent_id,
            "name": self.name,
            "side": self.side,
            "country": self.country,
            "system": self.system,
            "echelon": self.echelon,
            "branch": self.branch,
            "type": self.type,
            "direct": {
                "personnel": self.direct_personnel,
                "equipment": {k: self.direct_equipment[k] for k in sorted(self.direct_equipment)},
            },
            "source": self.source,
        }
        if self.metadata:
            payload["metadata"] = self.metadata
        return payload


def flatten_nodes(root: Node) -> list[dict[str, Any]]:
    return [node.to_dict() for node in root.iter_nodes()]


def aggregate_from_nodes(root: Node) -> dict[str, Any]:
    """Return known/estimated/unknown/ambiguous sums over all nodes."""
    personnel = {"known": 0, "estimated": 0, "unknown": [], "ambiguous": []}
    equipment: dict[str, dict[str, Any]] = {}

    def add_quantity(target: dict[str, Any], q: dict[str, Any], node_id: str, item: str) -> None:
        status = q.get("status")
        if status in {"known", "estimated"}:
            target[status] = target.get(status, 0) + int(q.get("value", 0))
        elif status == "unknown":
            target.setdefault("unknown", []).append({"nodeId": node_id, "item": item, "note": q.get("note")})
        elif status == "ambiguous":
            target.setdefault("ambiguous", []).append({"nodeId": node_id, "item": item, "note": q.get("note")})

    for node in root.iter_nodes():
        add_quantity(personnel, node.direct_personnel, node.id, "personnel")
        for eq_id, q in node.direct_equipment.items():
            bucket = equipment.setdefault(eq_id, {"known": 0, "estimated": 0, "unknown": [], "ambiguous": []})
            add_quantity(bucket, q, node.id, eq_id)
    for bucket in equipment.values():
        bucket["total"] = bucket["known"] + bucket["estimated"]
        bucket["complete"] = not bucket["unknown"] and not bucket["ambiguous"]
    return {"personnel": personnel, "equipment": equipment}


def equipment_quantity_totals(root: Node) -> dict[str, dict[str, int]]:
    """Return per-equipment known/estimated sums (counted once)."""
    out: dict[str, dict[str, int]] = {}
    for node in root.iter_nodes():
        for eq_id, q in node.direct_equipment.items():
            bucket = out.setdefault(eq_id, {"known": 0, "estimated": 0, "total": 0})
            if q.get("status") == "known":
                bucket["known"] += int(q.get("value", 0))
            elif q.get("status") == "estimated":
                bucket["estimated"] += int(q.get("value", 0))
            bucket["total"] = bucket["known"] + bucket["estimated"]
    return out
