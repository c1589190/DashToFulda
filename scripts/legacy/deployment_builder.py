"""Generate per-unit deployments.json H+0 entity/off-map metadata."""

from __future__ import annotations

from typing import Any

from .tree import Node

def build_deployments(facts: dict[str, Any], root: Any) -> dict[str, Any]:
    uid = facts["motherId"]
    pos = facts["position"]
    metadata: dict[str, Any] = {
        "motherId": uid,
        "legacyMotherId": uid,
        "rootId": root.id,
        "assignedSeat": facts["assignedSeat"],
        "deploymentStatus": pos.get("status"),
        "position": pos,
        "source": facts["source"],
        "note": "H+0 母建制独立部署；未列出的下级默认继承根部署位置。",
    }
    if facts.get("offMap"):
        metadata["offMap"] = facts["offMap"]
    if facts.get("legacyState", {}).get("reserve"):
        metadata["reserve"] = True
    if facts.get("legacyState", {}).get("returning"):
        metadata["returning"] = True
    if facts.get("legacyState", {}).get("notArrived") is not None:
        metadata["notArrived"] = facts["legacyState"].get("notArrived")
    doc: dict[str, Any] = {
        "schemaVersion": 1,
        "entities": [],
        "metadata": metadata,
    }
    if pos.get("status") == "on_map":
        is_hq = root.branch == "headquarters" or any(
            k in facts["name"] for k in ["指挥部", "司令部", "直属群", "军直属", "军级支援", "指挥所"]
        )
        entity: dict[str, Any] = {
            "id": f"{uid}-main",
            "name": facts["name"],
            "side": facts["side"],
            "kind": "headquarters" if is_hq else "formation",
            "formationNodeId": root.id,
            "location": {"lon": pos["lon"], "lat": pos["lat"]},
            "source": "legacy-derived",
            "metadata": {
                "legacyPixel": {"x": pos.get("x"), "y": pos.get("y")},
                "legacyLoc": pos.get("loc"),
                "terrain": pos.get("terrain"),
                "positionStatus": pos.get("positionStatus"),
                "assignedSeat": facts["assignedSeat"],
                "coordinateConversion": pos.get("conversion"),
            },
        }
        if is_hq:
            entity["hq"] = {
                "echelon": root.echelon,
                "type": facts.get("type") or "headquarters",
                "seatId": facts["assignedSeat"],
                "note": "H+0 旧账代表点；不代表全部下属已集结于同一点。",
            }
        doc["entities"].append(entity)
    if facts.get("offMap") and facts["offMap"].get("entryLocation"):
        # Also expose converted entry point directly at metadata level for consumers.
        metadata["entryLocation"] = facts["offMap"]["entryLocation"]
    return doc
