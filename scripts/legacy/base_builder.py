"""Build base formation nodes from legacy subunit labels."""

from __future__ import annotations

import re
from typing import Any

from .classify import classify_name, clean_display_name, parse_location_suffix, split_combined_names
from .tree import Node, q_est, q_known, q_unknown, q_value, split_int
from .structure_common import (
    TEMPLATE_SOURCE,
    classify_subunit,
    is_estimate_note,
    normalize_lookup,
    parse_entry_structure,
    template_source,
)

class BaseBuilder:
    def __init__(self, facts: dict[str, Any], root_branch: str, root_type: str, template_src: dict[str, Any]):
        self.facts = facts
        self.root_branch = root_branch
        self.root_type = root_type
        self.template_src = template_src
        self.root = Node(
            id=facts["motherId"],
            parent_id=None,
            name=facts["name"],
            side=facts["side"],
            country=facts["country"],
            system=facts["system"],
            echelon=facts["echelon"],
            branch=root_branch,
            type=root_type,
            direct_personnel=q_unknown("旧账未列该节点直属人员；人员分配见后处理"),
            direct_equipment={},
            source={
                "kind": "legacy",
                "title": "《富尔达 1980》0.7.0 H+0 统一账",
                "locator": facts["source"]["locator"],
                "note": "根节点；母账合计只用于对账，不写入根节点直属。",
            },
            metadata={
                "motherId": facts["motherId"],
                "legacyName": facts["name"],
                "legacyType": facts["type"],
                "assignedSeat": facts["assignedSeat"],
                "legacyNotes": [],
            },
        )
        self.by_lookup: dict[str, Node] = {}
        self.group_parents: dict[str, Node] = {}
        self.aggregate_counts: dict[str, int] = {}
        self.base_nodes: list[Node] = []
        self.notes: list[str] = []

    def register(self, node: Node) -> None:
        self.by_lookup.setdefault(normalize_lookup(node.name), node)
        if node not in self.base_nodes:
            self.base_nodes.append(node)

    def find(self, name: str) -> Node | None:
        return self.by_lookup.get(normalize_lookup(name))

    def ensure_group(self, name: str, location: str | None = None) -> Node:
        key = normalize_lookup(name)
        existing = self.by_lookup.get(key)
        if existing:
            return existing
        echelon, branch, typ = classify_subunit(name, self.root_branch, self.root_type)
        group = self.root.add_child(
            name=name,
            echelon=echelon,
            branch=branch,
            type=typ,
            direct_equipment={},
            direct_personnel=q_unknown("旧账未列集团/旅部直属人员；见后处理估算"),
            source={"kind": "legacy", "note": "按旧账同名条目前缀归组"},
            metadata={"group": True, "legacyLocation": location} if location else {"group": True},
        )
        self.group_parents[key] = group
        self.register(group)
        return group

    def counts_to_equipment(self, counts: dict[str, int], *, status: str, basis: str, locator: str) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for eq_id, value in counts.items():
            if status == "known":
                out[eq_id] = q_known(value)
            else:
                out[eq_id] = q_est(value, basis="旧账条目估算")
        return out

    def add_entry(
        self,
        name: str,
        *,
        counts: dict[str, int] | None,
        location: str | None,
        note: str,
        locator: str,
        parent_hint: str | None = None,
        forced_estimate: bool = False,
        split_note: bool = False,
    ) -> list[Node]:
        counts = counts or {}
        parent: Node | None = None
        if parent_hint:
            parent = self.ensure_group(parent_hint, location)
        else:
            parent = self.root
        created: list[Node] = []
        echelon, branch, typ = classify_subunit(name, self.root_branch, self.root_type)
        status = "estimated" if (forced_estimate or is_estimate_note(note) or split_note) else "known"
        basis = note or ("合并条目均分估算" if split_note else "旧账估算")
        equipment = self.counts_to_equipment(counts, status=status, basis=basis, locator=locator)
        node = parent.add_child(
            name=clean_display_name(name),
            echelon=echelon,
            branch=branch,
            type=typ,
            direct_equipment=equipment,
            direct_personnel=q_unknown("旧账未列该分队人员；见后处理估算"),
            source={
                "kind": "legacy",
                "title": "富尔达1980 0.7.0 H+0 统一账",
                "locator": locator,
                **({"note": note} if note else {}),
            },
            metadata={
                **({"legacyLocation": location} if location else {}),
                **({"legacyNote": note} if note else {}),
                **({"legacyRawName": name} if split_note else {}),
                **({"pendingBreakdown": True} if not counts and branch in {"armor", "mechanizedInfantry", "infantry", "airborne", "cavalry", "artillery", "airDefense"} else {}),
            },
        )
        self.register(node)
        created.append(node)
        return created

    def process_subunit_equip(self) -> None:
        for entry in self.facts.get("legacySubunitEquip") or []:
            raw_name = entry["name"]
            counts = entry.get("counts") or {}
            if any(k in raw_name for k in ["拟编", "随师形成", "随师动员", "本土动员", "军籍与战时编组"]):
                self.notes.append(f"旧账说明条目：{raw_name}")
                continue
            if entry.get("aggregate"):
                for eq_id, n in counts.items():
                    self.aggregate_counts[eq_id] = self.aggregate_counts.get(eq_id, 0) + int(n)
                if entry.get("note"):
                    self.notes.append(f"旧账整牌估算条目：{entry['note']}")
                continue
            parent_hint, leaf = parse_entry_structure(raw_name)
            # Strip location from leaf if it leaked in.
            leaf, extra_loc = parse_location_suffix(leaf)
            location = entry.get("location") or extra_loc
            split_names = split_combined_names(leaf)
            if not split_names:
                continue
            if len(split_names) > 1:
                # Divide counts evenly, respecting remainders; result is an estimate.
                from .tree import split_int
                shares = {eq: split_int(v, [1] * len(split_names)) for eq, v in counts.items()}
                for idx, sub_name in enumerate(split_names):
                    sub_counts = {eq: arr[idx] for eq, arr in shares.items() if arr[idx] != 0}
                    self.add_entry(
                        sub_name,
                        counts=sub_counts,
                        location=location,
                        note=(entry.get("note") or "") + ("；" if entry.get("note") else "") + "旧账合并条目按名称均分（估算）",
                        locator=f"subunitEquip[{entry['index']}].{raw_name} → {sub_name}",
                        parent_hint=parent_hint,
                        forced_estimate=True,
                        split_note=True,
                    )
            else:
                self.add_entry(
                    split_names[0],
                    counts=counts,
                    location=location,
                    note=entry.get("note") or "",
                    locator=f"subunitEquip[{entry['index']}] {raw_name}",
                    parent_hint=parent_hint,
                )

    def process_subunits(self) -> None:
        for entry in self.facts.get("legacySubunits") or []:
            original = entry.get("original") or ""
            name = entry.get("name") or ""
            location = entry.get("location")
            note = entry.get("note")
            if not name:
                continue
            if any(k in original for k in ["军籍与战时编组", "动员梯队", "本土动员梯队", "不计入开局", "未核库存", "拟编", "随师形成", "随师动员"]):
                self.notes.append(f"旧账说明条目：{original}")
                continue
            existing = self.find(name)
            if existing:
                if location and not existing.metadata.get("legacyLocation"):
                    existing.metadata["legacyLocation"] = location
                continue
            # Merge slightly different headquarters labels describing the same legacy HQ entry.
            if "司令部" in name or "通信中队" in name:
                alt = next((n for n in self.base_nodes if "司令部" in n.name and "通信" in n.name and ("司令部" in name or "通信" in name)), None)
                if alt:
                    if location and not alt.metadata.get("legacyLocation"):
                        alt.metadata["legacyLocation"] = location
                    continue
            # Handle prefixed child entries that were flattened by ' · ' parsing.
            parent_hint, leaf = parse_entry_structure(original)
            if parent_hint:
                existing_parent = self.find(parent_hint)
                existing_leaf = self.find(leaf)
                if existing_leaf:
                    continue
                # If parent exists, add child with empty counts; otherwise treat as group leaf.
                if existing_parent:
                    self.add_entry(leaf, counts={}, location=location, note=note or "旧账下级说明", locator=f"subunits {original}", parent_hint=parent_hint)
                    continue
            self.add_entry(
                name,
                counts={},
                location=location,
                note=note or "",
                locator=f"subunits {original}",
            )
