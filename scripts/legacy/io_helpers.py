"""Small JSON/digest/statistics helpers for the legacy migration generator."""

from __future__ import annotations

from collections import Counter
import hashlib
import json
from pathlib import Path
from typing import Any

from .tree import aggregate_from_nodes


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest_of(value: Any) -> str:
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def strip_internal(facts: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in facts.items() if not k.startswith("_")}
    return out


def stats_for_formation(root: Any, facts: dict[str, Any]) -> dict[str, Any]:
    nodes = root.iter_nodes()
    eq_kinds = Counter()
    for node in nodes:
        for eq_id in node.direct_equipment:
            eq_kinds[eq_id] += 1
    templates = sorted({n.metadata.get("expandedByTemplate") for n in nodes if n.metadata.get("expandedByTemplate")})
    agg = aggregate_from_nodes(root)
    return {
        "formationNodes": len(nodes),
        "formationDepth": root.depth(),
        "equipmentKinds": len(eq_kinds),
        "equipmentEntries": sum(len(n.direct_equipment) for n in nodes),
        "templates": templates,
        "personnelTotal": agg["personnel"]["known"] + agg["personnel"]["estimated"],
        "personnelKnown": agg["personnel"]["known"],
        "personnelEstimated": agg["personnel"]["estimated"],
    }
