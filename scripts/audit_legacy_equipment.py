#!/usr/bin/env python3
"""Read-only allocation audit for assets/legacy/units/*/formation.json.

Flags empty weapon-role subtrees when the parent inventory contains that role,
and mixed models inside one tank/artillery/air-defence/anti-tank company.
This is a heuristic: a hit means "needs review", not an automatic data edit.
"""
from collections import Counter, defaultdict
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from legacy.structure_common import equipment_kind  # noqa: E402

CAT = json.loads((ROOT / "assets/orbat/equipment-catalog.json").read_text(encoding="utf-8"))["equip"]
MANIFEST = json.loads((ROOT / "assets/legacy/manifest.json").read_text(encoding="utf-8"))
KIND = {}


def kind(eq):
    if eq not in KIND:
        raw = CAT.get(eq) or {}
        KIND[eq] = equipment_kind(eq, {**raw, **raw.get("metadata", {})})
    return KIND[eq]


def value(q):
    return q.get("value", 0) if q.get("status") in {"known", "estimated"} else 0


def duty(node, nodes):
    """Role inherited from a missile/mortar parent whose children lost its type."""
    if node["branch"] == "artillery":
        cur = node
        while cur:
            if cur["branch"] == "missile":
                return "missile"
            if cur["type"] == "mortar":
                return "mortar"
            cur = nodes.get(cur.get("parent_id"))
        return "artillery"
    if node["type"] in {"recon", "mortar"}:
        return node["type"]
    if node["branch"] in {"armor", "airDefense", "antiTank", "recon", "airborne", "infantry", "cavalry", "missile"}:
        return node["branch"]
    return node["type"] if node["type"] in {"recon", "mortar"} else node["branch"]


EXPECTED = {
    "armor": {"tank", "reconTank"}, "artillery": {"artillery", "rocket"}, "mortar": {"mortar"},
    "missile": {"missile"}, "airDefense": {"airDefense"}, "antiTank": {"antiTank"},
    "recon": {"reconTank", "ifv", "apc", "antiTank", "infantryWeapons"},
}
MIXED_GROUPS = {
    "armor": ({"tank"}, "mixedTankCompanies"),
    "artillery": ({"artillery", "rocket", "mortar", "missile"}, "mixedArtilleryCompanies"),
    "airDefense": ({"airDefense"}, "mixedAirDefenceCompanies"),
    "antiTank": ({"antiTank"}, "mixedAntiTankCompanies"),
}


def audit_one(row):
    doc = json.loads((ROOT / "assets/legacy" / row["path"] / "formation.json").read_text(encoding="utf-8"))
    nodes = {n["id"]: n for n in doc["nodes"]}
    children = defaultdict(list)
    for node in doc["nodes"]:
        if node.get("parent_id"):
            children[node["parent_id"]].append(node["id"])
    memo = {}

    def subtree(node_id):
        if node_id in memo:
            return memo[node_id]
        node = nodes[node_id]
        counts = Counter()
        for eq, q in node["direct"].get("equipment", {}).items():
            counts[eq] += value(q)
        for child in children[node_id]:
            counts.update(subtree(child))
        memo[node_id] = counts
        return counts

    root_counts = subtree(doc["root_id"])
    root_kinds = {kind(eq) for eq, count in root_counts.items() if count}
    found = {"emptyRoles": [], "mixedTankCompanies": [], "mixedArtilleryCompanies": [],
             "mixedAirDefenceCompanies": [], "mixedAntiTankCompanies": []}
    for node in doc["nodes"]:
        sub = subtree(node["id"])
        kinds = {kind(eq) for eq, count in sub.items() if count}
        role = "tank" if duty(node, nodes) == "armor" else duty(node, nodes)
        allowed = EXPECTED.get(role)
        if allowed and not (kinds & allowed) and (root_kinds & allowed):
            found["emptyRoles"].append(node["id"])
        if node["echelon"] == "company" and node["branch"] in MIXED_GROUPS:
            relevant, key = MIXED_GROUPS[node["branch"]]
            models = sorted(eq for eq, count in sub.items() if count and kind(eq) in relevant)
            if len(models) > 1:
                found[key].append({"nodeId": node["id"], "models": models})
    return found


def main():
    result = {"units": len(MANIFEST["units"]), "flagged": {}}
    for row in MANIFEST["units"]:
        found = audit_one(row)
        if any(found.values()):
            result["flagged"][row["motherId"]] = found
    out = Path(sys.argv[1]) if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else None
    if out:
        out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"flagged {len(result['flagged'])} / {result['units']} formations")
    for uid, found in result["flagged"].items():
        labels = ", ".join(f"{k}={len(v)}" for k, v in found.items() if v)
        print(f"{uid}: {labels}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
