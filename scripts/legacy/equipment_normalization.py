"""Redistribute auto-estimated weapons by role without losing legacy totals.

The first generator allocated a division's whole inventory to the pre-expansion
regimental roots.  Regimental organic arms were created later and stayed empty,
while generic text matching spread unlike vehicles over every platoon.  This
pass keeps explicitly recorded quantities and moves only estimated weapons to
formation roles that can actually use them.  Assignment remains an estimate;
no historical TO&E claim is added by this module.
"""
from __future__ import annotations

from collections import Counter
from typing import Any

from .structure_common import equipment_kind
from .tree import Node, q_est, split_int

MANAGED_KINDS = {
    "tank", "reconTank", "ifv", "apc", "artillery", "rocket", "mortar",
    "airDefense", "antiTank", "missile", "infantryWeapons",
}
SPECIAL_ROLES = {"recon", "airDefense", "antiTank", "artillery", "mortar", "missile", "armor", "cavalry", "airborne", "infantry"}
# kind family, leaf role, grouping echelon.  Carrier families are kept
# homogeneous at battalion, so a motor-rifle battalion does not receive BMP,
# BTR and BRDM simultaneously.  Other families are homogeneous per company.
FAMILIES = (
    ("tank", {"tank"}, {"armor", "cavalry"}, ("battalion", "company", "platoon")),
    ("reconTank", {"reconTank"}, {"recon"}, ("company", "platoon")),
    ("carriers", {"ifv", "apc"}, {"mechanizedInfantry", "infantry", "cavalry", "airborne", "recon"}, ("battalion", "company", "platoon")),
    ("indirect", {"artillery", "rocket"}, {"artillery"}, ("company", "platoon")),
    ("mortars", {"mortar"}, {"mortar"}, ("company", "platoon")),
    ("airDefense", {"airDefense"}, {"airDefense"}, ("company", "platoon")),
    ("antiTank", {"antiTank"}, {"antiTank"}, ("company", "platoon")),
    ("missile", {"missile"}, {"missile"}, ("company", "platoon")),
)
INFANTRY_WEAPON_ROLES = {"mechanizedInfantry", "infantry", "cavalry", "airborne"}
BASIS = "按兵种岗位重分配估算"


def _role(node: Node, by_id: dict[str, Node]) -> str:
    # Recon platoons inherited the generic 'mechanizedInfantry' branch from
    # their parent template while retaining type='recon'.  Children of mortar
    # companies and missile battalions were expanded as generic artillery, so
    # their duty comes from the first informative ancestor as well.
    if node.branch != "artillery":
        if node.type in {"recon", "mortar"}:
            return node.type
        if node.branch in SPECIAL_ROLES:
            return node.branch
        return node.type if node.type in SPECIAL_ROLES else node.branch
    cur: Node | None = node
    while cur is not None:
        if cur.branch == "missile":
            return "missile"
        if cur.type == "mortar":
            return "mortar"
        cur = by_id.get(cur.parent_id) if cur.parent_id else None
    return "artillery"


def _leaves(root: Node) -> list[Node]:
    return [node for node in root.iter_nodes() if not node.children]


def _groups(leaves: list[Node], by_id: dict[str, Node], level: str) -> list[tuple[Node, list[Node]]]:
    buckets: dict[str, tuple[Node, list[Node]]] = {}
    for leaf in leaves:
        node = leaf
        fallback: Node | None = None
        while node is not None and node.echelon != level:
            if fallback is None and node.echelon in {"company", "regiment", "brigade"}:
                fallback = node
            node = by_id.get(node.parent_id) if node.parent_id is not None else None
        holder = node or fallback or leaf
        if holder.id not in buckets:
            buckets[holder.id] = (holder, [])
        buckets[holder.id][1].append(leaf)
    return list(buckets.values())


def _group_counts(total_by_type: dict[str, int], groups: list[tuple[Node, list[Node]]]) -> dict[str, int]:
    """Hamilton apportionment with at least one whole group per present model."""
    types = list(total_by_type)
    n = len(groups)
    total = sum(total_by_type.values())
    if not types or n == 0 or total <= 0:
        return {}
    if len(types) > n:
        # Not enough homogeneous holders.  The caller retries at company level.
        return {}
    exact = {key: n * total_by_type[key] / total for key in types}
    quotas = {key: max(1, int(exact[key])) for key in types}
    while sum(quotas.values()) < n:
        key = max((k for k in types), key=lambda k: (exact[k] - quotas[k], -types.index(k)))
        quotas[key] += 1
    while sum(quotas.values()) > n:
        key = max((k for k in types if quotas[k] > 1), key=lambda k: (quotas[k] - exact[k], types.index(k)), default=None)
        if key is None:
            break
        quotas[key] -= 1
    return quotas


def _put_leaves(leaves: list[Node], eq_id: str, amount: int) -> None:
    if amount <= 0 or not leaves:
        return
    base, extra = divmod(amount, len(leaves))
    for i, leaf in enumerate(leaves):
        value = base + (1 if i < extra else 0)
        if value > 0:
            leaf.direct_equipment[eq_id] = q_est(value, basis=BASIS)


def normalize_combat_equipment(root: Node, totals: dict[str, int], item_meta: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Replace role-incoherent estimated combat equipment in place.

    Returns counters useful to the generator and tests.  Equipment with an
    explicit ``known`` quantity is never moved.  Logistics, medical, aviation
    and other support allocations are outside this first pass.
    """
    nodes = root.iter_nodes()
    by_id = {node.id: node for node in nodes}
    original = {node.id: dict(node.direct_equipment) for node in nodes}
    known_totals: Counter[str] = Counter()
    for node in nodes:
        for eq_id, quantity in original[node.id].items():
            if quantity.get("status") == "known":
                known_totals[eq_id] += int(quantity.get("value", 0))
    remaining = {eq_id: value - known_totals[eq_id] for eq_id, value in totals.items()
                 if value > known_totals[eq_id] and equipment_kind(eq_id, item_meta.get(eq_id)) in MANAGED_KINDS}
    for node in nodes:
        for eq_id in list(node.direct_equipment):
            if eq_id in remaining and node.direct_equipment[eq_id].get("status") != "known":
                del node.direct_equipment[eq_id]

    leaves = _leaves(root)
    handled: Counter[str] = Counter()
    fallback: dict[str, int] = {}
    mixed_fallbacks: list[str] = []

    has_missile_holders = any(_role(leaf, by_id) == "missile" for leaf in leaves)
    for family, base_kinds, roles, levels in FAMILIES:
        if family == "missile" and not has_missile_holders:
            continue
        kinds = set(base_kinds)
        if family == "indirect" and not has_missile_holders:
            kinds.add("missile")
        eqs = [eq_id for eq_id in totals if eq_id in remaining and equipment_kind(eq_id, item_meta.get(eq_id)) in kinds]
        if not eqs:
            continue
        selected = [leaf for leaf in leaves if _role(leaf, by_id) in roles]
        groups: list[tuple[Node, list[Node]]] = []
        quotas: dict[str, int] = {}
        for level in levels:
            groups = _groups(selected, by_id, level)
            quotas = _group_counts({eq_id: remaining[eq_id] for eq_id in eqs}, groups)
            if quotas:
                break
        if not quotas:
            mixed_fallbacks.extend(eqs)
            continue
        offset = 0
        for eq_id in eqs:
            amount = remaining[eq_id]
            share = quotas[eq_id]
            assigned_groups = groups[offset:offset + share]
            offset += share
            # Groups are weighted by eligible platoons: an oversized staff
            # company must not receive the same slice as a three-platoon
            # company (which previously left its later platoons empty).
            shares = split_int(amount, [len(holder_leaves) for _, holder_leaves in assigned_groups])
            for (_, holder_leaves), assign in zip(assigned_groups, shares):
                _put_leaves(holder_leaves, eq_id, assign)
            handled[eq_id] = amount

    # Infantry weapons belong in rifle/airborne/cavalry subunits, not in the
    # machine-gun or support sections to which the generic splitter sent them.
    infantry_eqs = [eq_id for eq_id in totals if eq_id in remaining and equipment_kind(eq_id, item_meta.get(eq_id)) == "infantryWeapons" and eq_id not in handled]
    infantry_leaves = [leaf for leaf in leaves if _role(leaf, by_id) in INFANTRY_WEAPON_ROLES]
    for eq_id in infantry_eqs:
        amount = remaining[eq_id]
        if infantry_leaves:
            _put_leaves(infantry_leaves, eq_id, amount)
            handled[eq_id] = amount
        else:
            mixed_fallbacks.append(eq_id)

    # Anything with no suitable holder keeps its original estimate.  Nothing
    # is lost or forced into an unrelated branch merely to satisfy a count.
    fallback_entries = 0
    for eq_id in mixed_fallbacks:
        fallback[eq_id] = remaining[eq_id]
        for node in nodes:
            q = original[node.id].get(eq_id)
            if q is not None and q.get("status") != "known":
                node.direct_equipment[eq_id] = q
                fallback_entries += 1
    if fallback_entries == 0 and fallback:
        raise RuntimeError(f"Unallocated managed equipment without fallback: {fallback}")

    return {
        "method": "role-coherent-v1",
        "managedKinds": sorted(MANAGED_KINDS),
        "assignedModels": dict(sorted(handled.items())),
        "fallbackModels": dict(sorted(fallback.items())),
        "fallbackEntries": fallback_entries,
    }
