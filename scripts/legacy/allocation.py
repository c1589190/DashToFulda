"""Reconcile and allocate residual legacy equipment to formation candidates."""

from __future__ import annotations

from typing import Any

from .tree import Node, q_est, q_unknown, q_value, split_int
from .structure_common import equipment_kind, template_source
from .allocation_rules import (
    BRANCH_FOR_KIND,
    KIND_NODE_NAME,
    _add_direct_equipment,
    _candidate_nodes,
    _create_missing_node,
    _node_weight_for_kind,
)

def collect_mother_totals(facts: dict[str, Any]) -> dict[str, int]:
    totals: dict[str, int] = {}
    for entry in facts["totals"]["equipment"]:
        eq_id = entry["equipmentId"]
        totals[eq_id] = totals.get(eq_id, 0) + int(entry["quantity"]["value"])
    return totals


def current_direct_totals(root: Node) -> dict[str, int]:
    totals: dict[str, int] = {}
    for node in root.iter_nodes():
        for eq_id, q in node.direct_equipment.items():
            totals[eq_id] = totals.get(eq_id, 0) + q_value(q)
    return totals


def remaining_equipment(root: Node, mother_totals: dict[str, int]) -> dict[str, int]:
    direct = current_direct_totals(root)
    rem: dict[str, int] = {}
    for eq_id, total in mother_totals.items():
        diff = total - direct.get(eq_id, 0)
        if diff < 0:
            raise RuntimeError(f"Over-allocation for {eq_id}: direct {direct.get(eq_id)} > mother {total}")
        if diff > 0:
            rem[eq_id] = diff
    return rem




def allocate_remaining_equipment(
    root: Node,
    facts: dict[str, Any],
    mother_totals: dict[str, int],
    remaining: dict[str, int],
    item_meta: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Allocate every remaining model to relevant nodes or a clearly marked support pool."""
    source = template_source(facts)
    allocation_log: list[dict[str, Any]] = []
    auto_nodes: dict[str, Node] = {}
    if not remaining:
        return {"unallocatedAfterEstimated": {}, "allocations": allocation_log}

    for eq_id, total in sorted(remaining.items()):
        meta = item_meta.get(eq_id, {})
        kind = equipment_kind(eq_id, meta)
        classes = BRANCH_FOR_KIND.get(kind, BRANCH_FOR_KIND["support"])
        candidates: list[tuple[Node, float]] = []
        for node in _candidate_nodes(root):
            if node.branch in classes or (kind == "apc" and node.branch in {"armor", "mechanizedInfantry"}):
                if eq_id in node.direct_equipment:
                    # Do not pile a top-level residual onto an already itemized sub-unit.
                    continue
                w = _node_weight_for_kind(root, node, facts, eq_id, kind)
                if w > 0:
                    candidates.append((node, w))
        # Special handling for US ACR squadrons / aviation / support.
        uid = facts["motherId"]
        if facts.get("system") == "us-army" and facts.get("branch") == "cavalry" and uid in {"NATO-11ACR", "NATO-2ACR", "NATO-US3ACR"}:
            squadrons = [n for n in _candidate_nodes(root) if "中队" in n.name and "航空" not in n.name and "支援" not in n.name and not n.children]
            avn = [n for n in _candidate_nodes(root) if ("航空" in n.name or "空中" in n.name) and not n.children]
            support = [n for n in _candidate_nodes(root) if "支援" in n.name or "保障" in n.name]
            hq = [root]
            if kind == "tank" and squadrons:
                candidates = [(n, 41.0 if "装甲骑兵中队" in n.name or "骑兵中队" in n.name else 1.0) for n in squadrons]
            elif kind in {"logistics", "maintenance", "medical", "engineer", "signal", "command", "support"}:
                target_nodes = support if support else []
                if target_nodes:
                    candidates = [(n, 1.0) for n in target_nodes]
                elif kind == "engineer" and "工兵" in " ".join(n.name for n in root.iter_nodes()):
                    candidates = [(n, 1.0) for n in root.iter_nodes() if "工兵" in n.name or "工程" in n.name]
                elif kind in {"logistics", "maintenance", "medical", "signal", "command"}:
                    # create or use a support squadron node
                    existing_support = next((n for n in _candidate_nodes(root) if "支援" in n.name or "保障" in n.name), None)
                    if existing_support:
                        candidates = [(existing_support, 1.0)]
                    else:
                        auto = auto_nodes.get("acr-support")
                        if auto is None:
                            auto = root.add_child(
                                name="支援中队（按11ACR同型估计）",
                                echelon="battalion",
                                branch="support",
                                type="support",
                                direct_equipment={},
                                direct_personnel=q_unknown("旧账未列支援中队人员"),
                                source={"kind": "standard", "note": "template:auto"},
                                metadata={"templateAutoNode": "acr-support", "pendingBreakdown": True},
                            )
                            auto_nodes["acr-support"] = auto
                        candidates = [(auto, 1.0)]
            elif kind in {"aviation", "aircraft"} and avn:
                candidates = [(n, 1.0) for n in avn]
            elif kind in {"airDefense"}:
                existing_ad = next((n for n in _candidate_nodes(root) if n.branch == "airDefense" and not n.children), None)
                if existing_ad:
                    candidates = [(existing_ad, 1.0)]
                else:
                    auto = auto_nodes.get("acr-ad")
                    if auto is None:
                        auto = root.add_child(
                            name="团属防空连",
                            echelon="company",
                            branch="airDefense",
                            type="airDefense",
                            direct_equipment={},
                            direct_personnel=q_unknown("旧账未单列防空连人员"),
                            source={"kind": "standard", "note": "template:auto"},
                            metadata={"templateAutoNode": "acr-ad", "pendingBreakdown": True},
                        )
                        auto_nodes["acr-ad"] = auto
                    candidates = [(auto, 1.0)]
            elif kind in {"ifv", "apc", "artillery", "mortar"} and squadrons:
                # Give each squadron its estimated share, then the residual goes to support/HQ.
                if kind in {"ifv", "apc"}:
                    candidates = [(n, 64.0 if "装甲骑兵" in n.name or "骑兵" in n.name else 1.0) for n in squadrons]
                elif kind == "artillery":
                    candidates = [(n, 6.0) for n in squadrons]
                else:
                    candidates = [(n, 1.0) for n in squadrons]
        # If no candidate for the kind, create a generic node (but prefer existing matching names).
        if not candidates:
            auto = auto_nodes.get(kind)
            if auto is None:
                matching = [n for n in _candidate_nodes(root) if n.branch in classes and not n.children]
                if matching:
                    candidates = [(n, 1.0) for n in matching]
                else:
                    auto = _create_missing_node(root, facts, kind, {"kind": "standard", **source})
                    auto_nodes[kind] = auto
                    candidates = [(auto, 1.0)]
            else:
                candidates = [(auto, 1.0)]
        # Split the model across candidates, marking all as estimated.
        from .tree import split_int
        weights = [w for _, w in candidates]
        shares = split_int(total, weights)
        allocated = 0
        for (node, weight), share in zip(candidates, shares):
            if share <= 0:
                continue
            quantity = q_est(share, basis="整牌分摊估算")
            _add_direct_equipment(node, eq_id, share, quantity)
            allocated += share
        allocation_log.append({
            "equipmentId": eq_id,
            "total": total,
            "allocated": allocated,
            "targets": [{"nodeId": n.id, "name": n.name, "weight": w, "share": s} for (n, w), s in zip(candidates, shares) if s > 0],
            "kind": kind,
        })
    return {"unallocatedAfterEstimated": {}, "allocations": allocation_log}
