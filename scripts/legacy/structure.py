"""Compatibility facade and top-level base structure builder."""

from __future__ import annotations

from typing import Any

from .tree import Node
from .structure_common import (
    AIR_DEFENSE_UNIT_IDS,
    AIR_UNIT_IDS,
    TEMPLATE_SOURCE,
    classify_subunit,
    equipment_kind,
    is_estimate_note,
    normalize_lookup,
    parse_entry_structure,
    root_branch_and_type,
    source_key,
    template_source,
)
from .base_builder import BaseBuilder
from .special_structure import ensure_special_structure
from .allocation import (
    allocate_remaining_equipment,
    collect_mother_totals,
    current_direct_totals,
    remaining_equipment,
)


def build_base_structure(facts: dict[str, Any], unit_old: dict[str, Any], item_meta: dict[str, dict[str, Any]]) -> tuple[Node, BaseBuilder, dict[str, Any]]:
    root_branch, root_type = root_branch_and_type(facts, unit_old)
    builder = BaseBuilder(facts, root_branch, root_type, template_source(facts))
    builder.process_subunit_equip()
    builder.process_subunits()
    ensure_special_structure(builder)
    if facts.get("legacyState", {}).get("commandOnly"):
        builder.root.metadata["commandOnly"] = True
        for child in builder.root.children:
            child.metadata["commandOnlyReference"] = True
            child.metadata["noExpand"] = True
            child.metadata["noPersonnelAllocation"] = True
            child.direct_equipment = {}
            child.direct_personnel = {"status": "known", "value": 0}
    mother_totals = collect_mother_totals(facts)
    remaining = remaining_equipment(builder.root, mother_totals)
    remaining_before = dict(remaining)
    alloc = allocate_remaining_equipment(builder.root, facts, mother_totals, remaining, item_meta)
    alloc["explicitRemaining"] = remaining_before
    remaining_after = remaining_equipment(builder.root, mother_totals)
    if remaining_after:
        raise RuntimeError(f"Residual equipment remains for {facts['motherId']}: {remaining_after}")
    builder.root.metadata["motherTotals"] = {k: mother_totals[k] for k in sorted(mother_totals)}
    builder.root.metadata["legacyNotes"] = builder.notes
    return builder.root, builder, alloc
